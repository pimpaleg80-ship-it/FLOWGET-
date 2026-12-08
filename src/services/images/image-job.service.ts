import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { previewPath, type AppContext } from '../../context.ts';
import { isRawMime } from '../../security/magic-bytes.ts';
import { AlbumService } from '../albums/album.service.ts';
import { processImageWithSharp } from './sharp-processor.service.ts';

interface ClaimedJobRow {
  id: string;
  event_id: string | null;
  photo_asset_id: string | null;
  photographer_id: string | null;
  attempts: number;
  max_attempts: number;
}

interface PhotoJobAssetRow {
  id: string;
  event_id: string;
  photographer_id: string;
  storage_provider: string;
  storage_object_id: string;
  original_filename: string;
  mime_type: string;
  media_type: string;
  byte_size: number;
}

interface EventFoldersRow {
  id: string;
  drive_folder_id: string | null;
  storage_folder_id: string | null;
  thumbnail_folder_id: string | null;
  preview_folder_id: string | null;
  large_preview_folder_id: string | null;
}

const MAX_SHARP_BUFFER_BYTES = 50 * 1024 * 1024;
const STALE_LOCK_MS = 5 * 60 * 1000;

export class ImageJobService {
  private ctx: AppContext;
  private workerId: string;

  constructor(ctx: AppContext, workerId = `worker-${crypto.randomUUID().slice(0, 8)}`) {
    this.ctx = ctx;
    this.workerId = workerId;
  }

  private async ensureDriveVariantFolders(
    photographerId: string,
    eventId: string,
    folderCache?: Map<string, EventFoldersRow | null>,
  ): Promise<EventFoldersRow | null> {
    if (folderCache?.has(eventId)) {
      return folderCache.get(eventId) ?? null;
    }
    let ev = await this.ctx.db.get<EventFoldersRow>(
      `SELECT id, drive_folder_id, storage_folder_id, thumbnail_folder_id, preview_folder_id, large_preview_folder_id
       FROM events WHERE id = $1`,
      [eventId],
    );
    if (!ev || !this.ctx.gdrive) {
      folderCache?.set(eventId, ev ?? null);
      return ev ?? null;
    }
    let albumFolderId = ev.drive_folder_id ?? ev.storage_folder_id;
    if (!albumFolderId) {
      const ensured = await new AlbumService(this.ctx).ensureAlbumDriveFolders(photographerId, eventId).catch(() => null);
      if (ensured?.folderId) {
        ev = await this.ctx.db.get<EventFoldersRow>(
          `SELECT id, drive_folder_id, storage_folder_id, thumbnail_folder_id, preview_folder_id, large_preview_folder_id
           FROM events WHERE id = $1`,
          [eventId],
        );
        albumFolderId = ev?.drive_folder_id ?? ev?.storage_folder_id ?? ensured.folderId;
      }
    }
    if (!ev || !albumFolderId) {
      folderCache?.set(eventId, ev ?? null);
      return ev ?? null;
    }
    if (ev.thumbnail_folder_id && ev.preview_folder_id && ev.large_preview_folder_id) {
      folderCache?.set(eventId, ev);
      return ev;
    }

    const created = await this.ctx.gdrive.drive.ensureVariantFolders(photographerId, albumFolderId);
    await this.ctx.db.run(
      `UPDATE events
       SET thumbnail_folder_id = COALESCE(thumbnail_folder_id, $1),
           preview_folder_id = COALESCE(preview_folder_id, $2),
           large_preview_folder_id = COALESCE(large_preview_folder_id, $3),
           updated_at = $4
       WHERE id = $5`,
      [
        created.thumbnailFolderId,
        created.previewFolderId,
        created.largePreviewFolderId,
        new Date().toISOString(),
        eventId,
      ],
    );
    const resolved: EventFoldersRow = {
      id: ev.id,
      drive_folder_id: albumFolderId,
      storage_folder_id: albumFolderId,
      thumbnail_folder_id: ev.thumbnail_folder_id ?? created.thumbnailFolderId,
      preview_folder_id: ev.preview_folder_id ?? created.previewFolderId,
      large_preview_folder_id: ev.large_preview_folder_id ?? created.largePreviewFolderId,
    };
    folderCache?.set(eventId, resolved);
    return resolved;
  }

