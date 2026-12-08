import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppContext } from '../../context.ts';
import { EntitlementError } from '../billing/plans.service.ts';

export type ExpiryStatusKey =
  | 'active'
  | 'expiring_soon'
  | 'expired'
  | 'cleanup_in_progress'
  | 'cleanup_completed'
  | 'cleanup_failed';

export interface AdminAlbumExpiryRow {
  id: string;
  name: string;
  photographer_id: string;
  photographer_name: string;
  photographer_email: string;
  plan_slug: string | null;
  plan_name: string;
  retention_days: number;
  created_at: string;
  published_at: string | null;
  expiry_at: string;
  days_remaining: number;
  days_overdue: number;
  is_expired: boolean;
  photo_count: number;
  total_bytes: number;
  status: string;
  cleanup_status: string;
  expiry_status: ExpiryStatusKey;
  expiry_status_label: string;
  has_drive_folder: boolean;
  last_cleanup_error: string | null;
  failed_job_id: string | null;
}

export interface AdminCleanupHistoryRow {
  id: string;
  event_id: string;
  album_name: string;
  photographer_id: string;
  photographer_name: string;
  photographer_email: string;
  plan_name: string;
  plan_slug: string | null;
  retention_days: number;
  expiry_at: string | null;
  cleanup_date: string;
  admin_email: string | null;
  status: string;
  status_label: string;
  total_records_removed: number;
  records_removed: Record<string, number>;
  drive_preserved: boolean;
  has_drive_folder: boolean;
  last_error: string | null;
  can_retry: boolean;
  override_reason: string | null;
}

interface RawEventRow {
  id: string;
  name: string;
  photographer_id: string;
  photographer_name: string;
  photographer_email: string;
  plan_id: string | null;
  plan_slug: string | null;
  plan_name: string | null;
  sub_plan_slug: string | null;
  sub_plan_name: string | null;
  sub_trial_days: number | null;
  retention_days: number | null;
  status: string;
  cleanup_status: string | null;
  drive_folder_id: string | null;
  storage_folder_id: string | null;
  event_expiry_at: string | null;
  expires_at: string | null;
  published_at: string | null;
  created_at: string;
  photo_count: number | string;
  total_bytes: number | string;
  failed_job_id: string | null;
  failed_job_error: string | null;
}

function normalizePlanKey(slug: string | null, name: string | null): 'mini' | 'standard' | 'premium' | 'trial' {
  const s = (slug ?? '').toLowerCase();
  const n = (name ?? '').toLowerCase();
  if (s.includes('mini') || n === 'mini') return 'mini';
  if (s.includes('premium') || s.includes('pro') || n === 'premium') return 'premium';
  if (s.includes('trial') || n.includes('trial')) return 'trial';
  return 'standard';
}

function planRetentionDaysFallback(slug: string | null, name: string | null, trialDays: number | null): number {
  const key = normalizePlanKey(slug, name);
  if (key === 'mini') return 7;
  if (key === 'premium') return 30;
  if (key === 'trial') return Math.max(1, Number(trialDays ?? 14));
  return 15;
}

function planDisplayName(slug: string | null, name: string | null): string {
  const key = normalizePlanKey(slug, name);
  if (key === 'mini') return 'Mini';
  if (key === 'standard') return 'Standard';
  if (key === 'premium') return 'Premium';
  return name?.trim() || 'Free Trial';
}

