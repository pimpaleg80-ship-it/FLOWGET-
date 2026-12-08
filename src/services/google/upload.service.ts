import crypto from 'node:crypto';
import type { AppContext } from '../../context.ts';
import { enqueueJob } from '../../context.ts';
import {
  ALLOWED_MEDIA_MIMES,
  detectMediaMime,
  isMatchingDeclaredMime,
  isRawMime,
  mediaCategoryForMime,
} from '../../security/magic-bytes.ts';
import { AlbumService } from '../albums/album.service.ts';
import { EntitlementError, PlansService } from '../billing/plans.service.ts';
import { indexSinglePhotoFaces } from '../face/face-index.service.ts';
import { ImageJobService } from '../images/image-job.service.ts';
import { GoogleDriveApiError } from './drive-http.ts';
import { decryptCredential, encryptCredential } from '../security/encryption.service.ts';
import { sha256Hex } from '../security/token-hash.service.ts';

export interface InitUploadInput {
  albumId: string;
  photographerId: string;
  clientUploadId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  sha256Hash?: string | null;
  origin?: string;
}

export interface BatchInitFileInput {
  clientUploadId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  sha256Hash?: string | null;
}

export interface CompleteUploadOptions {
  storageObjectId?: string;
  deferProcessing?: boolean;
}