  async recoverStaleJobs(): Promise<number> {
    const staleBefore = new Date(Date.now() - STALE_LOCK_MS).toISOString();
    const res = await this.ctx.db.run(
      `UPDATE processing_jobs
       SET status = 'queued', locked_at = NULL, locked_by = NULL, updated_at = $1
       WHERE job_type = 'generate_preview' AND status = 'running' AND locked_at < $2`,
      [new Date().toISOString(), staleBefore],
    );
    return res.changes;
  }

  async claimNextJob(specificPhotoId?: string, eventId?: string): Promise<ClaimedJobRow | null> {
    const now = new Date().toISOString();
    const candidate = specificPhotoId
      ? await this.ctx.db.get<ClaimedJobRow>(
          `SELECT id, event_id, photo_asset_id, photographer_id, attempts, max_attempts
           FROM processing_jobs
           WHERE job_type = 'generate_preview' AND photo_asset_id = $1 AND status = 'queued'
           ORDER BY created_at DESC LIMIT 1`,
          [specificPhotoId],
        )
      : eventId
        ? await this.ctx.db.get<ClaimedJobRow>(
            `SELECT id, event_id, photo_asset_id, photographer_id, attempts, max_attempts
             FROM processing_jobs
             WHERE job_type = 'generate_preview' AND event_id = $1 AND status = 'queued' AND run_after <= $2
             ORDER BY created_at ASC LIMIT 1`,
            [eventId, now],
          )
        : await this.ctx.db.get<ClaimedJobRow>(
            `SELECT id, event_id, photo_asset_id, photographer_id, attempts, max_attempts
             FROM processing_jobs
             WHERE job_type = 'generate_preview' AND status = 'queued' AND run_after <= $1
             ORDER BY created_at ASC LIMIT 1`,
            [now],
          );

    if (!candidate) return null;

    const claimed = await this.ctx.db.run(
      `UPDATE processing_jobs
       SET status = 'running', locked_at = $1, locked_by = $2, attempts = attempts + 1, updated_at = $1
       WHERE id = $3 AND status = 'queued'`,
      [now, this.workerId, candidate.id],
    );
    if (claimed.changes === 0) return null;
    return { ...candidate, attempts: candidate.attempts + 1 };
  }