function resolveAlbumLifecycle(raw: RawEventRow, nowMs: number) {
  const effectiveSlug = raw.plan_slug ?? raw.sub_plan_slug ?? null;
  const effectivePlanName = planDisplayName(effectiveSlug, raw.plan_name ?? raw.sub_plan_name);
  const rawRetention = Number(raw.retention_days ?? 0);
  const retentionDays =
    rawRetention > 0 && rawRetention !== 365
      ? rawRetention
      : planRetentionDaysFallback(effectiveSlug, effectivePlanName, raw.sub_trial_days);

  const explicitExpiry = raw.event_expiry_at ?? raw.expires_at;
  const anchorMs = Date.parse(raw.published_at ?? raw.created_at) || nowMs;
  const expiryAt = explicitExpiry || new Date(anchorMs + retentionDays * 86_400_000).toISOString();
  const expiryMs = Date.parse(expiryAt);

  const diffDays = (expiryMs - nowMs) / 86_400_000;
  const isExpired = expiryMs <= nowMs || raw.status === 'expired';
  const daysRemaining = isExpired ? 0 : Math.max(0, Math.ceil(diffDays));
  const daysOverdue = isExpired ? Math.max(0, Math.ceil((nowMs - expiryMs) / 86_400_000)) : 0;

  const cleanupState = raw.cleanup_status ?? 'none';
  let expiryStatus: ExpiryStatusKey;
  let label: string;
  if (cleanupState === 'cleanup_failed') {
    expiryStatus = 'cleanup_failed';
    label = 'Cleanup Failed';
  } else if (cleanupState === 'cleanup_pending' || cleanupState === 'drive_cleanup_pending' || cleanupState === 'retry_scheduled') {
    expiryStatus = 'cleanup_in_progress';
    label = 'Cleanup in Progress';
  } else if (cleanupState === 'completed') {
    expiryStatus = 'cleanup_completed';
    label = 'Cleanup Completed';
  } else if (isExpired) {
    expiryStatus = 'expired';
    label = 'Expired';
  } else if (diffDays <= 3) {
    expiryStatus = 'expiring_soon';
    label = 'Expiring Soon';
  } else {
    expiryStatus = 'active';
    label = 'Active';
  }

  return {
    planSlug: effectiveSlug,
    planKey: normalizePlanKey(effectiveSlug, effectivePlanName),
    planName: effectivePlanName,
    retentionDays,
    expiryAt,
    expiryMs,
    isExpired,
    daysRemaining,
    daysOverdue,
    expiryStatus,
    label,
  };
}

export class AdminAlbumExpiryService {
  private ctx: AppContext;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  private async fetchAllActiveEvents(): Promise<RawEventRow[]> {
    return this.ctx.db.query<RawEventRow>(
      `SELECT e.id, e.name, e.photographer_id,
              COALESCE(ph.display_name, pr.full_name, pr.email) AS photographer_name,
              pr.email AS photographer_email,
              e.plan_id, e.plan_slug, e.plan_name,
              sub_meta.plan_slug AS sub_plan_slug,
              sub_meta.plan_name AS sub_plan_name,
              sub_meta.trial_days AS sub_trial_days,
              e.retention_days, e.status, e.cleanup_status,
              e.drive_folder_id, e.storage_folder_id,
              e.event_expiry_at, e.expires_at, e.published_at, e.created_at,
              COALESCE(pa_stats.photo_count, 0) AS photo_count,
              COALESCE(pa_stats.total_bytes, 0) AS total_bytes,
              fj.id AS failed_job_id,
              fj.last_error AS failed_job_error
       FROM events e
       JOIN photographers ph ON ph.id = e.photographer_id
       JOIN profiles pr ON pr.id = ph.profile_id
       LEFT JOIN (
         SELECT s.photographer_id, pl.slug AS plan_slug, pl.name AS plan_name, pl.trial_days
         FROM subscriptions s
         JOIN plans pl ON pl.id = s.plan_id
         WHERE s.status IN ('ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE_PERIOD')
       ) sub_meta ON sub_meta.photographer_id = e.photographer_id
       LEFT JOIN (
         SELECT event_id, COUNT(*) AS photo_count, COALESCE(SUM(byte_size), 0) AS total_bytes
         FROM photo_assets
         WHERE deleted_at IS NULL AND status != 'deleted'
         GROUP BY event_id
       ) pa_stats ON pa_stats.event_id = e.id
       LEFT JOIN (
         SELECT event_id, id, last_error
         FROM event_cleanup_jobs
         WHERE status = 'failed'
       ) fj ON fj.event_id = e.id
       WHERE e.deleted_at IS NULL`,
    );
  }