export class UploadService {
  private ctx: AppContext;
  private albums: AlbumService;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
    this.albums = new AlbumService(ctx);
  }

  private normalizeMime(rawMime: string, filename: string): string {
    const lower = rawMime.trim().toLowerCase();
    if (lower === 'image/jpg') return 'image/jpeg';
    if (lower && lower !== 'application/octet-stream') return lower;
    const ext = filename.split('.').pop()?.toLowerCase() ?? '';
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'png') return 'image/png';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'heic') return 'image/heic';
    if (ext === 'heif') return 'image/heif';
    if (ext === 'gif') return 'image/gif';
    if (ext === 'cr2') return 'image/x-canon-cr2';
    if (ext === 'cr3') return 'image/x-canon-cr3';
    if (ext === 'nef') return 'image/x-nikon-nef';
    if (ext === 'nrw') return 'image/x-nikon-nrw';
    if (ext === 'arw') return 'image/x-sony-arw';
    if (ext === 'raf') return 'image/x-fuji-raf';
    if (ext === 'dng') return 'image/x-adobe-dng';
    if (ext === 'mp4' || ext === 'm4v') return 'video/mp4';
    if (ext === 'mov') return 'video/quicktime';
    if (ext === 'webm') return 'video/webm';
    return lower || 'application/octet-stream';
  }

  async initSession(input: InitUploadInput) {
    const mime = this.normalizeMime(input.mimeType, input.filename);
    if (!ALLOWED_MEDIA_MIMES.has(mime)) {
      return {
        ok: false as const,
        status: 415 as const,
        code: 'UNSUPPORTED_MIME',
        message: 'This file format is not supported. Please upload a photo (JPG, PNG, HEIC, RAW) or MP4/MOV video.',
      };
    }

    const category = mediaCategoryForMime(mime);
    const maxAllowed =
      category === 'video' ? this.ctx.config.maxVideoUploadBytes : this.ctx.config.maxUploadBytes;
    if (input.byteSize <= 0 || input.byteSize > maxAllowed) {
      return {
        ok: false as const,
        status: 413 as const,
        code: 'FILE_TOO_LARGE',
        message: `File exceeds ${Math.round(maxAllowed / (1024 * 1024))} MB limit`,
      };
    }

    await new PlansService(this.ctx).assertCanUploadMedia(input.photographerId, input.byteSize);

    const sha256 = input.sha256Hash ? input.sha256Hash.toLowerCase() : null;
    const [event, dupAsset, existingSession] = await Promise.all([
      this.ctx.db.get<{ id: string; photographer_id: string; name: string; status: string }>(
        `SELECT id, photographer_id, name, status FROM events e
         WHERE e.id = $1 AND e.deleted_at IS NULL
           AND (e.photographer_id = $2 OR EXISTS (
             SELECT 1 FROM event_members em WHERE em.event_id = e.id AND em.photographer_id = $2
           ))`,
        [input.albumId, input.photographerId],
      ),
      this.ctx.db.get<{ id: string }>(
        sha256
          ? `SELECT id FROM photo_assets
             WHERE event_id = $1 AND deleted_at IS NULL
               AND (sha256_hash = $2 OR (LOWER(original_filename) = LOWER($3) AND byte_size = $4))
             LIMIT 1`
          : `SELECT id FROM photo_assets
             WHERE event_id = $1 AND deleted_at IS NULL
               AND LOWER(original_filename) = LOWER($2) AND byte_size = $3
             LIMIT 1`,
        sha256 ? [input.albumId, sha256, input.filename, input.byteSize] : [input.albumId, input.filename, input.byteSize],
      ),
      this.ctx.db.get<{
        id: string;
        uploaded_bytes: number;
        expected_bytes: number;
        status: string;
        drive_folder_id: string | null;
        resumable_session_uri_enc: string | null;
        expires_at: string;
      }>(
        `SELECT id, uploaded_bytes, expected_bytes, status, drive_folder_id, resumable_session_uri_enc, expires_at
         FROM upload_sessions WHERE event_id = $1 AND client_upload_id = $2`,
        [input.albumId, input.clientUploadId],
      ),
    ]);

    if (!event) return { ok: false as const, status: 404 as const, code: 'NOT_FOUND', message: 'Album not found' };
    if (event.status === 'deleting') {
      return { ok: false as const, status: 409 as const, code: 'EVENT_DELETING', message: 'Cannot upload to deleting album' };
    }
    if (dupAsset) {
      return {
        ok: false as const,
        status: 409 as const,
        code: 'DUPLICATE_PHOTO',
        message: `${input.filename} already exists in this album`,
        existing_photo_id: dupAsset.id,
      };
    }

    const driveOwnerId = event.photographer_id;
    if (this.ctx.storage.providerName === 'gdrive') {
      const conn = await this.ctx.db.get<{ status: string }>(
        `SELECT status FROM google_drive_connections WHERE photographer_id = $1`,
        [driveOwnerId],
      );
      if (conn && conn.status === 'disconnected') {
        return {
          ok: false as const,
          status: 409 as const,
          code: 'DRIVE_PAUSED_RECONNECT_REQUIRED',
          message: 'Google Drive connection is disconnected. Reconnect Google Drive to resume uploads.',
        };
      }
    }

    let { targetFolderId } = await this.albums.ensureTargetSubfolder(input.photographerId, input.albumId, category);

    if (
      existingSession &&
      existingSession.status !== 'failed' &&
      existingSession.status !== 'expired' &&
      existingSession.drive_folder_id === targetFolderId &&
      Date.parse(existingSession.expires_at) > Date.now()
    ) {
      const directUrl =
        this.ctx.storage.providerName === 'gdrive' && existingSession.resumable_session_uri_enc
          ? decryptCredential(existingSession.resumable_session_uri_enc, this.ctx.config.encryptionKey)
          : undefined;
      return {
        ok: true as const,
        status: 200 as const,
        data: {
          id: existingSession.id,
          uploaded_bytes: existingSession.uploaded_bytes,
          expected_bytes: existingSession.expected_bytes,
          status: existingSession.status,
          drive_folder_id: existingSession.drive_folder_id,
          upload_mode: directUrl ? ('direct' as const) : ('proxy' as const),
          ...(directUrl ? { direct_upload_url: directUrl } : {}),
        },
      };
    }

    const sessionId = crypto.randomUUID();
    let init: { sessionUri: string; tempKey: string };
    try {
      init = await this.ctx.storage.initResumableUpload({
        photographerId: driveOwnerId,
        eventId: input.albumId,
        sessionId,
        folderId: targetFolderId,
        filename: input.filename,
        mimeType: mime,
        totalBytes: input.byteSize,
        origin: input.origin,
      });
    } catch (err) {
      // Recover automatically if the album's stored Drive folder was trashed/deleted remotely.
      if (err instanceof GoogleDriveApiError && err.code === 'DRIVE_FILE_NOT_FOUND') {
        const repaired = await this.albums.ensureTargetSubfolder(input.photographerId, input.albumId, category, {
          forceVerify: true,
        });
        targetFolderId = repaired.targetFolderId;
        init = await this.ctx.storage.initResumableUpload({
          photographerId: repaired.driveOwnerId,
          eventId: input.albumId,
          sessionId,
          folderId: targetFolderId,
          filename: input.filename,
          mimeType: mime,
          totalBytes: input.byteSize,
          origin: input.origin,
        });
      } else {
        throw err;
      }
    }

    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const encUri = encryptCredential(init.sessionUri, this.ctx.config.encryptionKey);

    await this.ctx.db.run(
      `INSERT INTO upload_sessions
         (id, event_id, photographer_id, client_upload_id, original_filename, mime_type, media_type, drive_folder_id,
          expected_bytes, uploaded_bytes, sha256_hash, resumable_session_uri_enc, temp_storage_key, status, expires_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, $10, $11, $12, 'initiated', $13, $14, $15)
       ON CONFLICT (event_id, client_upload_id) DO UPDATE SET
         id = EXCLUDED.id,
         original_filename = EXCLUDED.original_filename,
         mime_type = EXCLUDED.mime_type,
         media_type = EXCLUDED.media_type,
         drive_folder_id = EXCLUDED.drive_folder_id,
         expected_bytes = EXCLUDED.expected_bytes,
         uploaded_bytes = 0,
         sha256_hash = EXCLUDED.sha256_hash,
         resumable_session_uri_enc = EXCLUDED.resumable_session_uri_enc,
         temp_storage_key = EXCLUDED.temp_storage_key,
         status = 'initiated',
         error_code = NULL,
         error_message = NULL,
         expires_at = EXCLUDED.expires_at,
         updated_at = EXCLUDED.updated_at`,
      [
        sessionId,
        input.albumId,
        input.photographerId,
        input.clientUploadId,
        input.filename,
        mime,
        category,
        targetFolderId,
        input.byteSize,
        sha256,
        encUri,
        init.tempKey,
        expiresAt,
        now,
        now,
      ],
    );

    const isDirect = this.ctx.storage.providerName === 'gdrive';
    return {
      ok: true as const,
      status: 201 as const,
      data: {
        id: sessionId,
        uploaded_bytes: 0,
        expected_bytes: input.byteSize,
        status: 'initiated',
        drive_folder_id: targetFolderId,
        upload_mode: isDirect ? ('direct' as const) : ('proxy' as const),
        ...(isDirect ? { direct_upload_url: init.sessionUri } : {}),
      },
    };
  }

  async initSessionBatch(input: {
    albumId: string;
    photographerId: string;
    origin?: string;
    files: BatchInitFileInput[];
  }) {
    if (input.files.length === 0) {
      return { ok: false as const, status: 400 as const, code: 'VALIDATION_ERROR', message: 'No files provided' };
    }

    const event = await this.ctx.db.get<{ id: string; photographer_id: string; name: string; status: string }>(
      `SELECT id, photographer_id, name, status FROM events e
       WHERE e.id = $1 AND e.deleted_at IS NULL
         AND (e.photographer_id = $2 OR EXISTS (
           SELECT 1 FROM event_members em WHERE em.event_id = e.id AND em.photographer_id = $2
         ))`,
      [input.albumId, input.photographerId],
    );
    if (!event) return { ok: false as const, status: 404 as const, code: 'NOT_FOUND', message: 'Album not found' };
    if (event.status === 'deleting') {
      return { ok: false as const, status: 409 as const, code: 'EVENT_DELETING', message: 'Cannot upload to deleting album' };
    }

    const driveOwnerId = event.photographer_id;
    if (this.ctx.storage.providerName === 'gdrive') {
      const conn = await this.ctx.db.get<{ status: string }>(
        `SELECT status FROM google_drive_connections WHERE photographer_id = $1`,
        [driveOwnerId],
      );
      if (conn && conn.status === 'disconnected') {
        return {
          ok: false as const,
          status: 409 as const,
          code: 'DRIVE_PAUSED_RECONNECT_REQUIRED',
          message: 'Google Drive connection is disconnected. Reconnect Google Drive to resume uploads.',
        };
      }
    }

    type ValidItem = BatchInitFileInput & {
      mime: string;
      category: 'image' | 'video' | 'other';
      sha256: string | null;
    };
    const results = new Map<
      string,
      | { client_upload_id: string; ok: false; status: number; code: string; message: string; existing_photo_id?: string }
      | {
          client_upload_id: string;
          ok: true;
          status: number;
          data: {
            id: string;
            uploaded_bytes: number;
            expected_bytes: number;
            status: string;
            drive_folder_id: string | null;
            upload_mode: 'direct' | 'proxy';
            direct_upload_url?: string;
          };
        }
    >();
    const valid: ValidItem[] = [];
    let totalBatchBytes = 0;

    for (const f of input.files) {
      const mime = this.normalizeMime(f.mimeType, f.filename);
      if (!ALLOWED_MEDIA_MIMES.has(mime)) {
        results.set(f.clientUploadId, {
          client_upload_id: f.clientUploadId,
          ok: false,
          status: 415,
          code: 'UNSUPPORTED_MIME',
          message: 'This file format is not supported. Please upload a photo (JPG, PNG, HEIC, RAW) or MP4/MOV video.',
        });
        continue;
      }
      const category = mediaCategoryForMime(mime);
      const maxAllowed =
        category === 'video' ? this.ctx.config.maxVideoUploadBytes : this.ctx.config.maxUploadBytes;
      if (f.byteSize <= 0 || f.byteSize > maxAllowed) {
        results.set(f.clientUploadId, {
          client_upload_id: f.clientUploadId,
          ok: false,
          status: 413,
          code: 'FILE_TOO_LARGE',
          message: `File exceeds ${Math.round(maxAllowed / (1024 * 1024))} MB limit`,
        });
        continue;
      }
      totalBatchBytes += f.byteSize;
      valid.push({ ...f, mime, category, sha256: f.sha256Hash ? f.sha256Hash.toLowerCase() : null });
    }

    if (valid.length > 0) {
      await new PlansService(this.ctx).assertCanUploadMedia(input.photographerId, totalBatchBytes, valid.length);
    } else {
      return {
        ok: true as const,
        status: 200 as const,
        data: { items: input.files.map((f) => results.get(f.clientUploadId)!) },
      };
    }

    // Resolve target folders ONCE per category
    const folderByCategory = new Map<'image' | 'video' | 'other', string>();
    for (const cat of new Set(valid.map((v) => v.category))) {
      const ensured = await this.albums.ensureTargetSubfolder(input.photographerId, input.albumId, cat);
      folderByCategory.set(cat, ensured.targetFolderId);
    }

    // Batch duplicate + existing-session check in 2 queries instead of 2*N queries
    const shas = Array.from(new Set(valid.map((v) => v.sha256).filter((s): s is string => Boolean(s))));
    const names = Array.from(new Set(valid.map((v) => v.filename.toLowerCase())));
    const clientIds = valid.map((v) => v.clientUploadId);

    const existingAssets = await this.ctx.db.query<{
      id: string;
      sha256_hash: string;
      original_filename: string;
      byte_size: number;
    }>(
      `SELECT id, sha256_hash, original_filename, byte_size
       FROM photo_assets
       WHERE event_id = $1 AND deleted_at IS NULL AND status != 'deleted'
         AND (${shas.length > 0 ? `sha256_hash IN (${shas.map((_, i) => `$${i + 2}`).join(',')}) OR ` : ''}LOWER(original_filename) IN (${names.map((_, i) => `$${shas.length + i + 2}`).join(',')}))`,
      [input.albumId, ...shas, ...names],
    );
    const bySha = new Map<string, string>();
    const byNameSize = new Map<string, string>();
    for (const a of existingAssets) {
      if (a.sha256_hash) bySha.set(a.sha256_hash.toLowerCase(), a.id);
      byNameSize.set(`${a.original_filename.toLowerCase()}:${Number(a.byte_size)}`, a.id);
    }

    const existingSessions = await this.ctx.db.query<{
      id: string;
      client_upload_id: string;
      uploaded_bytes: number;
      expected_bytes: number;
      status: string;
      drive_folder_id: string | null;
      resumable_session_uri_enc: string | null;
      expires_at: string;
    }>(
      `SELECT id, client_upload_id, uploaded_bytes, expected_bytes, status, drive_folder_id, resumable_session_uri_enc, expires_at
       FROM upload_sessions
       WHERE event_id = $1 AND client_upload_id IN (${clientIds.map((_, i) => `$${i + 2}`).join(',')})`,
      [input.albumId, ...clientIds],
    );
    const existingSessByClient = new Map(existingSessions.map((s) => [s.client_upload_id, s]));

    const toCreate: Array<ValidItem & { sessionId: string; targetFolderId: string }> = [];
    for (const v of valid) {
      const dupId =
        (v.sha256 ? bySha.get(v.sha256) : undefined) ??
        byNameSize.get(`${v.filename.toLowerCase()}:${v.byteSize}`);
      if (dupId) {
        results.set(v.clientUploadId, {
          client_upload_id: v.clientUploadId,
          ok: false,
          status: 409,
          code: 'DUPLICATE_PHOTO',
          message: `${v.filename} already exists in this album`,
          existing_photo_id: dupId,
        });
        continue;
      }

      const targetFolderId = folderByCategory.get(v.category)!;
      const prev = existingSessByClient.get(v.clientUploadId);
      if (
        prev &&
        prev.status !== 'failed' &&
        prev.status !== 'expired' &&
        prev.status !== 'completed' &&
        prev.drive_folder_id === targetFolderId &&
        Date.parse(prev.expires_at) > Date.now()
      ) {
        const directUrl =
          this.ctx.storage.providerName === 'gdrive' && prev.resumable_session_uri_enc
            ? decryptCredential(prev.resumable_session_uri_enc, this.ctx.config.encryptionKey)
            : undefined;
        results.set(v.clientUploadId, {
          client_upload_id: v.clientUploadId,
          ok: true,
          status: 200,
          data: {
            id: prev.id,
            uploaded_bytes: Number(prev.uploaded_bytes),
            expected_bytes: Number(prev.expected_bytes),
            status: prev.status,
            drive_folder_id: prev.drive_folder_id,
            upload_mode: directUrl ? 'direct' : 'proxy',
            ...(directUrl ? { direct_upload_url: directUrl } : {}),
          },
        });
        continue;
      }

      toCreate.push({ ...v, sessionId: crypto.randomUUID(), targetFolderId });
    }

    if (toCreate.length > 0) {
      const initiated: Array<{
        item: ValidItem & { sessionId: string; targetFolderId: string };
        sessionUri: string;
        tempKey: string;
      }> = [];
      const queue = [...toCreate];
      const initConc = Math.min(4, queue.length);
      let folderRepaired = false;

      await Promise.all(
        Array.from({ length: initConc }, async () => {
          while (queue.length > 0) {
            const item = queue.shift();
            if (!item) break;
            let folderId = folderByCategory.get(item.category) ?? item.targetFolderId;
            try {
              const init = await this.ctx.storage.initResumableUpload({
                photographerId: driveOwnerId,
                eventId: input.albumId,
                sessionId: item.sessionId,
                folderId,
                filename: item.filename,
                mimeType: item.mime,
                totalBytes: item.byteSize,
                origin: input.origin,
              });
              initiated.push({ item: { ...item, targetFolderId: folderId }, sessionUri: init.sessionUri, tempKey: init.tempKey });
            } catch (err) {
              if (err instanceof GoogleDriveApiError && err.code === 'DRIVE_FILE_NOT_FOUND' && !folderRepaired) {
                folderRepaired = true;
                const repaired = await this.albums.ensureTargetSubfolder(input.photographerId, input.albumId, item.category, {
                  forceVerify: true,
                });
                folderByCategory.set(item.category, repaired.targetFolderId);
                folderId = repaired.targetFolderId;
                const init = await this.ctx.storage.initResumableUpload({
                  photographerId: repaired.driveOwnerId,
                  eventId: input.albumId,
                  sessionId: item.sessionId,
                  folderId,
                  filename: item.filename,
                  mimeType: item.mime,
                  totalBytes: item.byteSize,
                  origin: input.origin,
                });
                initiated.push({ item: { ...item, targetFolderId: folderId }, sessionUri: init.sessionUri, tempKey: init.tempKey });
              } else {
                throw err;
              }
            }
          }
        }),
      );

      const now = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const isDirect = this.ctx.storage.providerName === 'gdrive';

      // Batch insert all sessions inside ONE transaction in chunks of 50 rows
      await this.ctx.db.transaction(async (tx) => {
        for (let i = 0; i < initiated.length; i += 50) {
          const slice = initiated.slice(i, i + 50);
          const params: unknown[] = [];
          const valuesSql = slice
            .map(({ item, sessionUri, tempKey }) => {
              const encUri = encryptCredential(sessionUri, this.ctx.config.encryptionKey);
              const baseIdx = params.length;
              params.push(
                item.sessionId,
                input.albumId,
                input.photographerId,
                item.clientUploadId,
                item.filename,
                item.mime,
                item.category,
                item.targetFolderId,
                item.byteSize,
                item.sha256,
                encUri,
                tempKey,
                expiresAt,
                now,
              );
              return `($${baseIdx + 1}, $${baseIdx + 2}, $${baseIdx + 3}, $${baseIdx + 4}, $${baseIdx + 5}, $${baseIdx + 6}, $${baseIdx + 7}, $${baseIdx + 8}, $${baseIdx + 9}, 0, $${baseIdx + 10}, $${baseIdx + 11}, $${baseIdx + 12}, 'initiated', $${baseIdx + 13}, $${baseIdx + 14}, $${baseIdx + 14})`;
            })
            .join(', ');

          await tx.run(
            `INSERT INTO upload_sessions
               (id, event_id, photographer_id, client_upload_id, original_filename, mime_type, media_type, drive_folder_id,
                expected_bytes, uploaded_bytes, sha256_hash, resumable_session_uri_enc, temp_storage_key, status, expires_at, created_at, updated_at)
             VALUES ${valuesSql}
             ON CONFLICT (event_id, client_upload_id) DO UPDATE SET
               id = EXCLUDED.id,
               original_filename = EXCLUDED.original_filename,
               mime_type = EXCLUDED.mime_type,
               media_type = EXCLUDED.media_type,
               drive_folder_id = EXCLUDED.drive_folder_id,
               expected_bytes = EXCLUDED.expected_bytes,
               uploaded_bytes = 0,
               sha256_hash = EXCLUDED.sha256_hash,
               resumable_session_uri_enc = EXCLUDED.resumable_session_uri_enc,
               temp_storage_key = EXCLUDED.temp_storage_key,
               status = 'initiated',
               error_code = NULL,
               error_message = NULL,
               expires_at = EXCLUDED.expires_at,
               updated_at = EXCLUDED.updated_at`,
            params,
          );
        }
      });

      for (const { item, sessionUri } of initiated) {
        results.set(item.clientUploadId, {
          client_upload_id: item.clientUploadId,
          ok: true,
          status: 201,
          data: {
            id: item.sessionId,
            uploaded_bytes: 0,
            expected_bytes: item.byteSize,
            status: 'initiated',
            drive_folder_id: item.targetFolderId,
            upload_mode: isDirect ? 'direct' : 'proxy',
            ...(isDirect ? { direct_upload_url: sessionUri } : {}),
          },
        });
      }
    }

    return {
      ok: true as const,
      status: 200 as const,
      data: {
        items: input.files.map((f) => results.get(f.clientUploadId)!),
      },
    };
  }

  async uploadChunk(input: {
    photographerId: string;
    sessionId: string;
    eventId?: string;
    chunk: Buffer;
    startByte: number;
    endByte: number;
    totalBytes: number;
  }) {
    const sql = input.eventId
      ? `SELECT id, expected_bytes, uploaded_bytes, mime_type, resumable_session_uri_enc, temp_storage_key, status
         FROM upload_sessions WHERE id = $1 AND photographer_id = $2 AND event_id = $3`
      : `SELECT id, expected_bytes, uploaded_bytes, mime_type, resumable_session_uri_enc, temp_storage_key, status
         FROM upload_sessions WHERE id = $1 AND photographer_id = $2`;
    const params = input.eventId
      ? [input.sessionId, input.photographerId, input.eventId]
      : [input.sessionId, input.photographerId];
    const session = await this.ctx.db.get<{
      id: string;
      expected_bytes: number;
      uploaded_bytes: number;
      mime_type: string;
      resumable_session_uri_enc: string;
      temp_storage_key: string;
      status: string;
    }>(sql, params);
    if (!session) return { ok: false as const, status: 404 as const, code: 'NOT_FOUND', message: 'Upload session not found' };
    if (session.status === 'completed') {
      return { ok: false as const, status: 409 as const, code: 'ALREADY_COMPLETED', message: 'Session already completed' };
    }
    if (session.status === 'failed') {
      return { ok: false as const, status: 409 as const, code: 'SESSION_CANCELLED', message: 'Upload session was cancelled' };
    }

    const expectedBytes = Number(session.expected_bytes);
    const uploadedBytes = Number(session.uploaded_bytes);
    if (input.totalBytes !== expectedBytes || input.endByte - input.startByte + 1 !== input.chunk.length) {
      return { ok: false as const, status: 400 as const, code: 'INVALID_RANGE', message: 'Content-Range mismatch' };
    }
    if (input.startByte !== uploadedBytes) {
      return {
        ok: false as const,
        status: 409 as const,
        code: 'RANGE_MISMATCH',
        message: `Expected offset ${uploadedBytes}, got ${input.startByte}`,
        expected_offset: uploadedBytes,
      };
    }

    const sessionUri = decryptCredential(session.resumable_session_uri_enc, this.ctx.config.encryptionKey);
    const res = await this.ctx.storage.uploadChunk({
      photographerId: input.photographerId,
      sessionUri,
      tempKey: session.temp_storage_key,
      chunk: input.chunk,
      startByte: input.startByte,
      endByte: input.endByte,
      totalBytes: input.totalBytes,
      mimeType: session.mime_type,
    });

    const now = new Date().toISOString();
    await this.ctx.db.run(
      `UPDATE upload_sessions
       SET uploaded_bytes = $1,
           temp_storage_key = COALESCE($2, temp_storage_key),
           status = 'uploading',
           updated_at = $3
       WHERE id = $4`,
      [res.uploadedBytes, res.storageObjectId ?? null, now, session.id],
    );

    return {
      ok: true as const,
      status: 200 as const,
      data: {
        id: session.id,
        uploaded_bytes: res.uploadedBytes,
        expected_bytes: session.expected_bytes,
        completed_transfer: res.completed,
      },
    };
  }

  private async streamSha256(photographerId: string, storageObjId: string): Promise<string> {
    const stream = await this.ctx.storage.getObjectStream(photographerId, storageObjId);
    const hash = crypto.createHash('sha256');
    for await (const chunk of stream) {
      hash.update(chunk as Buffer);
    }
    return hash.digest('hex');
  }

  async completeSession(
    photographerId: string,
    sessionId: string,
    eventId?: string,
    options: CompleteUploadOptions = {},
  ) {
    const sql = eventId
      ? `SELECT * FROM upload_sessions WHERE id = $1 AND photographer_id = $2 AND event_id = $3`
      : `SELECT * FROM upload_sessions WHERE id = $1 AND photographer_id = $2`;
    const params = eventId ? [sessionId, photographerId, eventId] : [sessionId, photographerId];
    const session = await this.ctx.db.get<{
      id: string;
      event_id: string;
      photographer_id: string;
      original_filename: string;
      mime_type: string;
      media_type: string;
      drive_folder_id: string | null;
      expected_bytes: number;
      uploaded_bytes: number;
      sha256_hash: string | null;
      temp_storage_key: string;
      status: string;
      photo_asset_id: string | null;
    }>(sql, params);
    if (!session) return { ok: false as const, status: 404 as const, code: 'NOT_FOUND', message: 'Upload session not found' };
    if (session.status === 'completed' && session.photo_asset_id) {
      const existing = await this.ctx.db.get<{ status: string }>(
        `SELECT status FROM photo_assets WHERE id = $1`,
        [session.photo_asset_id],
      );
      return { ok: true as const, status: 200 as const, data: { photo_asset_id: session.photo_asset_id, status: existing?.status ?? 'ready' } };
    }

    const directObjectId =
      this.ctx.storage.providerName === 'gdrive' && options.storageObjectId
        ? options.storageObjectId.trim()
        : undefined;
    if (directObjectId && !/^[a-zA-Z0-9_-]{4,160}$/.test(directObjectId)) {
      return { ok: false as const, status: 400 as const, code: 'INVALID_STORAGE_OBJECT', message: 'Invalid storage object ID' };
    }

    const storageObjId = session.temp_storage_key || directObjectId || '';
    if (!storageObjId || (!directObjectId && Number(session.uploaded_bytes) !== Number(session.expected_bytes))) {
      return { ok: false as const, status: 400 as const, code: 'INCOMPLETE_UPLOAD', message: 'Not all bytes uploaded' };
    }

    const eventOwner = await this.ctx.db.get<{
      photographer_id: string;
      face_enabled: number | boolean | null;
    }>(
      `SELECT e.photographer_id, fs.enabled AS face_enabled
       FROM events e
       LEFT JOIN face_search_settings fs ON fs.event_id = e.id
       WHERE e.id = $1`,
      [session.event_id],
    );
    const driveOwnerId = eventOwner?.photographer_id ?? photographerId;
    const faceEnabled = Boolean(eventOwner?.face_enabled);

    let resolvedDriveFolderId = session.drive_folder_id;
    let width: number | null = null;
    let height: number | null = null;
    let videoDurationMs: number | null = null;
    let driveThumbLink: string | null = null;
    let driveModifiedAt: string | null = null;

    if (this.ctx.gdrive && this.ctx.storage.providerName === 'gdrive') {
      if (!resolvedDriveFolderId || resolvedDriveFolderId.toLowerCase() === 'root') {
        const ensured = await this.albums.ensureTargetSubfolder(
          driveOwnerId,
          session.event_id,
          (session.media_type as 'image' | 'video' | 'other') || 'image',
        );
        resolvedDriveFolderId = ensured.targetFolderId;
      }
      const meta = await this.ctx.gdrive.drive.getFileMetadata(driveOwnerId, storageObjId).catch(() => null);
      if (directObjectId) {
        if (!meta || meta.trashed) {
          return { ok: false as const, status: 400 as const, code: 'INCOMPLETE_UPLOAD', message: 'Uploaded Drive file not found' };
        }
        if (meta.size !== null && Number(meta.size) !== Number(session.expected_bytes)) {
          return { ok: false as const, status: 400 as const, code: 'INCOMPLETE_UPLOAD', message: 'Uploaded file size mismatch' };
        }
        if (!Array.isArray(meta.parents) || !resolvedDriveFolderId || !meta.parents.includes(resolvedDriveFolderId)) {
          return { ok: false as const, status: 403 as const, code: 'INVALID_UPLOAD_DESTINATION', message: 'Uploaded file is outside the authorized album folder' };
        }
      }
      if (meta) {
        width = meta.width;
        height = meta.height;
        videoDurationMs = meta.durationMillis;
        driveThumbLink = meta.thumbnailLink;
        driveModifiedAt = meta.modifiedTime;
        if (
          resolvedDriveFolderId &&
          Array.isArray(meta.parents) &&
          !meta.parents.includes(resolvedDriveFolderId)
        ) {
          await this.ctx.gdrive.drive.moveFileToFolder(
            driveOwnerId,
            storageObjId,
            resolvedDriveFolderId,
            meta.parents,
          );
        }
      }
    }

    const headBuf = this.ctx.storage.getObjectHead
      ? await this.ctx.storage.getObjectHead(driveOwnerId, storageObjId, 64)
      : await this.ctx.storage.getObjectBuffer(driveOwnerId, storageObjId);

    const detectedMime = detectMediaMime(headBuf);
    if (!isMatchingDeclaredMime(session.mime_type, detectedMime) || !detectedMime) {
      await this.ctx.storage.deleteObject(driveOwnerId, storageObjId);
      await this.ctx.db.run(
        `UPDATE upload_sessions SET status = 'failed', error_code = 'INVALID_MAGIC_BYTES', error_message = 'File signature mismatch', updated_at = $1 WHERE id = $2`,
        [new Date().toISOString(), session.id],
      );
      return { ok: false as const, status: 415 as const, code: 'INVALID_MAGIC_BYTES', message: 'Invalid image or video content' };
    }

    let finalHash = session.sha256_hash;
    if (finalHash && this.ctx.storage.providerName !== 'gdrive') {
      const actualHash = await this.streamSha256(driveOwnerId, storageObjId);
      if (actualHash !== finalHash.toLowerCase()) {
        await this.ctx.storage.deleteObject(driveOwnerId, storageObjId);
        await this.ctx.db.run(
          `UPDATE upload_sessions SET status = 'failed', error_code = 'CHECKSUM_MISMATCH', error_message = 'SHA-256 mismatch', updated_at = $1 WHERE id = $2`,
          [new Date().toISOString(), session.id],
        );
        return { ok: false as const, status: 400 as const, code: 'CHECKSUM_MISMATCH', message: 'File integrity check failed' };
      }
      finalHash = actualHash;
    } else if (!finalHash) {
      finalHash = sha256Hex(`${session.original_filename.toLowerCase()}:${session.expected_bytes}:${storageObjId}`);
    } else {
      finalHash = finalHash.toLowerCase();
    }

    const mediaCategory = mediaCategoryForMime(detectedMime);
    const needsSharp =
      mediaCategory === 'image' &&
      !isRawMime(detectedMime) &&
      Number(session.expected_bytes) <= 50 * 1024 * 1024 &&
      !(this.ctx.config.nodeEnv === 'test' && Number(session.expected_bytes) < 128);

    const photoId = crypto.randomUUID();
    const now = new Date().toISOString();
    const initialStatus = needsSharp ? 'processing' : 'ready';
    const jobId = mediaCategory === 'image' ? crypto.randomUUID() : null;

    await this.ctx.db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO photo_assets
           (id, event_id, photographer_id, storage_provider, storage_object_id, drive_folder_id,
            original_filename, mime_type, media_type, byte_size, sha256_hash, width, height,
            video_duration_ms, drive_thumbnail_link, drive_thumbnail_cached_at, drive_modified_at,
            status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
        [
          photoId,
          session.event_id,
          driveOwnerId,
          this.ctx.storage.providerName,
          storageObjId,
          resolvedDriveFolderId ?? null,
          session.original_filename,
          detectedMime,
          mediaCategory,
          Number(session.expected_bytes),
          finalHash,
          width,
          height,
          videoDurationMs,
          driveThumbLink,
          driveThumbLink ? now : null,
          driveModifiedAt,
          initialStatus,
          now,
          now,
        ],
      );
      await tx.run(
        `UPDATE upload_sessions
         SET photo_asset_id = $1,
             temp_storage_key = COALESCE(NULLIF(temp_storage_key, ''), $2),
             uploaded_bytes = $3,
             status = 'completed',
             updated_at = $4
         WHERE id = $5`,
        [photoId, storageObjId, Number(session.expected_bytes), now, session.id],
      );
      if (jobId) {
        await tx.run(
          `INSERT INTO processing_jobs
             (id, event_id, photo_asset_id, photographer_id, job_type, status, attempts, max_attempts, run_after, payload_json, created_at, updated_at)
           VALUES ($1, $2, $3, $4, 'generate_preview', 'queued', 0, 5, $5, '{}', $5, $5)`,
          [jobId, session.event_id, photoId, driveOwnerId, now],
        );
      }
    });

    if (mediaCategory === 'image') {
      if (options.deferProcessing) {
        return {
          ok: true as const,
          status: 202 as const,
          data: { photo_asset_id: photoId, status: initialStatus, media_type: mediaCategory, job_id: jobId },
        };
      }

      // Synchronous single-upload path (preserves existing callers & immediate derivative availability)
      const imgJobs = new ImageJobService(this.ctx);
      const claimed = await imgJobs.claimNextJob(photoId).catch(() => null);
      let resolvedStatus = initialStatus;
      if (claimed) {
        const procRes = await imgJobs.processJob(claimed).catch(() => null);
        if (procRes?.ok || procRes?.skipped) {
          resolvedStatus = 'ready';
        }
      }

      if (faceEnabled) {
        try {
          await indexSinglePhotoFaces(this.ctx, {
            eventId: session.event_id,
            photoAssetId: photoId,
            photographerId: driveOwnerId,
          });
        } catch {
          await enqueueJob(this.ctx.db, {
            eventId: session.event_id,
            photoAssetId: photoId,
            photographerId: driveOwnerId,
            jobType: 'face_index',
          });
        }
      }

      return {
        ok: true as const,
        status: 201 as const,
        data: { photo_asset_id: photoId, status: resolvedStatus, media_type: mediaCategory, job_id: jobId },
      };
    }

    return {
      ok: true as const,
      status: 201 as const,
      data: { photo_asset_id: photoId, status: initialStatus, media_type: mediaCategory, job_id: jobId },
    };
  }

  async processAlbumPendingJobs(photographerId: string, albumId: string, limit = 6, concurrency = 2) {
    const album = await this.ctx.db.get<{
      id: string;
      photographer_id: string;
      face_enabled: number | boolean | null;
    }>(
      `SELECT e.id, e.photographer_id, fs.enabled AS face_enabled
       FROM events e
       LEFT JOIN face_search_settings fs ON fs.event_id = e.id
       WHERE e.id = $1 AND e.deleted_at IS NULL
         AND (e.photographer_id = $2 OR EXISTS (
           SELECT 1 FROM event_members em WHERE em.event_id = e.id AND em.photographer_id = $2
         ))`,
      [albumId, photographerId],
    );
    if (!album) {
      return { ok: false as const, status: 404 as const, code: 'NOT_FOUND', message: 'Album not found' };
    }

    const batchRes = await new ImageJobService(this.ctx).processPendingBatch(
      Math.min(12, Math.max(1, limit)),
      Math.min(3, Math.max(1, concurrency)),
      albumId,
    );

    if (Boolean(album.face_enabled) && batchRes.ready_ids.length > 0) {
      await Promise.allSettled(
        batchRes.ready_ids.map(async (photoAssetId) => {
          try {
            await indexSinglePhotoFaces(this.ctx, {
              eventId: albumId,
              photoAssetId,
              photographerId: album.photographer_id,
            });
          } catch {
            await enqueueJob(this.ctx.db, {
              eventId: albumId,
              photoAssetId,
              photographerId: album.photographer_id,
              jobType: 'face_index',
            });
          }
        }),
      );
    }

    return { ok: true as const, status: 200 as const, data: batchRes };
  }

  async cancelSession(photographerId: string, sessionId: string): Promise<boolean> {
    const res = await this.ctx.db.run(
      `UPDATE upload_sessions
       SET status = 'failed', error_code = 'CANCELLED', error_message = 'Upload cancelled by user', updated_at = $1
       WHERE id = $2 AND photographer_id = $3 AND status IN ('initiated', 'uploading')`,
      [new Date().toISOString(), sessionId, photographerId],
    );
    return res.changes > 0;
  }

  async retryFailedAsset(photographerId: string, albumId: string, photoId: string) {
    const asset = await this.ctx.db.get<{ id: string; status: string; retry_count: number; media_type: string }>(
      `SELECT id, status, retry_count, media_type FROM photo_assets
       WHERE id = $1 AND event_id = $2 AND photographer_id = $3 AND deleted_at IS NULL`,
      [photoId, albumId, photographerId],
    );
    if (!asset) {
      return { ok: false as const, status: 404 as const, code: 'NOT_FOUND', message: 'Media asset not found' };
    }
    if (asset.status !== 'failed' && asset.status !== 'retry_pending' && asset.status !== 'processing') {
      return { ok: false as const, status: 409 as const, code: 'NOT_RETRYABLE', message: `Asset is currently ${asset.status}` };
    }
    const now = new Date().toISOString();
    await this.ctx.db.run(
      `UPDATE photo_assets SET status = 'retry_pending', retry_count = retry_count + 1, last_error = NULL, updated_at = $1
       WHERE id = $2`,
      [now, asset.id],
    );
    const jobId = await enqueueJob(this.ctx.db, {
      eventId: albumId,
      photoAssetId: asset.id,
      photographerId,
      jobType: 'generate_preview',
    });
    return { ok: true as const, status: 202 as const, data: { photo_asset_id: asset.id, status: 'RETRY_PENDING', job_id: jobId } };
  }
}