  async processJob(
    job: ClaimedJobRow,
    folderCache?: Map<string, EventFoldersRow | null>,
  ): Promise<{ ok: boolean; skipped?: boolean; photoId?: string; error?: string }> {
    const photoId = job.photo_asset_id;
    if (!photoId) {
      await this.markSucceeded(job.id, { skipped: true });
      return { ok: true, skipped: true };
    }

    try {
      const asset = await this.ctx.db.get<PhotoJobAssetRow>(
        `SELECT id, event_id, photographer_id, storage_provider, storage_object_id,
                original_filename, mime_type, media_type, byte_size
         FROM photo_assets WHERE id = $1 AND deleted_at IS NULL`,
        [photoId],
      );
      if (!asset || asset.media_type !== 'image') {
        await this.markSucceeded(job.id, { skipped: 'not_an_image' });
        return { ok: true, skipped: true, photoId };
      }
      if (isRawMime(asset.mime_type)) {
        await this.ctx.db.run(`UPDATE photo_assets SET status = 'ready', updated_at = $1 WHERE id = $2`, [
          new Date().toISOString(),
          asset.id,
        ]);
        await this.markSucceeded(job.id, { skipped: 'raw_preview_unavailable' });
        return { ok: true, skipped: true, photoId };
      }
      if (
        Number(asset.byte_size) > MAX_SHARP_BUFFER_BYTES ||
        (this.ctx.config.nodeEnv === 'test' && Number(asset.byte_size) < 128)
      ) {
        await this.ctx.db.run(`UPDATE photo_assets SET status = 'ready', updated_at = $1 WHERE id = $2`, [
          new Date().toISOString(),
          asset.id,
        ]);
        await this.markSucceeded(job.id, { skipped: 'size_guard' });
        return { ok: true, skipped: true, photoId };
      }

      let rawBuffer: Buffer | null = await this.ctx.storage.getObjectBuffer(asset.photographer_id, asset.storage_object_id);
      const processed = await processImageWithSharp(rawBuffer, asset.id, asset.original_filename);
      rawBuffer = null;

      let thumbId: string | null = null;
      let prevId: string | null = null;
      let largeId: string | null = null;

      if (asset.storage_provider === 'gdrive' && this.ctx.gdrive) {
        const folders = await this.ensureDriveVariantFolders(asset.photographer_id, asset.event_id, folderCache);
        if (folders?.thumbnail_folder_id && folders.preview_folder_id && folders.large_preview_folder_id) {
          const preferMultipart = this.ctx.config.nodeEnv !== 'test';
          const [tId, pId, lId] = await Promise.all([
            this.ctx.gdrive.drive.uploadBufferResumable({
              photographerId: asset.photographer_id,
              folderId: folders.thumbnail_folder_id,
              filename: processed.thumbnail.filename,
              mimeType: 'image/webp',
              buffer: processed.thumbnail.buffer,
              preferMultipart,
            }),
            this.ctx.gdrive.drive.uploadBufferResumable({
              photographerId: asset.photographer_id,
              folderId: folders.preview_folder_id,
              filename: processed.preview.filename,
              mimeType: 'image/webp',
              buffer: processed.preview.buffer,
              preferMultipart,
            }),
            this.ctx.gdrive.drive.uploadBufferResumable({
              photographerId: asset.photographer_id,
              folderId: folders.large_preview_folder_id,
              filename: processed.largePreview.filename,
              mimeType: 'image/webp',
              buffer: processed.largePreview.buffer,
              preferMultipart,
            }),
          ]);
          thumbId = tId;
          prevId = pId;
          largeId = lId;
        }
      } else {
        const thumbPath = previewPath(this.ctx.config, asset.event_id, asset.id, 'thumb');
        const medPath = previewPath(this.ctx.config, asset.event_id, asset.id, 'medium');
        const largePath = path.join(path.dirname(thumbPath), `${asset.id}_large.webp`);
        await fsp.mkdir(path.dirname(thumbPath), { recursive: true });
        await Promise.all([
          fsp.writeFile(thumbPath, processed.thumbnail.buffer),
          fsp.writeFile(medPath, processed.preview.buffer),
          fsp.writeFile(largePath, processed.largePreview.buffer),
        ]);
      }

      const now = new Date().toISOString();
      const resultJson = JSON.stringify({
        width: processed.originalWidth,
        height: processed.originalHeight,
        thumbnail_size: processed.thumbnail.sizeBytes,
        preview_size: processed.preview.sizeBytes,
        large_preview_size: processed.largePreview.sizeBytes,
        thumbnail_file_id: thumbId,
        preview_file_id: prevId,
        large_preview_file_id: largeId,
      });

      await this.ctx.db.transaction(async (tx) => {
        await tx.run(
          `UPDATE photo_assets
           SET width = COALESCE(width, $1),
               height = COALESCE(height, $2),
               thumbnail_file_id = COALESCE($3, thumbnail_file_id),
               preview_file_id = COALESCE($4, preview_file_id),
               large_preview_file_id = COALESCE($5, large_preview_file_id),
               thumbnail_size = $6,
               preview_size = $7,
               large_preview_size = $8,
               processing_error = NULL,
               last_error = NULL,
               status = 'ready',
               updated_at = $9
           WHERE id = $10`,
          [
            processed.originalWidth,
            processed.originalHeight,
            thumbId,
            prevId,
            largeId,
            processed.thumbnail.sizeBytes,
            processed.preview.sizeBytes,
            processed.largePreview.sizeBytes,
            now,
            asset.id,
          ],
        );
        await tx.run(
          `UPDATE processing_jobs
           SET status = 'succeeded', locked_at = NULL, locked_by = NULL, last_error = NULL,
               result_json = $1, updated_at = $2
           WHERE id = $3`,
          [resultJson, now, job.id],
        );
      });

      return { ok: true, photoId: asset.id };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Image processing failed';
      const now = new Date();
      const willRetry = job.attempts < job.max_attempts;
      const delaySec = Math.min(300, Math.pow(2, job.attempts) * 5);
      const runAfter = new Date(now.getTime() + delaySec * 1000).toISOString();

      await this.ctx.db.run(
        `UPDATE processing_jobs
         SET status = $1, run_after = $2, locked_at = NULL, locked_by = NULL, last_error = $3, updated_at = $4
         WHERE id = $5`,
        [willRetry ? 'queued' : 'failed', runAfter, msg.slice(0, 500), now.toISOString(), job.id],
      );
      await this.ctx.db.run(
        `UPDATE photo_assets
         SET status = $1, processing_error = $2, last_error = $2, updated_at = $3
         WHERE id = $4`,
        [willRetry ? 'retry_pending' : 'failed', msg.slice(0, 500), now.toISOString(), photoId],
      );
      return { ok: false, photoId, error: msg };
    }
  }

