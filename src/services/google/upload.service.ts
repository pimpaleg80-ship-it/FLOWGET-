import crypto from 'node:crypto';
import type { AppContext } from '../../context.ts';
import { enqueueJob } from '../../context.ts';
import {
  ALLOWED_MEDIA_MIMES,
  detectMediaMime,
  isMatchingDeclaredMime,
  mediaCategoryForMime,
} from '../../security/magic-bytes.ts';
import { AlbumService } from '../albums/album.service.ts';
import { EntitlementError, PlansService } from '../billing/plans.service.ts';
import { indexSinglePhotoFaces } from '../face/face-index.service.ts';
import { ImageJobService } from '../images/image-job.service.ts';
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
        message: `Unsupported media type ${mime}`,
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

    if (this.ctx.storage.providerName === 'gdrive') {
      const conn = await this.ctx.db.get<{ status: string }>(
        `SELECT status FROM google_drive_connections WHERE photographer_id = $1`,
        [input.photographerId],
      );
      if (conn && conn.status !== 'connected') {
        return {
          ok: false as const,
          status: 409 as const,
          code: 'DRIVE_PAUSED_RECONNECT_REQUIRED',
          message: 'Google Drive connection is paused or expired. Pending work is preserved; reconnect Google Drive to resume uploads.',
        };
      }
    }

    const sha256 = input.sha256Hash ? input.sha256Hash.toLowerCase() : null;
    const [event, dupAsset, existingSession] = await Promise.all([
      this.ctx.db.get<{ id: string; name: string; status: string }>(
        `SELECT id, name, status FROM events e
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
      this.ctx.db.get<{ id: string; uploaded_bytes: number; expected_bytes: number; status: string }>(
        `SELECT id, uploaded_bytes, expected_bytes, status FROM upload_sessions WHERE event_id = $1 AND client_upload_id = $2`,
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
    if (existingSession && existingSession.status !== 'failed' && existingSession.status !== 'expired') {
      return { ok: true as const, status: 200 as const, data: existingSession };
    }

    const targetFolderId = await this.albums.ensureTargetSubfolder(input.photographerId, input.albumId, category);
    const sessionId = crypto.randomUUID();
    const init = await this.ctx.storage.initResumableUpload({
      photographerId: input.photographerId,
      eventId: input.albumId,
      sessionId,
      folderId: targetFolderId,
      filename: input.filename,
      mimeType: mime,
      totalBytes: input.byteSize,
    });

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

    return {
      ok: true as const,
      status: 201 as const,
      data: { id: sessionId, uploaded_bytes: 0, expected_bytes: input.byteSize, status: 'initiated' },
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

  async completeSession(photographerId: string, sessionId: string, eventId?: string) {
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
    if (Number(session.uploaded_bytes) !== Number(session.expected_bytes) || !session.temp_storage_key) {
      return { ok: false as const, status: 400 as const, code: 'INCOMPLETE_UPLOAD', message: 'Not all bytes uploaded' };
    }

    const storageObjId = session.temp_storage_key;
    const headBuf = this.ctx.storage.getObjectHead
      ? await this.ctx.storage.getObjectHead(photographerId, storageObjId, 64)
      : await this.ctx.storage.getObjectBuffer(photographerId, storageObjId);

    const detectedMime = detectMediaMime(headBuf);
    if (!isMatchingDeclaredMime(session.mime_type, detectedMime) || !detectedMime) {
      await this.ctx.storage.deleteObject(photographerId, storageObjId);
      await this.ctx.db.run(
        `UPDATE upload_sessions SET status = 'failed', error_code = 'INVALID_MAGIC_BYTES', error_message = 'File signature mismatch', updated_at = $1 WHERE id = $2`,
        [new Date().toISOString(), session.id],
      );
      return { ok: false as const, status: 415 as const, code: 'INVALID_MAGIC_BYTES', message: 'Invalid image or video content' };
    }

    let finalHash = session.sha256_hash;
    if (finalHash) {
      const actualHash = await this.streamSha256(photographerId, storageObjId);
      if (actualHash !== finalHash.toLowerCase()) {
        await this.ctx.storage.deleteObject(photographerId, storageObjId);
        await this.ctx.db.run(
          `UPDATE upload_sessions SET status = 'failed', error_code = 'CHECKSUM_MISMATCH', error_message = 'SHA-256 mismatch', updated_at = $1 WHERE id = $2`,
          [new Date().toISOString(), session.id],
        );
        return { ok: false as const, status: 400 as const, code: 'CHECKSUM_MISMATCH', message: 'File integrity check failed' };
      }
      finalHash = actualHash;
    } else {
      finalHash = sha256Hex(`${session.original_filename.toLowerCase()}:${session.expected_bytes}:${storageObjId}`);
    }

    const mediaCategory = mediaCategoryForMime(detectedMime);
    let width: number | null = null;
    let height: number | null = null;
    let videoDurationMs: number | null = null;
    let driveThumbLink: string | null = null;
    let driveModifiedAt: string | null = null;

    if (this.ctx.gdrive && this.ctx.storage.providerName === 'gdrive') {
      const meta = await this.ctx.gdrive.drive.getFileMetadata(photographerId, storageObjId).catch(() => null);
      if (meta) {
        width = meta.width;
        height = meta.height;
        videoDurationMs = meta.durationMillis;
        driveThumbLink = meta.thumbnailLink;
        driveModifiedAt = meta.modifiedTime;
      }
    }

    // In local non-test mode or Drive mode, images/videos can be ready immediately unless local job extracts metadata.
    const immediateReady =
      this.ctx.storage.providerName === 'gdrive' ||
      mediaCategory !== 'image' ||
      process.env.VERCEL === '1';

    const photoId = crypto.randomUUID();
    const now = new Date().toISOString();
    const initialStatus = immediateReady ? 'ready' : 'processing';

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
          photographerId,
          this.ctx.storage.providerName,
          storageObjId,
          session.drive_folder_id ?? null,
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
        `UPDATE upload_sessions SET photo_asset_id = $1, status = 'completed', updated_at = $2 WHERE id = $3`,
        [photoId, now, session.id],
      );
    });

    let jobId: string | null = null;
    if (mediaCategory === 'image') {
      jobId = await enqueueJob(this.ctx.db, {
        eventId: session.event_id,
        photoAssetId: photoId,
        photographerId,
        jobType: 'generate_preview',
      });
      // Run bounded single-image Sharp processing inline so derivatives are ready immediately.
      const imgJobs = new ImageJobService(this.ctx);
      const claimed = await imgJobs.claimNextJob(photoId).catch(() => null);
      if (claimed) {
        await imgJobs.processJob(claimed).catch(() => null);
      }

      const fsSetting = await this.ctx.db.get<{ enabled: number | boolean }>(
        `SELECT enabled FROM face_search_settings WHERE event_id = $1`,
        [session.event_id],
      );
      if (fsSetting && Boolean(fsSetting.enabled)) {
        try {
          await indexSinglePhotoFaces(this.ctx, {
            eventId: session.event_id,
            photoAssetId: photoId,
            photographerId,
          });
        } catch {
          await enqueueJob(this.ctx.db, {
            eventId: session.event_id,
            photoAssetId: photoId,
            photographerId,
            jobType: 'face_index',
          });
        }
      }
    }

    return {
      ok: true as const,
      status: 201 as const,
      data: { photo_asset_id: photoId, status: initialStatus, media_type: mediaCategory, job_id: jobId },
    };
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
