import crypto from 'node:crypto';
import type { AppContext } from '../../context.ts';
import { GoogleDriveApiError } from '../google/drive-http.ts';

export const EVENT_RETENTION_DAYS = 5;
const STALE_LOCK_MS = 5 * 60 * 1000;

export function computeEventExpiryAt(eventEndsAtIso: string): string {
  const ms = Date.parse(eventEndsAtIso);
  if (!Number.isFinite(ms)) {
    throw new Error('Invalid event_ends_at timestamp');
  }
  return new Date(ms + EVENT_RETENTION_DAYS * 86_400_000).toISOString();
}

interface ExpiredEventRow {
  id: string;
  photographer_id: string;
  name: string;
  drive_retention_action: 'keep' | 'trash';
  drive_folder_id: string | null;
  storage_folder_id: string | null;
  photos_folder_id: string | null;
  videos_folder_id: string | null;
  other_media_folder_id: string | null;
  thumbnail_folder_id: string | null;
  preview_folder_id: string | null;
  large_preview_folder_id: string | null;
}

interface PhotoDriveIdsRow {
  storage_provider: string;
  storage_object_id: string;
  thumbnail_file_id: string | null;
  preview_file_id: string | null;
  large_preview_file_id: string | null;
}

interface CleanupJobRow {
  id: string;
  photographer_id: string;
  event_id: string;
  event_name: string;
  drive_retention_action: 'keep' | 'trash';
  drive_folder_id: string | null;
  target_drive_ids_json: string | string[];
  trashed_count: number;
  status: string;
  attempt_count: number;
  max_attempts: number;
  next_retry_at: string;
  last_error: string | null;
  created_at: string;
  completed_at: string | null;
}

function parseDriveIds(raw: string | string[]): string[] {
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === 'string' && v.length > 0);
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string' && v.length > 0) : [];
  } catch {
    return [];
  }
}

export class EventCleanupService {
  private ctx: AppContext;
  private workerId: string;

  constructor(ctx: AppContext, workerId = `cleanup-${crypto.randomUUID().slice(0, 8)}`) {
    this.ctx = ctx;
    this.workerId = workerId;
  }

  private async claimExpiredEvents(limit: number): Promise<number> {
    const now = new Date().toISOString();
    const candidates = await this.ctx.db.query<ExpiredEventRow>(
      `SELECT id, photographer_id, name, drive_retention_action,
              drive_folder_id, storage_folder_id, photos_folder_id, videos_folder_id, other_media_folder_id,
              thumbnail_folder_id, preview_folder_id, large_preview_folder_id
       FROM events
       WHERE event_ends_at IS NOT NULL
         AND event_expiry_at IS NOT NULL
         AND event_expiry_at <= $1
         AND cleanup_status = 'none'
         AND deleted_at IS NULL
       ORDER BY event_expiry_at ASC
       LIMIT $2`,
      [now, limit],
    );

    let claimedCount = 0;
    for (const ev of candidates) {
      const claimed = await this.ctx.db.run(
        `UPDATE events
         SET cleanup_status = 'cleanup_pending', status = 'expired', cleanup_started_at = $1, updated_at = $1
         WHERE id = $2 AND cleanup_status = 'none'`,
        [now, ev.id],
      );
      if (claimed.changes === 0) continue;
      claimedCount += 1;

      const retention = ev.drive_retention_action === 'trash' ? 'trash' : 'keep';
      let targetIds: string[] = [];

      if (retention === 'trash') {
        const [assets, conn] = await Promise.all([
          this.ctx.db.query<PhotoDriveIdsRow>(
            `SELECT storage_provider, storage_object_id, thumbnail_file_id, preview_file_id, large_preview_file_id
             FROM photo_assets WHERE event_id = $1 AND storage_provider = 'gdrive'`,
            [ev.id],
          ),
          this.ctx.db.get<{ root_folder_id: string | null; albums_folder_id: string | null }>(
            `SELECT root_folder_id, albums_folder_id FROM google_drive_connections WHERE photographer_id = $1`,
            [ev.photographer_id],
          ),
        ]);

        const protectedRoots = new Set(
          [conn?.root_folder_id, conn?.albums_folder_id].filter((v): v is string => Boolean(v)),
        );
        const idSet = new Set<string>();
        for (const a of assets) {
          for (const fid of [a.storage_object_id, a.thumbnail_file_id, a.preview_file_id, a.large_preview_file_id]) {
            if (fid && !protectedRoots.has(fid)) idSet.add(fid);
          }
        }
        // Include album subfolders and album folder itself last (never FLUXGET or Albums roots).
        for (const folderId of [
          ev.photos_folder_id,
          ev.videos_folder_id,
          ev.other_media_folder_id,
          ev.thumbnail_folder_id,
          ev.preview_folder_id,
          ev.large_preview_folder_id,
          ev.drive_folder_id,
          ev.storage_folder_id,
        ]) {
          if (folderId && !protectedRoots.has(folderId)) idSet.add(folderId);
        }
        targetIds = Array.from(idSet);
      }

      const jobId = crypto.randomUUID();
      const initialJobStatus = retention === 'keep' || targetIds.length === 0 ? 'completed' : 'drive_cleanup_pending';
      const completedAt = initialJobStatus === 'completed' ? now : null;

      await this.ctx.db.transaction(async (tx) => {
        await tx.run(
          `UPDATE event_access_tokens SET revoked_at = COALESCE(revoked_at, $1), encrypted_token = NULL WHERE event_id = $2`,
          [now, ev.id],
        );
        await tx.run(
          `INSERT INTO event_cleanup_jobs
             (id, photographer_id, event_id, event_name, drive_retention_action, drive_folder_id,
              target_drive_ids_json, trashed_count, status, attempt_count, max_attempts,
              next_retry_at, created_at, updated_at, completed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8, 0, 6, $9, $9, $9, $10)`,
          [
            jobId,
            ev.photographer_id,
            ev.id,
            ev.name,
            retention,
            ev.drive_folder_id ?? ev.storage_folder_id,
            JSON.stringify(targetIds),
            initialJobStatus,
            now,
            completedAt,
          ],
        );
        // Delete only the event and its cascading event-scoped records; never touch accounts, billing, or OAuth.
        await tx.run(`DELETE FROM events WHERE id = $1`, [ev.id]);
      });
    }
    return claimedCount;
  }

