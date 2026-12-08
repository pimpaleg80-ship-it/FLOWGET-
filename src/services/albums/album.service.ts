import crypto from 'node:crypto';
import type { AppContext } from '../../context.ts';
import type { AlbumFolderStructure } from '../../ports/storage.ts';
import { EntitlementError, getPlanAlbumRetentionDays, PlansService } from '../billing/plans.service.ts';
import { GoogleDriveApiError } from '../google/drive-http.ts';
import { QrService } from '../qr/qr.service.ts';
import { computeEventExpiryAt } from './event-cleanup.service.ts';
import {
  getPlanDesignTier,
  parseGuestDesignJson,
  validateGuestDesignForTier,
  type GuestExperienceDesign,
} from './guest-design.ts';

export interface AlbumSummaryRow {
  id: string;
  photographer_id: string;
  name: string;
  event_type: string;
  event_date: string;
  location: string | null;
  description: string | null;
  cover_file_id: string | null;
  access_mode: string;
  status: string;
  storage_folder_id: string | null;
  drive_folder_id?: string | null;
  photos_folder_id: string | null;
  videos_folder_id: string | null;
  other_media_folder_id: string | null;
  thumbnail_folder_id?: string | null;
  preview_folder_id?: string | null;
  large_preview_folder_id?: string | null;
  downloads_enabled: number | boolean;
  upload_enabled?: number | boolean;
  expires_at: string | null;
  event_ends_at?: string | null;
  event_expiry_at?: string | null;
  drive_retention_action?: string | null;
  cleanup_status?: string | null;
  guest_design_json?: string | null;
  retention_days: number;
  plan_id?: string | null;
  plan_slug?: string | null;
  plan_name?: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  image_count?: number;
  video_count?: number;
  other_count?: number;
  photo_count?: number;
  total_bytes?: number;
  face_search_enabled?: number | boolean;
}

export interface AlbumDto {
  id: string;
  owner_id: string;
  name: string;
  title: string;
  event_type: string;
  event_date: string;
  location: string;
  description: string;
  cover_file_id: string | null;
  cover_thumbnail_url: string | null;
  access_mode: string;
  status: string;
  drive_folder_id: string | null;
  downloads_enabled: boolean;
  upload_enabled: boolean;
  expires_at: string | null;
  event_ends_at: string | null;
  event_expiry_at: string | null;
  drive_retention_action: 'keep' | 'trash';
  cleanup_status: string;
  retention_days: number;
  plan_slug: string | null;
  plan_name: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  image_count: number;
  video_count: number;
  other_count: number;
  photo_count: number;
  total_bytes: number;
  face_search_enabled: boolean;
  share_status: 'active' | 'expired' | 'revoked' | 'none';
  qr_url: string | null;
  qr_prefix: string | null;
  qr_expires_at: string | null;
  guest_design: GuestExperienceDesign;
}

export interface CreateAlbumInput {
  name: string;
  event_type: string;
  event_date: string;
  location?: string;
  description?: string;
  access_mode?: 'public' | 'pin' | 'otp' | 'private';
  downloads_enabled?: boolean;
  upload_enabled?: boolean;
  expires_at?: string;
  event_ends_at?: string | null;
  drive_retention_action?: 'keep' | 'trash';
  retention_days?: number;
  existing_drive_folder_id?: string;
  guest_design?: GuestExperienceDesign;
}

export interface UpdateAlbumInput {
  name?: string;
  event_type?: string;
  event_date?: string;
  location?: string | null;
  description?: string | null;
  cover_file_id?: string | null;
  access_mode?: 'public' | 'pin' | 'otp' | 'private';
  downloads_enabled?: boolean;
  upload_enabled?: boolean;
  expires_at?: string | null;
  event_ends_at?: string | null;
  drive_retention_action?: 'keep' | 'trash';
  retention_days?: number;
  status?: 'draft' | 'active' | 'published' | 'archived' | 'expired';
}

const albumFolderLocks = new Map<string, Promise<unknown>>();

async function withAlbumFolderLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = albumFolderLocks.get(key);
  const next = (prev ? prev.catch(() => null) : Promise.resolve()).then(fn);
  albumFolderLocks.set(key, next);
  try {
    return await next;
  } finally {
    if (albumFolderLocks.get(key) === next) {
      albumFolderLocks.delete(key);
    }
  }
}