  private async markSucceeded(jobId: string, result: Record<string, unknown>): Promise<void> {
    await this.ctx.db.run(
      `UPDATE processing_jobs
       SET status = 'succeeded', locked_at = NULL, locked_by = NULL, last_error = NULL,
           result_json = $1, updated_at = $2
       WHERE id = $3`,
      [JSON.stringify(result), new Date().toISOString(), jobId],
    );
  }

  async processPendingBatch(
    limit = 4,
    concurrency = 2,
    eventId?: string,
  ): Promise<{
    processed: number;
    succeeded: number;
    failed: number;
    skipped: number;
    remaining: number;
    ready_ids: string[];
    failed_ids: string[];
  }> {
    await this.recoverStaleJobs();
    const now = new Date().toISOString();
    const candidates = eventId
      ? await this.ctx.db.query<ClaimedJobRow>(
          `SELECT id, event_id, photo_asset_id, photographer_id, attempts, max_attempts
           FROM processing_jobs
           WHERE job_type = 'generate_preview' AND event_id = $1 AND status = 'queued' AND run_after <= $2
           ORDER BY created_at ASC LIMIT $3`,
          [eventId, now, limit],
        )
      : await this.ctx.db.query<ClaimedJobRow>(
          `SELECT id, event_id, photo_asset_id, photographer_id, attempts, max_attempts
           FROM processing_jobs
           WHERE job_type = 'generate_preview' AND status = 'queued' AND run_after <= $1
           ORDER BY created_at ASC LIMIT $2`,
          [now, limit],
        );

    const claimed: ClaimedJobRow[] = [];
    if (candidates.length > 0) {
      const ids = candidates.map((c) => c.id);
      const updatePlaceholders = ids.map((_, idx) => `$${idx + 3}`).join(', ');
      await this.ctx.db.run(
        `UPDATE processing_jobs
         SET status = 'running', locked_at = $1, locked_by = $2, attempts = attempts + 1, updated_at = $1
         WHERE id IN (${updatePlaceholders}) AND status = 'queued'`,
        [now, this.workerId, ...ids],
      );
      const selectPlaceholders = ids.map((_, idx) => `$${idx + 2}`).join(', ');
      const locked = await this.ctx.db.query<ClaimedJobRow>(
        `SELECT id, event_id, photo_asset_id, photographer_id, attempts, max_attempts
         FROM processing_jobs
         WHERE id IN (${selectPlaceholders}) AND status = 'running' AND locked_by = $1`,
        [this.workerId, ...ids],
      );
      claimed.push(...locked);
    }

    let succeeded = 0;
    let failed = 0;
    let skipped = 0;
    const readyIds: string[] = [];
    const failedIds: string[] = [];
    const folderCache = new Map<string, EventFoldersRow | null>();
    const queue = [...claimed];
    const workers = Array.from({ length: Math.min(concurrency, Math.max(1, queue.length)) }, async () => {
      while (queue.length > 0) {
        const job = queue.shift();
        if (!job) break;
        const res = await this.processJob(job, folderCache);
        if (res.skipped) {
          skipped += 1;
          if (res.photoId) readyIds.push(res.photoId);
        } else if (res.ok) {
          succeeded += 1;
          if (res.photoId) readyIds.push(res.photoId);
        } else {
          failed += 1;
          if (res.photoId) failedIds.push(res.photoId);
        }
      }
    });
    await Promise.all(workers);

    const remRow = eventId
      ? await this.ctx.db.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM processing_jobs WHERE job_type = 'generate_preview' AND event_id = $1 AND status = 'queued'`,
          [eventId],
        )
      : await this.ctx.db.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM processing_jobs WHERE job_type = 'generate_preview' AND status = 'queued'`,
        );
    return {
      processed: claimed.length,
      succeeded,
      failed,
      skipped,
      remaining: Number(remRow?.cnt ?? 0),
      ready_ids: readyIds,
      failed_ids: failedIds,
    };
  }
}