  private async recoverStaleLocks(): Promise<void> {
    const staleBefore = new Date(Date.now() - STALE_LOCK_MS).toISOString();
    await this.ctx.db.run(
      `UPDATE event_cleanup_jobs
       SET locked_at = NULL, locked_by = NULL, updated_at = $1
       WHERE locked_at IS NOT NULL AND locked_at < $2 AND status IN ('drive_cleanup_pending', 'retry_scheduled')`,
      [new Date().toISOString(), staleBefore],
    );
  }

  private async processDriveCleanupJob(job: CleanupJobRow): Promise<'completed' | 'retried' | 'failed'> {
    const nowIso = new Date().toISOString();
    const remainingIds = parseDriveIds(job.target_drive_ids_json);
    if (remainingIds.length === 0 || job.drive_retention_action === 'keep') {
      await this.ctx.db.run(
        `UPDATE event_cleanup_jobs SET status = 'completed', locked_at = NULL, locked_by = NULL, completed_at = $1, updated_at = $1 WHERE id = $2`,
        [nowIso, job.id],
      );
      return 'completed';
    }

    if (!this.ctx.gdrive) {
      await this.ctx.db.run(
        `UPDATE event_cleanup_jobs
         SET status = 'completed', locked_at = NULL, locked_by = NULL, last_error = 'Local storage mode: no remote Drive files', completed_at = $1, updated_at = $1
         WHERE id = $2`,
        [nowIso, job.id],
      );
      return 'completed';
    }

    const conn = await this.ctx.db.get<{ root_folder_id: string | null; albums_folder_id: string | null; status: string }>(
      `SELECT root_folder_id, albums_folder_id, status FROM google_drive_connections WHERE photographer_id = $1`,
      [job.photographer_id],
    );
    const protectedRoots = new Set(
      [conn?.root_folder_id, conn?.albums_folder_id].filter((v): v is string => Boolean(v)),
    );

    let trashedHere = 0;
    const leftover: string[] = [];

    try {
      if (!conn || conn.status !== 'connected') {
        throw new GoogleDriveApiError('DRIVE_NOT_CONNECTED', 'Google Drive connection is disconnected or expired.', 409);
      }

      for (let i = 0; i < remainingIds.length; i++) {
        const fid = remainingIds[i];
        if (protectedRoots.has(fid)) continue;
        try {
          await this.ctx.gdrive.drive.trashFile(job.photographer_id, fid);
          trashedHere += 1;
        } catch (err) {
          leftover.push(...remainingIds.slice(i));
          throw err;
        }
      }

      await this.ctx.db.run(
        `UPDATE event_cleanup_jobs
         SET target_drive_ids_json = '[]', trashed_count = trashed_count + $1,
             status = 'completed', locked_at = NULL, locked_by = NULL, last_error = NULL,
             completed_at = $2, updated_at = $2
         WHERE id = $3`,
        [trashedHere, new Date().toISOString(), job.id],
      );
      return 'completed';
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Drive cleanup error';
      const isReconnect =
        err instanceof GoogleDriveApiError &&
        (err.httpStatus === 401 || err.code === 'DRIVE_RECONNECT_REQUIRED' || err.code === 'DRIVE_NOT_CONNECTED');

      const nextStatus = isReconnect
        ? 'reconnect_required'
        : job.attempt_count < job.max_attempts
          ? 'retry_scheduled'
          : 'failed';
      const delaySec = Math.min(3600, Math.pow(2, job.attempt_count) * 30);
      const nextRetryAt = new Date(Date.now() + delaySec * 1000).toISOString();

      await this.ctx.db.run(
        `UPDATE event_cleanup_jobs
         SET target_drive_ids_json = $1,
             trashed_count = trashed_count + $2,
             status = $3,
             next_retry_at = $4,
             locked_at = NULL,
             locked_by = NULL,
             last_error = $5,
             updated_at = $6
         WHERE id = $7`,
        [
          JSON.stringify(leftover.length > 0 ? leftover : remainingIds),
          trashedHere,
          nextStatus,
          nextRetryAt,
          msg.slice(0, 500),
          new Date().toISOString(),
          job.id,
        ],
      );
      return nextStatus === 'failed' ? 'failed' : 'retried';
    }
  }