export class AlbumService {
  private ctx: AppContext;
  private qr: QrService;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
    this.qr = new QrService(ctx.db, ctx.config);
  }

  private async hydrateAlbum(row: AlbumSummaryRow, galleryBaseUrl?: string): Promise<AlbumDto> {
    const share = await this.qr.getOwnerShareInfo(row.id, galleryBaseUrl);
    return {
      id: row.id,
      owner_id: row.photographer_id,
      name: row.name,
      title: row.name,
      event_type: row.event_type,
      event_date: row.event_date,
      location: row.location ?? '',
      description: row.description ?? '',
      cover_file_id: row.cover_file_id ?? null,
      cover_thumbnail_url: row.cover_file_id
        ? `/api/albums/${row.id}/media/${row.cover_file_id}/thumbnail`
        : null,
      access_mode: row.access_mode,
      status: row.status,
      drive_folder_id: row.drive_folder_id ?? row.storage_folder_id ?? null,
      downloads_enabled: row.downloads_enabled === undefined ? true : Boolean(row.downloads_enabled),
      upload_enabled: Boolean(row.upload_enabled),
      expires_at: row.expires_at ?? null,
      event_ends_at: row.event_ends_at ?? null,
      event_expiry_at: row.event_expiry_at ?? null,
      drive_retention_action: row.drive_retention_action === 'trash' ? 'trash' : 'keep',
      cleanup_status: row.cleanup_status ?? 'none',
      retention_days: Number(row.retention_days ?? 15),
      plan_slug: row.plan_slug ?? null,
      plan_name: row.plan_name ?? null,
      published_at: row.published_at ?? null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      image_count: Number(row.image_count ?? 0),
      video_count: Number(row.video_count ?? 0),
      other_count: Number(row.other_count ?? 0),
      photo_count: Number(row.photo_count ?? row.image_count ?? 0) + Number(row.video_count ?? 0),
      total_bytes: Number(row.total_bytes ?? 0),
      face_search_enabled: Boolean(row.face_search_enabled),
      share_status: share.share_status,
      qr_url: share.qr_url,
      qr_prefix: share.token_prefix || null,
      qr_expires_at: share.expires_at,
      guest_design: parseGuestDesignJson(row.guest_design_json),
    };
  }

  private async ensureFoldersForAlbum(
    photographerId: string,
    albumId: string,
    name: string,
    existingDriveFolderId?: string,
  ): Promise<Partial<AlbumFolderStructure>> {
    if (existingDriveFolderId && this.ctx.gdrive) {
      const folder = await this.ctx.gdrive.drive.verifyExistingFolder(photographerId, existingDriveFolderId);
      return {
        folderId: folder.id,
        photosFolderId: folder.id,
        videosFolderId: folder.id,
        otherMediaFolderId: folder.id,
      };
    }

    if (this.ctx.storage.providerName === 'local') {
      if (this.ctx.storage.ensureAlbumFolders) {
        return this.ctx.storage.ensureAlbumFolders(photographerId, albumId, name);
      }
      return { folderId: await this.ctx.storage.ensureEventFolder(photographerId, albumId, name) };
    }

    const conn = await this.ctx.db.get<{ status: string; encrypted_refresh_token: string | null }>(
      `SELECT status, encrypted_refresh_token FROM google_drive_connections WHERE photographer_id = $1`,
      [photographerId],
    );
    if (conn && conn.status !== 'disconnected' && conn.encrypted_refresh_token) {
      if (this.ctx.storage.ensureAlbumFolders) {
        return this.ctx.storage.ensureAlbumFolders(photographerId, albumId, name);
      }
      return { folderId: await this.ctx.storage.ensureEventFolder(photographerId, albumId, name) };
    }
    return {};
  }

  async createAlbum(
    photographerId: string,
    input: CreateAlbumInput,
    galleryBaseUrl?: string,
  ): Promise<AlbumDto> {
    await new PlansService(this.ctx).assertCanCreateEvent(photographerId);

    const albumId = crypto.randomUUID();
    const now = new Date().toISOString();
    const folders = await this.ensureFoldersForAlbum(
      photographerId,
      albumId,
      input.name,
      input.existing_drive_folder_id,
    );

    const downloadsVal =
      this.ctx.db.dialect === 'postgres'
        ? input.downloads_enabled ?? true
        : (input.downloads_enabled ?? true)
          ? 1
          : 0;
    const uploadEnabledVal =
      this.ctx.db.dialect === 'postgres'
        ? input.upload_enabled ?? false
        : (input.upload_enabled ?? false)
          ? 1
          : 0;

    const plansSvc = new PlansService(this.ctx);
    const currentSub = await plansSvc.getCurrentSubscription(photographerId);
    const snapshotPlanId = currentSub?.plan?.id ?? null;
    const snapshotPlanSlug = currentSub?.plan?.slug ?? null;
    const snapshotPlanName = currentSub?.plan?.name ?? (currentSub ? 'Trial' : 'Standard');
    const resolvedRetentionDays =
      input.retention_days ?? (currentSub?.plan ? getPlanAlbumRetentionDays(currentSub.plan) : 15);

    const eventEndsAt = input.event_ends_at ?? null;
    const eventExpiryAt = eventEndsAt
      ? computeEventExpiryAt(eventEndsAt)
      : (input.expires_at ?? new Date(Date.parse(now) + resolvedRetentionDays * 86_400_000).toISOString());
    const retentionAction = input.drive_retention_action === 'trash' ? 'trash' : 'keep';

    await this.ctx.db.run(
      `INSERT INTO events
         (id, photographer_id, name, event_type, event_date, location, description,
          access_mode, status, storage_folder_id, drive_folder_id, photos_folder_id, videos_folder_id, other_media_folder_id,
          thumbnail_folder_id, preview_folder_id, large_preview_folder_id,
          downloads_enabled, upload_enabled, expires_at, event_ends_at, event_expiry_at, drive_retention_action,
          retention_days, plan_id, plan_slug, plan_name, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft', $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28)`,
      [
        albumId,
        photographerId,
        input.name,
        input.event_type,
        input.event_date,
        input.location ?? null,
        input.description ?? null,
        input.access_mode ?? 'public',
        folders.folderId ?? null,
        folders.folderId ?? null,
        folders.photosFolderId ?? null,
        folders.videosFolderId ?? null,
        folders.otherMediaFolderId ?? null,
        folders.thumbnailFolderId ?? null,
        folders.previewFolderId ?? null,
        folders.largePreviewFolderId ?? null,
        downloadsVal,
        uploadEnabledVal,
        input.expires_at ?? null,
        eventEndsAt,
        eventExpiryAt,
        retentionAction,
        resolvedRetentionDays,
        snapshotPlanId,
        snapshotPlanSlug,
        snapshotPlanName,
        now,
        now,
      ],
    );

    // Issue a single permanent public share token at album creation so the QR destination never changes on edits.
    const ph = await this.ctx.db.get<{ profile_id: string }>(
      `SELECT profile_id FROM photographers WHERE id = $1`,
      [photographerId],
    );
    await this.qr.issueShareToken({
      albumId,
      actorProfileId: ph?.profile_id ?? photographerId,
      revokeExisting: false,
      galleryBaseUrl,
    });

    if (input.guest_design) {
      const tier = getPlanDesignTier(currentSub?.plan ?? null);
      const validated = validateGuestDesignForTier(input.guest_design, tier, null);
      if (!validated.ok) {
        throw new EntitlementError('PLAN_UPGRADE_REQUIRED', validated.message, 403);
      }
      await this.ctx.db.run(
        `UPDATE events SET guest_design_json = $1 WHERE id = $2`,
        [JSON.stringify(validated.design), albumId],
      );
    }

    const created = await this.getAlbumById(photographerId, albumId, galleryBaseUrl);
    if (!created) throw new Error('Album creation failed unexpectedly');
    return created;
  }

  async listAlbums(photographerId: string, galleryBaseUrl?: string): Promise<AlbumDto[]> {
    const rows = await this.ctx.db.query<AlbumSummaryRow>(
      `SELECT e.*,
              COALESCE(SUM(CASE WHEN pa.id IS NOT NULL AND pa.media_type = 'image' THEN 1 ELSE 0 END), 0) AS image_count,
              COALESCE(SUM(CASE WHEN pa.id IS NOT NULL AND pa.media_type = 'video' THEN 1 ELSE 0 END), 0) AS video_count,
              COALESCE(SUM(CASE WHEN pa.id IS NOT NULL AND pa.media_type = 'other' THEN 1 ELSE 0 END), 0) AS other_count,
              COALESCE(SUM(CASE WHEN pa.id IS NOT NULL THEN pa.byte_size ELSE 0 END), 0) AS total_bytes,
              COUNT(pa.id) AS photo_count,
              COALESCE(MAX(CASE WHEN fs.enabled THEN 1 ELSE 0 END), 0) AS face_search_enabled
       FROM events e
       LEFT JOIN photo_assets pa ON pa.event_id = e.id AND pa.deleted_at IS NULL AND pa.status != 'deleted'
       LEFT JOIN face_search_settings fs ON fs.event_id = e.id
       WHERE (e.photographer_id = $1 OR EXISTS (
         SELECT 1 FROM event_members em WHERE em.event_id = e.id AND em.photographer_id = $1
       )) AND e.deleted_at IS NULL
       GROUP BY e.id
       ORDER BY e.created_at DESC`,
      [photographerId],
    );
    return Promise.all(rows.map((r) => this.hydrateAlbum(r, galleryBaseUrl)));
  }

  async getAlbumById(
    photographerId: string,
    albumId: string,
    galleryBaseUrl?: string,
  ): Promise<AlbumDto | null> {
    const row = await this.ctx.db.get<AlbumSummaryRow>(
      `SELECT e.*,
              COALESCE(SUM(CASE WHEN pa.id IS NOT NULL AND pa.media_type = 'image' THEN 1 ELSE 0 END), 0) AS image_count,
              COALESCE(SUM(CASE WHEN pa.id IS NOT NULL AND pa.media_type = 'video' THEN 1 ELSE 0 END), 0) AS video_count,
              COALESCE(SUM(CASE WHEN pa.id IS NOT NULL AND pa.media_type = 'other' THEN 1 ELSE 0 END), 0) AS other_count,
              COALESCE(SUM(CASE WHEN pa.id IS NOT NULL THEN pa.byte_size ELSE 0 END), 0) AS total_bytes,
              COUNT(pa.id) AS photo_count,
              COALESCE(MAX(CASE WHEN fs.enabled THEN 1 ELSE 0 END), 0) AS face_search_enabled
       FROM events e
       LEFT JOIN photo_assets pa ON pa.event_id = e.id AND pa.deleted_at IS NULL AND pa.status != 'deleted'
       LEFT JOIN face_search_settings fs ON fs.event_id = e.id
       WHERE e.id = $1 AND e.deleted_at IS NULL AND (
         e.photographer_id = $2 OR EXISTS (
           SELECT 1 FROM event_members em WHERE em.event_id = e.id AND em.photographer_id = $2
         )
       )
       GROUP BY e.id`,
      [albumId, photographerId],
    );
    if (!row) return null;
    return this.hydrateAlbum(row, galleryBaseUrl);
  }

  async updateAlbum(
    photographerId: string,
    albumId: string,
    patch: UpdateAlbumInput,
    galleryBaseUrl?: string,
  ): Promise<{ album: AlbumDto } | { error: string; code: string; status: 400 | 404 | 409 }> {
    const existing = await this.ctx.db.get<AlbumSummaryRow>(
      `SELECT * FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [albumId, photographerId],
    );
    if (!existing) {
      return { error: 'Album not found', code: 'NOT_FOUND', status: 404 };
    }

    if (patch.cover_file_id) {
      const ownedMedia = await this.ctx.db.get<{ id: string }>(
        `SELECT id FROM photo_assets WHERE id = $1 AND event_id = $2 AND photographer_id = $3 AND deleted_at IS NULL`,
        [patch.cover_file_id, albumId, photographerId],
      );
      if (!ownedMedia) {
        return { error: 'Cover media does not belong to this album', code: 'INVALID_COVER_FILE', status: 400 };
      }
    }

    const nextName = patch.name ?? existing.name;
    let folderId = existing.drive_folder_id ?? existing.storage_folder_id ?? null;
    if (patch.name && patch.name !== existing.name && folderId && this.ctx.gdrive) {
      await this.ctx.gdrive.drive.renameFile(photographerId, folderId, patch.name).catch(() => null);
    }

    const nextStatus = patch.status ?? existing.status;
    const nextAccessMode = patch.access_mode ?? existing.access_mode;
    if (
      (nextStatus === 'published' || nextStatus === 'active' || nextAccessMode !== 'private') &&
      folderId &&
      this.ctx.gdrive
    ) {
      // Verify server-side Drive folder access before reporting visibility/publish success.
      await this.ctx.gdrive.drive.verifyExistingFolder(photographerId, folderId);
    }
    if (!folderId && this.ctx.gdrive) {
      const ensured = await this.ensureAlbumDriveFolders(photographerId, albumId, { albumNameOverride: nextName }).catch(() => null);
      folderId = ensured?.folderId ?? null;
    }
    const now = new Date().toISOString();
    const publishedAt =
      (nextStatus === 'published' || nextStatus === 'active') && !existing.published_at
        ? now
        : existing.published_at;
    const nextDownloads =
      patch.downloads_enabled !== undefined
        ? this.ctx.db.dialect === 'postgres'
          ? patch.downloads_enabled
          : patch.downloads_enabled
            ? 1
            : 0
        : existing.downloads_enabled;
    const nextUploadEnabled =
      patch.upload_enabled !== undefined
        ? this.ctx.db.dialect === 'postgres'
          ? patch.upload_enabled
          : patch.upload_enabled
            ? 1
            : 0
        : (existing.upload_enabled ?? (this.ctx.db.dialect === 'postgres' ? false : 0));

    const nextEventEndsAt =
      patch.event_ends_at !== undefined ? patch.event_ends_at : (existing.event_ends_at ?? null);
    let nextEventExpiryAt = nextEventEndsAt
      ? computeEventExpiryAt(nextEventEndsAt)
      : (existing.event_expiry_at ?? null);
    let nextRetentionDays = Number(existing.retention_days ?? 365);

    // Lock plan-based album expiry when first published; never reset already-published albums on plan changes.
    if ((nextStatus === 'published' || nextStatus === 'active') && !existing.published_at && !nextEventExpiryAt) {
      const currentSub = await new PlansService(this.ctx).getCurrentSubscription(photographerId);
      if (currentSub?.plan) {
        const retentionDays = getPlanAlbumRetentionDays(currentSub.plan);
        nextRetentionDays = retentionDays;
        nextEventExpiryAt = new Date(Date.parse(now) + retentionDays * 86_400_000).toISOString();
      }
    }
    // Freeze retention choice once cleanup has started.
    const cleanupLocked = Boolean(existing.cleanup_status && existing.cleanup_status !== 'none');
    const nextRetentionAction =
      !cleanupLocked && patch.drive_retention_action
        ? patch.drive_retention_action
        : (existing.drive_retention_action === 'trash' ? 'trash' : 'keep');

    await this.ctx.db.run(
      `UPDATE events
       SET name = $1, event_type = $2, event_date = $3, location = $4, description = $5,
           cover_file_id = $6, access_mode = $7, downloads_enabled = $8, upload_enabled = $9, expires_at = $10,
           event_ends_at = $11, event_expiry_at = $12, drive_retention_action = $13,
           retention_days = $14, status = $15, published_at = $16, updated_at = $17
       WHERE id = $18 AND photographer_id = $19`,
      [
        nextName,
        patch.event_type ?? existing.event_type,
        patch.event_date ?? existing.event_date,
        patch.location !== undefined ? patch.location : existing.location,
        patch.description !== undefined ? patch.description : existing.description,
        patch.cover_file_id !== undefined ? patch.cover_file_id : existing.cover_file_id,
        nextAccessMode,
        nextDownloads,
        nextUploadEnabled,
        patch.expires_at !== undefined ? patch.expires_at : existing.expires_at,
        nextEventEndsAt,
        nextEventExpiryAt,
        nextRetentionAction,
        patch.retention_days ?? nextRetentionDays,
        nextStatus,
        publishedAt,
        now,
        albumId,
        photographerId,
      ],
    );

    const updated = await this.getAlbumById(photographerId, albumId, galleryBaseUrl);
    if (!updated) return { error: 'Album not found', code: 'NOT_FOUND', status: 404 };
    return { album: updated };
  }

  async updateGuestDesign(
    photographerId: string,
    albumId: string,
    incoming: GuestExperienceDesign,
    galleryBaseUrl?: string,
  ): Promise<{ album: AlbumDto } | { error: string; code: string; status: 400 | 403 | 404 }> {
    const existing = await this.ctx.db.get<{ id: string; guest_design_json: string | null }>(
      `SELECT id, guest_design_json FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [albumId, photographerId],
    );
    if (!existing) {
      return { error: 'Album not found', code: 'NOT_FOUND', status: 404 };
    }
    const plansSvc = new PlansService(this.ctx);
    const currentSub = await plansSvc.getCurrentSubscription(photographerId);
    const tier = getPlanDesignTier(currentSub?.plan ?? null);
    const prevDesign = existing.guest_design_json ? parseGuestDesignJson(existing.guest_design_json) : null;
    const validated = validateGuestDesignForTier(incoming, tier, prevDesign);
    if (!validated.ok) {
      return { error: validated.message, code: 'PLAN_UPGRADE_REQUIRED', status: 403 };
    }

    const now = new Date().toISOString();
    await this.ctx.db.run(
      `UPDATE events SET guest_design_json = $1, updated_at = $2 WHERE id = $3 AND photographer_id = $4`,
      [JSON.stringify(validated.design), now, albumId, photographerId],
    );

    const album = await this.getAlbumById(photographerId, albumId, galleryBaseUrl);
    if (!album) return { error: 'Album not found', code: 'NOT_FOUND', status: 404 };
    return { album };
  }

  async ensureAlbumDriveFolders(
    driveOwnerId: string,
    albumId: string,
    options?: { forceVerify?: boolean; albumNameOverride?: string },
  ): Promise<Partial<AlbumFolderStructure> & { folderId: string }> {
    return withAlbumFolderLock(albumId, async () => {
      const album = await this.ctx.db.get<AlbumSummaryRow>(
        `SELECT id, photographer_id, name, drive_folder_id, storage_folder_id,
                photos_folder_id, videos_folder_id, other_media_folder_id,
                thumbnail_folder_id, preview_folder_id, large_preview_folder_id
         FROM events WHERE id = $1 AND deleted_at IS NULL`,
        [albumId],
      );
      if (!album) throw new EntitlementError('NOT_FOUND', 'Album not found', 404);
      const ownerId = album.photographer_id || driveOwnerId;
      let folderId = album.drive_folder_id ?? album.storage_folder_id ?? null;

      if (options?.forceVerify && folderId && this.ctx.gdrive && this.ctx.storage.providerName === 'gdrive') {
        const token = await this.ctx.gdrive.tokens.getAccessToken(ownerId);
        const exists = await this.ctx.gdrive.drive.folderExists(token, folderId);
        if (!exists) {
          folderId = null;
          await this.ctx.db.run(
            `UPDATE events
             SET storage_folder_id = NULL, drive_folder_id = NULL,
                 photos_folder_id = NULL, videos_folder_id = NULL, other_media_folder_id = NULL,
                 thumbnail_folder_id = NULL, preview_folder_id = NULL, large_preview_folder_id = NULL,
                 updated_at = $1
             WHERE id = $2`,
            [new Date().toISOString(), album.id],
          );
        } else {
          // Album folder still exists; repair any missing subfolders (e.g., Originals was deleted in Drive).
          const [photosFolderId, videosFolderId, otherMediaFolderId, thumbnailFolderId, previewFolderId, largePreviewFolderId] =
            await Promise.all([
              this.ctx.gdrive.drive.findOrCreateFolderWithToken(token, 'Originals', folderId),
              this.ctx.gdrive.drive.findOrCreateFolderWithToken(token, 'Videos', folderId),
              this.ctx.gdrive.drive.findOrCreateFolderWithToken(token, 'Other_Media', folderId),
              this.ctx.gdrive.drive.findOrCreateFolderWithToken(token, 'Thumbnails', folderId),
              this.ctx.gdrive.drive.findOrCreateFolderWithToken(token, 'Previews', folderId),
              this.ctx.gdrive.drive.findOrCreateFolderWithToken(token, 'LargePreviews', folderId),
            ]);
          await this.ctx.db.run(
            `UPDATE events
             SET storage_folder_id = $1, drive_folder_id = $1,
                 photos_folder_id = $2, videos_folder_id = $3, other_media_folder_id = $4,
                 thumbnail_folder_id = $5, preview_folder_id = $6, large_preview_folder_id = $7,
                 updated_at = $8
             WHERE id = $9`,
            [
              folderId,
              photosFolderId,
              videosFolderId,
              otherMediaFolderId,
              thumbnailFolderId,
              previewFolderId,
              largePreviewFolderId,
              new Date().toISOString(),
              album.id,
            ],
          );
          return {
            folderId,
            photosFolderId,
            videosFolderId,
            otherMediaFolderId,
            thumbnailFolderId,
            previewFolderId,
            largePreviewFolderId,
          };
        }
      }

      if (folderId) {
        if (!album.drive_folder_id || !album.storage_folder_id) {
          await this.ctx.db.run(
            `UPDATE events
             SET drive_folder_id = COALESCE(drive_folder_id, $1),
                 storage_folder_id = COALESCE(storage_folder_id, $1),
                 updated_at = $2
             WHERE id = $3`,
            [folderId, new Date().toISOString(), album.id],
          );
        }
        return {
          folderId,
          photosFolderId: album.photos_folder_id ?? folderId,
          videosFolderId: album.videos_folder_id ?? folderId,
          otherMediaFolderId: album.other_media_folder_id ?? folderId,
          thumbnailFolderId: album.thumbnail_folder_id ?? undefined,
          previewFolderId: album.preview_folder_id ?? undefined,
          largePreviewFolderId: album.large_preview_folder_id ?? undefined,
        };
      }

      const created = await this.ensureFoldersForAlbum(
        ownerId,
        album.id,
        options?.albumNameOverride ?? album.name,
      );
      if (!created.folderId) {
        throw new GoogleDriveApiError(
          'DRIVE_NOT_CONNECTED',
          'Connect Google Drive before creating album folders or uploading media.',
          409,
        );
      }

      await this.ctx.db.run(
        `UPDATE events
         SET storage_folder_id = COALESCE(storage_folder_id, $1),
             drive_folder_id = COALESCE(drive_folder_id, $1),
             photos_folder_id = COALESCE(photos_folder_id, $2),
             videos_folder_id = COALESCE(videos_folder_id, $3),
             other_media_folder_id = COALESCE(other_media_folder_id, $4),
             thumbnail_folder_id = COALESCE(thumbnail_folder_id, $5),
             preview_folder_id = COALESCE(preview_folder_id, $6),
             large_preview_folder_id = COALESCE(large_preview_folder_id, $7),
             updated_at = $8
         WHERE id = $9`,
        [
          created.folderId,
          created.photosFolderId ?? created.folderId,
          created.videosFolderId ?? created.folderId,
          created.otherMediaFolderId ?? created.folderId,
          created.thumbnailFolderId ?? null,
          created.previewFolderId ?? null,
          created.largePreviewFolderId ?? null,
          new Date().toISOString(),
          album.id,
        ],
      );

      if (this.ctx.gdrive && this.ctx.storage.providerName === 'gdrive') {
        await this.reconcileUnambiguousRootFiles(ownerId, album.id, {
          folderId: created.folderId,
          photosFolderId: created.photosFolderId ?? created.folderId,
          videosFolderId: created.videosFolderId ?? created.folderId,
          otherMediaFolderId: created.otherMediaFolderId ?? created.folderId,
          thumbnailFolderId: created.thumbnailFolderId,
          previewFolderId: created.previewFolderId,
          largePreviewFolderId: created.largePreviewFolderId,
        }).catch(() => null);
      }

      return { ...created, folderId: created.folderId };
    });
  }

  private async reconcileUnambiguousRootFiles(
    photographerId: string,
    albumId: string,
    folders: Partial<AlbumFolderStructure> & { folderId: string },
  ): Promise<void> {
    if (!this.ctx.gdrive) return;
    const assets = await this.ctx.db.query<{
      id: string;
      storage_object_id: string;
      media_type: string;
      drive_folder_id: string | null;
      thumbnail_file_id: string | null;
      preview_file_id: string | null;
      large_preview_file_id: string | null;
    }>(
      `SELECT id, storage_object_id, media_type, drive_folder_id,
              thumbnail_file_id, preview_file_id, large_preview_file_id
       FROM photo_assets
       WHERE event_id = $1 AND photographer_id = $2 AND storage_provider = 'gdrive' AND deleted_at IS NULL`,
      [albumId, photographerId],
    );
    if (assets.length === 0) return;

    const rootId = await this.ctx.gdrive.drive.getRootFolderId(photographerId);

    const moveIfUnambiguousAndAtRoot = async (fileId: string, targetFolderId: string): Promise<boolean> => {
      const shareCount = await this.ctx.db.get<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt
         FROM photo_assets
         WHERE deleted_at IS NULL
           AND (storage_object_id = $1 OR thumbnail_file_id = $1 OR preview_file_id = $1 OR large_preview_file_id = $1)`,
        [fileId],
      );
      if (Number(shareCount?.cnt ?? 0) !== 1) return false;

      const meta = await this.ctx.gdrive!.drive.getFileMetadata(photographerId, fileId).catch(() => null);
      if (!meta || meta.trashed || !Array.isArray(meta.parents)) return false;
      if (meta.parents.includes(targetFolderId)) return true;
      const inDriveRoot = meta.parents.length === 0 || (Boolean(rootId) && meta.parents.includes(rootId!));
      if (!inDriveRoot) return false;
      await this.ctx.gdrive!.drive.moveFileToFolder(photographerId, fileId, targetFolderId, meta.parents);
      return true;
    };

    for (const asset of assets) {
      const expectedTarget =
        asset.media_type === 'video'
          ? folders.videosFolderId ?? folders.folderId
          : asset.media_type === 'other'
            ? folders.otherMediaFolderId ?? folders.folderId
            : folders.photosFolderId ?? folders.folderId;
      if (!expectedTarget) continue;

      const inTarget = await moveIfUnambiguousAndAtRoot(asset.storage_object_id, expectedTarget).catch(() => false);
      if (inTarget && asset.drive_folder_id !== expectedTarget) {
        await this.ctx.db.run(
          `UPDATE photo_assets SET drive_folder_id = $1, updated_at = $2 WHERE id = $3`,
          [expectedTarget, new Date().toISOString(), asset.id],
        );
      }

      if (asset.thumbnail_file_id && folders.thumbnailFolderId) {
        await moveIfUnambiguousAndAtRoot(asset.thumbnail_file_id, folders.thumbnailFolderId).catch(() => null);
      }
      if (asset.preview_file_id && folders.previewFolderId) {
        await moveIfUnambiguousAndAtRoot(asset.preview_file_id, folders.previewFolderId).catch(() => null);
      }
      if (asset.large_preview_file_id && folders.largePreviewFolderId) {
        await moveIfUnambiguousAndAtRoot(asset.large_preview_file_id, folders.largePreviewFolderId).catch(() => null);
      }
    }
  }

  async reconcilePhotographerFolderlessAlbums(photographerId: string): Promise<void> {
    if (!this.ctx.gdrive) return;
    const rows = await this.ctx.db.query<{ id: string }>(
      `SELECT id FROM events
       WHERE photographer_id = $1 AND deleted_at IS NULL AND (drive_folder_id IS NULL OR storage_folder_id IS NULL)`,
      [photographerId],
    );
    for (const ev of rows) {
      await this.ensureAlbumDriveFolders(photographerId, ev.id).catch(() => null);
    }
  }

  async ensureTargetSubfolder(
    actorPhotographerId: string,
    albumId: string,
    mediaCategory: 'image' | 'video' | 'other',
    options?: { forceVerify?: boolean },
  ): Promise<{ targetFolderId: string; driveOwnerId: string }> {
    const album = await this.ctx.db.get<{ id: string; photographer_id: string }>(
      `SELECT e.id, e.photographer_id
       FROM events e
       WHERE e.id = $1 AND e.deleted_at IS NULL
         AND (e.photographer_id = $2 OR EXISTS (
           SELECT 1 FROM event_members em WHERE em.event_id = e.id AND em.photographer_id = $2
         ))`,
      [albumId, actorPhotographerId],
    );
    if (!album) throw new EntitlementError('NOT_FOUND', 'Album not found', 404);

    const folders = await this.ensureAlbumDriveFolders(album.photographer_id, album.id, options);
    const target =
      mediaCategory === 'image'
        ? folders.photosFolderId ?? folders.folderId
        : mediaCategory === 'video'
          ? folders.videosFolderId ?? folders.folderId
          : folders.otherMediaFolderId ?? folders.folderId;
    if (!target || target.trim().toLowerCase() === 'root') {
      throw new GoogleDriveApiError('ALBUM_DRIVE_FOLDER_MISSING', 'Album Drive folder could not be resolved.', 409);
    }
    return { targetFolderId: target, driveOwnerId: album.photographer_id };
  }

  async listEventMembers(ownerPhotographerId: string, eventId: string) {
    const owns = await this.ctx.db.get<{ id: string }>(
      `SELECT id FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [eventId, ownerPhotographerId],
    );
    if (!owns) return null;
    return this.ctx.db.query<{
      id: string;
      photographer_id: string;
      role: string;
      display_name: string;
      email: string;
      created_at: string;
    }>(
      `SELECT em.id, em.photographer_id, em.role, ph.display_name, pr.email, em.created_at
       FROM event_members em
       JOIN photographers ph ON ph.id = em.photographer_id
       JOIN profiles pr ON pr.id = ph.profile_id
       WHERE em.event_id = $1
       ORDER BY em.created_at ASC`,
      [eventId],
    );
  }

  async addEventMember(ownerPhotographerId: string, actorProfileId: string, eventId: string, memberEmail: string) {
    const owns = await this.ctx.db.get<{ id: string }>(
      `SELECT id FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [eventId, ownerPhotographerId],
    );
    if (!owns) throw new EntitlementError('NOT_FOUND', 'Only event owners can manage co-photographers', 404);

    const target = await this.ctx.db.get<{ id: string; status: string; display_name: string; email: string }>(
      `SELECT ph.id, ph.status, ph.display_name, pr.email
       FROM photographers ph
       JOIN profiles pr ON pr.id = ph.profile_id
       WHERE LOWER(pr.email) = LOWER($1)`,
      [memberEmail.trim()],
    );
    if (!target || target.status !== 'active') {
      throw new EntitlementError('MEMBER_NOT_FOUND', 'Active photographer account not found for that email', 404);
    }
    if (target.id === ownerPhotographerId) {
      throw new EntitlementError('ALREADY_OWNER', 'You are already the owner of this event', 400);
    }

    const now = new Date().toISOString();
    await this.ctx.db.run(
      `INSERT INTO event_members (id, event_id, photographer_id, role, added_by, created_at)
       VALUES ($1, $2, $3, 'co_photographer', $4, $5)
       ON CONFLICT (event_id, photographer_id) DO NOTHING`,
      [crypto.randomUUID(), eventId, target.id, actorProfileId, now],
    );
    return target;
  }

  async removeEventMember(ownerPhotographerId: string, eventId: string, memberPhotographerId: string): Promise<boolean> {
    const owns = await this.ctx.db.get<{ id: string }>(
      `SELECT id FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [eventId, ownerPhotographerId],
    );
    if (!owns) return false;
    const res = await this.ctx.db.run(
      `DELETE FROM event_members WHERE event_id = $1 AND photographer_id = $2`,
      [eventId, memberPhotographerId],
    );
    return res.changes > 0;
  }
}