  private mapRawRows(rows: RawEventRow[], nowMs: number): Array<AdminAlbumExpiryRow & { planKey: string; expiryMs: number }> {
    const seen = new Set<string>();
    const out: Array<AdminAlbumExpiryRow & { planKey: string; expiryMs: number }> = [];
    for (const r of rows) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      const life = resolveAlbumLifecycle(r, nowMs);
      out.push({
        id: r.id,
        name: r.name,
        photographer_id: r.photographer_id,
        photographer_name: r.photographer_name,
        photographer_email: r.photographer_email,
        plan_slug: life.planSlug,
        plan_name: life.planName,
        planKey: life.planKey,
        retention_days: life.retentionDays,
        created_at: r.created_at,
        published_at: r.published_at ?? null,
        expiry_at: life.expiryAt,
        expiryMs: life.expiryMs,
        days_remaining: life.daysRemaining,
        days_overdue: life.daysOverdue,
        is_expired: life.isExpired,
        photo_count: Number(r.photo_count ?? 0),
        total_bytes: Number(r.total_bytes ?? 0),
        status: r.status,
        cleanup_status: r.cleanup_status ?? 'none',
        expiry_status: life.expiryStatus,
        expiry_status_label: life.label,
        has_drive_folder: Boolean(r.drive_folder_id || r.storage_folder_id),
        last_cleanup_error: r.failed_job_error ?? null,
        failed_job_id: r.failed_job_id ?? null,
      });
    }
    return out;
  }

  async getOverview() {
    const nowMs = Date.now();
    const [rawRows, historyCounts] = await Promise.all([
      this.fetchAllActiveEvents(),
      this.ctx.db.get<{ completed_cnt: number; failed_cnt: number }>(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed_cnt,
           COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed_cnt
         FROM event_cleanup_jobs`,
      ),
    ]);

    const mapped = this.mapRawRows(rawRows, nowMs);
    let totalActive = 0;
    let expiringSoon = 0;
    let expiredCount = 0;
    let awaitingCleanup = 0;
    let albumFailed = 0;

    for (const a of mapped) {
      if (a.expiry_status === 'active') totalActive += 1;
      else if (a.expiry_status === 'expiring_soon') {
        totalActive += 1;
        expiringSoon += 1;
      } else if (a.expiry_status === 'expired') {
        expiredCount += 1;
        awaitingCleanup += 1;
      } else if (a.expiry_status === 'cleanup_in_progress') {
        expiredCount += 1;
        awaitingCleanup += 1;
      } else if (a.expiry_status === 'cleanup_failed') {
        expiredCount += 1;
        awaitingCleanup += 1;
        albumFailed += 1;
      }
    }

    return {
      total_active: totalActive,
      expiring_soon: expiringSoon,
      expired_albums: expiredCount,
      awaiting_cleanup: awaitingCleanup,
      cleaned_completed: Number(historyCounts?.completed_cnt ?? 0),
      cleanup_failed: Math.max(albumFailed, Number(historyCounts?.failed_cnt ?? 0)),
    };
  }

  async listAlbums(input: {
    tab?: 'active' | 'expiring_soon' | 'expired' | 'all';
    plan?: string;
    status?: string;
    photographer_id?: string;
    date_from?: string;
    date_to?: string;
    q?: string;
    sort?: string;
    page?: number;
    limit?: number;
  }) {
    const nowMs = Date.now();
    const [rawRows, photographers] = await Promise.all([
      this.fetchAllActiveEvents(),
      this.ctx.db.query<{ id: string; display_name: string; email: string }>(
        `SELECT ph.id, ph.display_name, pr.email
         FROM photographers ph
         JOIN profiles pr ON pr.id = ph.profile_id
         ORDER BY LOWER(ph.display_name) ASC`,
      ),
    ]);

    let items = this.mapRawRows(rawRows, nowMs);

    const tab = input.tab ?? 'all';
    if (tab === 'active') {
      items = items.filter((a) => a.expiry_status === 'active' || a.expiry_status === 'expiring_soon');
    } else if (tab === 'expiring_soon') {
      items = items.filter((a) => a.expiry_status === 'expiring_soon');
    } else if (tab === 'expired') {
      items = items.filter(
        (a) =>
          a.expiry_status === 'expired' ||
          a.expiry_status === 'cleanup_in_progress' ||
          a.expiry_status === 'cleanup_failed',
      );
    }

    if (input.plan && input.plan !== 'all') {
      const targetPlan = input.plan.toLowerCase();
      items = items.filter((a) => a.planKey === targetPlan);
    }
    if (input.status && input.status !== 'all') {
      items = items.filter((a) => a.expiry_status === input.status);
    }
    if (input.photographer_id && input.photographer_id !== 'all') {
      items = items.filter((a) => a.photographer_id === input.photographer_id);
    }
    if (input.date_from) {
      const fromMs = Date.parse(input.date_from);
      if (Number.isFinite(fromMs)) items = items.filter((a) => a.expiryMs >= fromMs);
    }
    if (input.date_to) {
      const toMs = Date.parse(`${input.date_to.slice(0, 10)}T23:59:59.999Z`);
      if (Number.isFinite(toMs)) items = items.filter((a) => a.expiryMs <= toMs);
    }
    if (input.q?.trim()) {
      const q = input.q.trim().toLowerCase();
      items = items.filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.photographer_name.toLowerCase().includes(q) ||
          a.photographer_email.toLowerCase().includes(q),
      );
    }

    const sort = input.sort ?? (tab === 'expired' ? 'expiry_asc' : 'created_desc');
    items.sort((a, b) => {
      if (sort === 'expiry_asc') return a.expiryMs - b.expiryMs;
      if (sort === 'expiry_desc') return b.expiryMs - a.expiryMs;
      if (sort === 'created_asc') return Date.parse(a.created_at) - Date.parse(b.created_at);
      if (sort === 'photos_desc') return b.photo_count - a.photo_count;
      if (sort === 'name_asc') return a.name.localeCompare(b.name);
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    });

    const limit = Math.min(100, Math.max(1, Number(input.limit ?? 20)));
    const page = Math.max(1, Number(input.page ?? 1));
    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const slice = items.slice((page - 1) * limit, page * limit);

    return {
      items: slice,
      total,
      page,
      limit,
      total_pages: totalPages,
      photographers,
    };
  }

  async listHistory(input: { q?: string; status?: string; plan?: string; page?: number; limit?: number }) {
    const rows = await this.ctx.db.query<{
      id: string;
      event_id: string;
      event_name: string;
      photographer_id: string;
      photographer_name: string | null;
      photographer_email: string | null;
      live_photographer_name: string | null;
      live_photographer_email: string | null;
      plan_name: string | null;
      plan_slug: string | null;
      retention_days: number | null;
      expiry_at: string | null;
      admin_email: string | null;
      drive_folder_id: string | null;
      status: string;
      records_removed_json: string | Record<string, number> | null;
      total_records_removed: number | null;
      last_error: string | null;
      override_reason: string | null;
      created_at: string;
      completed_at: string | null;
    }>(
      `SELECT j.id, j.event_id, j.event_name, j.photographer_id,
              j.photographer_name, j.photographer_email,
              ph.display_name AS live_photographer_name, pr.email AS live_photographer_email,
              j.plan_name, j.plan_slug, j.retention_days, j.expiry_at,
              j.admin_email, j.drive_folder_id, j.status,
              j.records_removed_json, j.total_records_removed, j.last_error, j.override_reason,
              j.created_at, j.completed_at
       FROM event_cleanup_jobs j
       LEFT JOIN photographers ph ON ph.id = j.photographer_id
       LEFT JOIN profiles pr ON pr.id = ph.profile_id
       ORDER BY COALESCE(j.completed_at, j.created_at) DESC`,
    );

    let items: AdminCleanupHistoryRow[] = rows.map((r) => {
      let parsedCounts: Record<string, number> = {};
      if (r.records_removed_json) {
        if (typeof r.records_removed_json === 'string') {
          try {
            parsedCounts = JSON.parse(r.records_removed_json) as Record<string, number>;
          } catch {
            parsedCounts = {};
          }
        } else {
          parsedCounts = r.records_removed_json;
        }
      }
      const statusLabel =
        r.status === 'completed'
          ? 'Cleanup Completed'
          : r.status === 'failed'
            ? 'Cleanup Failed'
            : 'Cleanup in Progress';
      return {
        id: r.id,
        event_id: r.event_id,
        album_name: r.event_name,
        photographer_id: r.photographer_id,
        photographer_name: r.photographer_name ?? r.live_photographer_name ?? 'Photographer',
        photographer_email: r.photographer_email ?? r.live_photographer_email ?? '',
        plan_name: planDisplayName(r.plan_slug, r.plan_name),
        plan_slug: r.plan_slug,
        retention_days: Number(r.retention_days ?? 15),
        expiry_at: r.expiry_at,
        cleanup_date: r.completed_at ?? r.created_at,
        admin_email: r.admin_email,
        status: r.status,
        status_label: statusLabel,
        total_records_removed: Number(r.total_records_removed ?? 0),
        records_removed: parsedCounts,
        drive_preserved: true,
        has_drive_folder: Boolean(r.drive_folder_id),
        last_error: r.last_error,
        can_retry: r.status === 'failed',
        override_reason: r.override_reason,
      };
    });

    if (input.status && input.status !== 'all') {
      items = items.filter((h) => h.status === input.status);
    }
    if (input.plan && input.plan !== 'all') {
      const p = input.plan.toLowerCase();
      items = items.filter((h) => normalizePlanKey(h.plan_slug, h.plan_name) === p);
    }
    if (input.q?.trim()) {
      const q = input.q.trim().toLowerCase();
      items = items.filter(
        (h) =>
          h.album_name.toLowerCase().includes(q) ||
          h.photographer_name.toLowerCase().includes(q) ||
          h.photographer_email.toLowerCase().includes(q) ||
          (h.admin_email ?? '').toLowerCase().includes(q),
      );
    }

    const limit = Math.min(100, Math.max(1, Number(input.limit ?? 20)));
    const page = Math.max(1, Number(input.page ?? 1));
    const total = items.length;
    return {
      items: items.slice((page - 1) * limit, page * limit),
      total,
      page,
      limit,
      total_pages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  /**
   * Permanently removes application/database state for an album from FluxGet ONLY.
   * NEVER deletes, trashes, moves, or disconnects anything in Google Drive.
   */
  async deleteAlbumFromFluxget(input: {
    albumId: string;
    adminProfileId: string;
    adminEmail: string;
    overrideActive?: boolean;
    overrideReason?: string;
    retryJobId?: string;
  }) {
    const raw = await this.ctx.db.get<RawEventRow>(
      `SELECT e.id, e.name, e.photographer_id,
              COALESCE(ph.display_name, pr.full_name, pr.email) AS photographer_name,
              pr.email AS photographer_email,
              e.plan_id, e.plan_slug, e.plan_name,
              sub_meta.plan_slug AS sub_plan_slug,
              sub_meta.plan_name AS sub_plan_name,
              sub_meta.trial_days AS sub_trial_days,
              e.retention_days, e.status, e.cleanup_status,
              e.drive_folder_id, e.storage_folder_id,
              e.event_expiry_at, e.expires_at, e.published_at, e.created_at,
              (SELECT COUNT(*) FROM photo_assets pa WHERE pa.event_id = e.id AND pa.deleted_at IS NULL) AS photo_count,
              0 AS total_bytes,
              NULL AS failed_job_id,
              NULL AS failed_job_error
       FROM events e
       JOIN photographers ph ON ph.id = e.photographer_id
       JOIN profiles pr ON pr.id = ph.profile_id
       LEFT JOIN (
         SELECT s.photographer_id, pl.slug AS plan_slug, pl.name AS plan_name, pl.trial_days
         FROM subscriptions s
         JOIN plans pl ON pl.id = s.plan_id
         WHERE s.status IN ('ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE_PERIOD')
       ) sub_meta ON sub_meta.photographer_id = e.photographer_id
       WHERE e.id = $1 AND e.deleted_at IS NULL
       LIMIT 1`,
      [input.albumId],
    );

    if (!raw) {
      const priorDone = await this.ctx.db.get<{ id: string; status: string; total_records_removed: number }>(
        `SELECT id, status, total_records_removed FROM event_cleanup_jobs
         WHERE event_id = $1 AND status = 'completed' ORDER BY completed_at DESC LIMIT 1`,
        [input.albumId],
      );
      if (priorDone) {
        return {
          already_deleted: true,
          album_id: input.albumId,
          cleanup_job_id: priorDone.id,
          total_records_removed: Number(priorDone.total_records_removed ?? 0),
          drive_preserved: true,
        };
      }
      throw new EntitlementError('NOT_FOUND', 'Album not found', 404);
    }

    const life = resolveAlbumLifecycle(raw, Date.now());
    const allowProtectedCleanup =
      life.isExpired ||
      raw.cleanup_status === 'cleanup_failed' ||
      raw.cleanup_status === 'cleanup_pending';

    if (!allowProtectedCleanup) {
      if (!input.overrideActive) {
        throw new EntitlementError(
          'ACTIVE_ALBUM_PROTECTED',
          'Active albums cannot be deleted through standard expiry cleanup. Enable explicit admin override to proceed.',
          409,
        );
      }
      if (!input.overrideReason || input.overrideReason.trim().length < 8) {
        throw new EntitlementError(
          'OVERRIDE_REASON_REQUIRED',
          'Provide an explicit administrative reason (at least 8 characters) before overriding active album protection.',
          400,
        );
      }
    }

    const existingFailedJob = input.retryJobId
      ? await this.ctx.db.get<{ id: string; attempt_count: number }>(
          `SELECT id, attempt_count FROM event_cleanup_jobs WHERE id = $1 AND event_id = $2`,
          [input.retryJobId, raw.id],
        )
      : await this.ctx.db.get<{ id: string; attempt_count: number }>(
          `SELECT id, attempt_count FROM event_cleanup_jobs WHERE event_id = $1 AND status IN ('failed', 'cleanup_pending') ORDER BY created_at DESC LIMIT 1`,
          [raw.id],
        );

    const jobId = existingFailedJob?.id ?? crypto.randomUUID();
    const attemptCount = Number(existingFailedJob?.attempt_count ?? 0) + 1;
    const preservedDriveFolderId = raw.drive_folder_id ?? raw.storage_folder_id ?? null;
    const nowIso = new Date().toISOString();

    await this.ctx.db.run(
      `UPDATE events
       SET cleanup_status = 'cleanup_pending', status = 'expired', cleanup_started_at = COALESCE(cleanup_started_at, $1), updated_at = $1
       WHERE id = $2`,
      [nowIso, raw.id],
    );

    const recordsRemoved: Record<string, number> = {};

    try {
      await this.ctx.db.transaction(async (tx) => {
        // 1. Revoke access & clear self-referencing cover_file_id before deleting child rows
        await tx.run(`UPDATE events SET cover_file_id = NULL WHERE id = $1`, [raw.id]);

        const otpRes = await tx.run(
          `DELETE FROM guest_otp_challenges WHERE access_token_id IN (SELECT id FROM event_access_tokens WHERE event_id = $1)`,
          [raw.id],
        );
        recordsRemoved.guest_otp_challenges = otpRes.changes;

        const faceRes = await tx.run(
          `DELETE FROM face_index_records
           WHERE event_id = $1
              OR photo_asset_id IN (SELECT id FROM photo_assets WHERE event_id = $1)`,
          [raw.id],
        );
        recordsRemoved.face_index_records = faceRes.changes;

        const jobsRes = await tx.run(
          `DELETE FROM processing_jobs
           WHERE event_id = $1
              OR photo_asset_id IN (SELECT id FROM photo_assets WHERE event_id = $1)`,
          [raw.id],
        );
        recordsRemoved.processing_jobs = jobsRes.changes;

        const dlRes = await tx.run(`DELETE FROM download_logs WHERE event_id = $1`, [raw.id]);
        recordsRemoved.download_logs = dlRes.changes;

        const sessRes = await tx.run(`DELETE FROM upload_sessions WHERE event_id = $1`, [raw.id]);
        recordsRemoved.upload_sessions = sessRes.changes;

        const c2cJobsRes = await tx.run(`DELETE FROM c2c_transfer_jobs WHERE event_id = $1`, [raw.id]);
        recordsRemoved.c2c_transfer_jobs = c2cJobsRes.changes;

        const c2cProfilesRes = await tx.run(`DELETE FROM c2c_camera_profiles WHERE event_id = $1`, [raw.id]);
        recordsRemoved.c2c_camera_profiles = c2cProfilesRes.changes;

        const fsRes = await tx.run(`DELETE FROM face_search_settings WHERE event_id = $1`, [raw.id]);
        recordsRemoved.face_search_settings = fsRes.changes;

        const membersRes = await tx.run(`DELETE FROM event_members WHERE event_id = $1`, [raw.id]);
        recordsRemoved.event_members = membersRes.changes;

        const tokRes = await tx.run(`DELETE FROM event_access_tokens WHERE event_id = $1`, [raw.id]);
        recordsRemoved.event_access_tokens = tokRes.changes;

        const assetsRes = await tx.run(`DELETE FROM photo_assets WHERE event_id = $1`, [raw.id]);
        recordsRemoved.photo_assets = assetsRes.changes;

        const eventRes = await tx.run(`DELETE FROM events WHERE id = $1`, [raw.id]);
        recordsRemoved.events = eventRes.changes;

        // Verify zero residual album or asset records remain before recording success.
        const leftoverAssets = await tx.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM photo_assets WHERE event_id = $1`, [raw.id]);
        const leftoverEvent = await tx.get<{ id: string }>(`SELECT id FROM events WHERE id = $1`, [raw.id]);
        if (Number(leftoverAssets?.cnt ?? 0) > 0 || leftoverEvent) {
          throw new Error('Verification check failed: album records still present after deletion');
        }

        const totalRemoved = Object.values(recordsRemoved).reduce((sum, n) => sum + Number(n || 0), 0);
        const doneAt = new Date().toISOString();

        if (existingFailedJob) {
          await tx.run(
            `UPDATE event_cleanup_jobs
             SET status = 'completed',
                 drive_retention_action = 'keep',
                 drive_folder_id = COALESCE(drive_folder_id, $1),
                 attempt_count = $2,
                 last_error = NULL,
                 admin_profile_id = $3,
                 admin_email = $4,
                 records_removed_json = $5,
                 total_records_removed = $6,
                 override_reason = COALESCE($7, override_reason),
                 deleted_source = 'admin_manual',
                 completed_at = $8,
                 updated_at = $8
             WHERE id = $9`,
            [
              preservedDriveFolderId,
              attemptCount,
              input.adminProfileId,
              input.adminEmail,
              JSON.stringify(recordsRemoved),
              totalRemoved,
              input.overrideReason?.trim() || null,
              doneAt,
              jobId,
            ],
          );
        } else {
          await tx.run(
            `INSERT INTO event_cleanup_jobs
               (id, photographer_id, event_id, event_name, photographer_name, photographer_email,
                plan_name, plan_slug, retention_days, album_created_at, expiry_at,
                admin_profile_id, admin_email, drive_retention_action, drive_folder_id,
                target_drive_ids_json, trashed_count, status, attempt_count, max_attempts,
                next_retry_at, records_removed_json, total_records_removed, deleted_source, override_reason,
                created_at, updated_at, completed_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'keep', $14, '[]', 0, 'completed', $15, 6, $16, $17, $18, 'admin_manual', $19, $16, $16, $16)`,
            [
              jobId,
              raw.photographer_id,
              raw.id,
              raw.name,
              raw.photographer_name,
              raw.photographer_email,
              life.planName,
              life.planSlug,
              life.retentionDays,
              raw.created_at,
              life.expiryAt,
              input.adminProfileId,
              input.adminEmail,
              preservedDriveFolderId,
              attemptCount,
              doneAt,
              JSON.stringify(recordsRemoved),
              totalRemoved,
              input.overrideReason?.trim() || null,
            ],
          );
        }
      });

      // Clean only local disk preview cache and Supabase Storage bucket prefixes if any exist (NEVER Google Drive).
      await fs.promises.rm(path.join(this.ctx.config.previewCacheDir, raw.id), { recursive: true, force: true }).catch(() => null);
      await this.cleanSupabaseStoragePrefix(raw.id).catch(() => null);

      const totalRemoved = Object.values(recordsRemoved).reduce((sum, n) => sum + Number(n || 0), 0);
      return {
        already_deleted: false,
        album_id: raw.id,
        album_name: raw.name,
        cleanup_job_id: jobId,
        total_records_removed: totalRemoved,
        records_removed: recordsRemoved,
        drive_preserved: true,
        preserved_drive_folder_id: preservedDriveFolderId,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Album cleanup failed';
      const failAt = new Date().toISOString();
      await this.ctx.db
        .run(
          `UPDATE events SET cleanup_status = 'cleanup_failed', updated_at = $1 WHERE id = $2`,
          [failAt, raw.id],
        )
        .catch(() => null);

      if (existingFailedJob) {
        await this.ctx.db
          .run(
            `UPDATE event_cleanup_jobs
             SET status = 'failed', attempt_count = $1, last_error = $2, admin_profile_id = $3, admin_email = $4, updated_at = $5
             WHERE id = $6`,
            [attemptCount, msg.slice(0, 500), input.adminProfileId, input.adminEmail, failAt, jobId],
          )
          .catch(() => null);
      } else {
        await this.ctx.db
          .run(
            `INSERT INTO event_cleanup_jobs
               (id, photographer_id, event_id, event_name, photographer_name, photographer_email,
                plan_name, plan_slug, retention_days, album_created_at, expiry_at,
                admin_profile_id, admin_email, drive_retention_action, drive_folder_id,
                target_drive_ids_json, trashed_count, status, attempt_count, max_attempts,
                next_retry_at, records_removed_json, total_records_removed, deleted_source, override_reason,
                last_error, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'keep', $14, '[]', 0, 'failed', $15, 6, $16, '{}', 0, 'admin_manual', $17, $18, $16, $16)`,
            [
              jobId,
              raw.photographer_id,
              raw.id,
              raw.name,
              raw.photographer_name,
              raw.photographer_email,
              life.planName,
              life.planSlug,
              life.retentionDays,
              raw.created_at,
              life.expiryAt,
              input.adminProfileId,
              input.adminEmail,
              preservedDriveFolderId,
              attemptCount,
              failAt,
              input.overrideReason?.trim() || null,
              msg.slice(0, 500),
            ],
          )
          .catch(() => null);
      }
      throw err;
    }
  }

  /** Removes any objects under `<albumId>/` from Supabase Storage buckets if present; skips when none configured. */
  private async cleanSupabaseStoragePrefix(albumId: string): Promise<void> {
    const base = this.ctx.config.supabaseUrl;
    const key = this.ctx.config.supabaseServiceRoleKey;
    if (!base || !key) return;
    const res = await fetch(`${base}/storage/v1/bucket`, {
      headers: { authorization: `Bearer ${key}`, apikey: key },
    });
    if (!res.ok) return;
    const buckets = (await res.json().catch(() => [])) as Array<{ name?: string; id?: string }>;
    if (!Array.isArray(buckets) || buckets.length === 0) return;

    for (const b of buckets) {
      const bucket = b.id || b.name;
      if (!bucket) continue;
      const listRes = await fetch(`${base}/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${key}`,
          apikey: key,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ prefix: `${albumId}/`, limit: 1000 }),
      });
      if (!listRes.ok) continue;
      const objs = (await listRes.json().catch(() => [])) as Array<{ name?: string }>;
      const paths = objs.map((o) => o.name).filter((n): n is string => Boolean(n)).map((n) => `${albumId}/${n}`);
      if (paths.length === 0) continue;
      await fetch(`${base}/storage/v1/object/${encodeURIComponent(bucket)}`, {
        method: 'DELETE',
        headers: {
          authorization: `Bearer ${key}`,
          apikey: key,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ prefixes: paths }),
      });
    }
  }
}