  /** Marks expired albums inactive and revokes QR tokens WITHOUT auto-deleting database records or Drive files. */
  async enforceExpiryAccessOnly(): Promise<{ expired_marked: number }> {
    const now = new Date().toISOString();
    const expiredRows = await this.ctx.db.query<{ id: string }>(
      `SELECT id FROM events
       WHERE deleted_at IS NULL
         AND status != 'expired'
         AND ((event_expiry_at IS NOT NULL AND event_expiry_at <= $1)
              OR (expires_at IS NOT NULL AND expires_at <= $1))`,
      [now],
    );
    if (expiredRows.length === 0) return { expired_marked: 0 };

    const ids = expiredRows.map((r) => r.id);
    const placeholders = ids.map((_, idx) => `$${idx + 2}`).join(', ');
    await this.ctx.db.transaction(async (tx) => {
      await tx.run(
        `UPDATE events SET status = 'expired', updated_at = $1 WHERE id IN (${placeholders})`,
        [now, ...ids],
      );
      await tx.run(
        `UPDATE event_access_tokens SET revoked_at = COALESCE(revoked_at, $1) WHERE event_id IN (${placeholders})`,
        [now, ...ids],
      );
    });
    return { expired_marked: ids.length };
  }

  async runCleanupBatch(limit = 5): Promise<{
    events_cleaned: number;
    drive_completed: number;
    retried: number;
    failed: number;
    remaining: number;
  }> {
    const eventsCleaned = await this.claimExpiredEvents(limit);
    await this.recoverStaleLocks();

    const nowIso = new Date().toISOString();
    const candidates = await this.ctx.db.query<CleanupJobRow>(
      `SELECT * FROM event_cleanup_jobs
       WHERE status IN ('drive_cleanup_pending', 'retry_scheduled')
         AND next_retry_at <= $1
         AND locked_at IS NULL
       ORDER BY next_retry_at ASC, created_at ASC
       LIMIT $2`,
      [nowIso, limit],
    );

    let driveCompleted = 0;
    let retried = 0;
    let failed = 0;

    for (const job of candidates) {
      const claim = await this.ctx.db.run(
        `UPDATE event_cleanup_jobs
         SET locked_at = $1, locked_by = $2, attempt_count = attempt_count + 1, updated_at = $1
         WHERE id = $3 AND locked_at IS NULL AND status IN ('drive_cleanup_pending', 'retry_scheduled')`,
        [nowIso, this.workerId, job.id],
      );
      if (claim.changes === 0) continue;

      const outcome = await this.processDriveCleanupJob({ ...job, attempt_count: job.attempt_count + 1 });
      if (outcome === 'completed') driveCompleted += 1;
      else if (outcome === 'retried') retried += 1;
      else failed += 1;
    }

    const remRow = await this.ctx.db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM event_cleanup_jobs WHERE status IN ('drive_cleanup_pending', 'retry_scheduled', 'reconnect_required')`,
    );
    return {
      events_cleaned: eventsCleaned,
      drive_completed: driveCompleted,
      retried,
      failed,
      remaining: Number(remRow?.cnt ?? 0),
    };
  }

  async listRecentCleanupJobs(photographerId: string, limit = 10) {
    return this.ctx.db.query<{
      id: string;
      event_id: string;
      event_name: string;
      drive_retention_action: string;
      trashed_count: number;
      status: string;
      last_error: string | null;
      created_at: string;
      completed_at: string | null;
    }>(
      `SELECT id, event_id, event_name, drive_retention_action, trashed_count, status, last_error, created_at, completed_at
       FROM event_cleanup_jobs
       WHERE photographer_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [photographerId, limit],
    );
  }
}
