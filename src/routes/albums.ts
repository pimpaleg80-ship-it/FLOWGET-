import crypto from 'node:crypto';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { enqueueJob, getClientIp, writeAuditLog, type AppContext } from '../context.ts';
import { authenticateActivePhotographer } from '../middleware/auth.ts';
import { authenticateBridgeForAlbum } from '../services/c2c/c2c.service.ts';
import { AlbumService } from '../services/albums/album.service.ts';
import { EventCleanupService } from '../services/albums/event-cleanup.service.ts';
import { guestDesignSchema } from '../services/albums/guest-design.ts';
import { EntitlementError, PlansService } from '../services/billing/plans.service.ts';
import { GoogleDriveApiError } from '../services/google/drive-http.ts';
import { MediaService } from '../services/google/media.service.ts';
import { UploadService } from '../services/google/upload.service.ts';
import { QrService } from '../services/qr/qr.service.ts';
import { sha256Hex } from '../services/security/token-hash.service.ts';
import { resolveGalleryBaseUrl } from './qr.ts';
import { sanitizeUserErrorMessage, validationErrorResponse } from './http-errors.ts';

const createAlbumSchema = z.object({
  name: z.string().min(1).max(160).optional(),
  title: z.string().min(1).max(160).optional(),
  event_type: z.string().min(1).max(60).default('wedding'),
  event_date: z.string().min(4).max(32).default(() => new Date().toISOString().slice(0, 10)),
  location: z.string().max(200).optional(),
  description: z.string().max(2000).optional(),
  access_mode: z.enum(['public', 'pin', 'otp', 'private']).default('public'),
  downloads_enabled: z.boolean().default(true),
  upload_enabled: z.boolean().default(false),
  expires_at: z.string().datetime().optional(),
  event_ends_at: z.string().datetime().nullable().optional(),
  drive_retention_action: z.enum(['keep', 'trash']).default('keep'),
  retention_days: z.number().int().min(1).max(3650).optional(),
  existing_drive_folder_id: z.string().min(4).max(200).optional(),
  guest_design: guestDesignSchema.optional(),
});

const updateAlbumSchema = z.object({
  name: z.string().min(1).max(160).optional(),
  title: z.string().min(1).max(160).optional(),
  event_type: z.string().min(1).max(60).optional(),
  event_date: z.string().min(4).max(32).optional(),
  location: z.string().max(200).nullable().optional(),
  description: z.string().max(2000).nullable().optional(),
  cover_file_id: z.string().uuid().nullable().optional(),
  access_mode: z.enum(['public', 'pin', 'otp', 'private']).optional(),
  downloads_enabled: z.boolean().optional(),
  upload_enabled: z.boolean().optional(),
  expires_at: z.string().datetime().nullable().optional(),
  event_ends_at: z.string().datetime().nullable().optional(),
  drive_retention_action: z.enum(['keep', 'trash']).optional(),
  retention_days: z.number().int().min(1).max(3650).optional(),
  status: z.enum(['draft', 'active', 'published', 'archived', 'expired']).optional(),
});

const uploadInitSchema = z.object({
  client_upload_id: z.string().min(1).max(160),
  filename: z.string().min(1).max(255),
  mime_type: z.string().min(1).max(120),
  byte_size: z.number().int().positive(),
  sha256_hash: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
});

const batchUploadInitSchema = z.object({
  files: z.array(uploadInitSchema).min(1).max(200),
});

const completeUploadSchema = z.object({
  storage_object_id: z.string().min(4).max(160).optional(),
  defer_processing: z.boolean().optional(),
});

const processBatchSchema = z.object({
  limit: z.number().int().min(1).max(12).default(6),
  concurrency: z.number().int().min(1).max(3).default(2),
});

const batchIdsSchema = z.object({
  file_ids: z.array(z.string().uuid()).min(1).max(200),
  mode: z.enum(['remove_from_album', 'delete_permanently']).optional(),
});

const qrSchema = z.object({
  pin: z.string().min(4).max(12).optional(),
  require_otp: z.boolean().optional(),
  expires_at: z.string().datetime().optional(),
});

function parseContentRange(header: string | undefined): { start: number; end: number; total: number } | null {
  if (!header) return null;
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  if (start > end || end >= total) return null;
  return { start, end, total };
}

function handleDriveError(c: Context, err: unknown) {
  if (err instanceof EntitlementError) {
    return c.json({ ok: false, error: { code: err.code, message: err.message } }, err.httpStatus as 400 | 401 | 403 | 404 | 409 | 413 | 415 | 503);
  }
  if (err instanceof GoogleDriveApiError) {
    return c.json({ ok: false, error: { code: err.code, message: err.message } }, err.httpStatus as 400 | 401 | 403 | 404 | 409 | 429 | 502 | 503 | 507);
  }
  throw err;
}

async function authenticateAlbumUploader(
  c: Context,
  appCtx: AppContext,
  albumId: string,
): Promise<{ photographerId: string } | Response> {
  if (c.req.header('x-c2c-bridge-token')) {
    return authenticateBridgeForAlbum(c, appCtx, albumId);
  }
  return authenticateActivePhotographer(c, appCtx);
}

export function createAlbumRoutes(appCtx: AppContext): Hono {
  const app = new Hono();
  const albums = new AlbumService(appCtx);
  const uploads = new UploadService(appCtx);
  const media = new MediaService(appCtx);
  const qr = new QrService(appCtx.db, appCtx.config);

  const handleCreate = async (c: Context) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const raw = await c.req.json().catch(() => null);
    const parsed = createAlbumSchema.safeParse(raw);
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }
    const resolvedName = (parsed.data.name ?? parsed.data.title ?? '').trim();
    if (!resolvedName) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Album title is required' } }, 400);
    }

    try {
      const album = await albums.createAlbum(
        actor.photographerId,
        { ...parsed.data, name: resolvedName },
        resolveGalleryBaseUrl(c, appCtx),
      );
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'photographer',
        action: 'photographer.album.create',
        resourceType: 'event',
        resourceId: album.id,
        ip: getClientIp(c),
      });
      return c.json({ ok: true, data: { album, event: album } }, 201);
    } catch (err) {
      return handleDriveError(c, err);
    }
  };

  app.post('/', handleCreate);
  app.post('/create', handleCreate);

  const handleList = async (c: Context) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const items = await albums.listAlbums(actor.photographerId, resolveGalleryBaseUrl(c, appCtx));
    return c.json({ ok: true, data: { items } });
  };

  app.get('/', handleList);
  app.get('/list', handleList);

  app.get('/cleanup-status', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const jobs = await new EventCleanupService(appCtx).listRecentCleanupJobs(actor.photographerId);
    return c.json({ ok: true, data: { items: jobs } });
  });

  app.get('/:albumId', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const album = await albums.getAlbumById(
      actor.photographerId,
      c.req.param('albumId'),
      resolveGalleryBaseUrl(c, appCtx),
    );
    if (!album) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Album not found' } }, 404);
    return c.json({ ok: true, data: { album, event: album } });
  });

  const handleUpdate = async (c: Context, targetId?: string) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const albumId = targetId ?? (typeof raw?.album_id === 'string' ? raw.album_id : '');
    if (!albumId) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'album_id is required' } }, 400);
    }

    const parsed = updateAlbumSchema.safeParse(raw);
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }

    try {
      const res = await albums.updateAlbum(
        actor.photographerId,
        albumId,
        {
          ...parsed.data,
          name: parsed.data.name ?? parsed.data.title,
        },
        resolveGalleryBaseUrl(c, appCtx),
      );
      if ('error' in res) {
        return c.json({ ok: false, error: { code: res.code, message: res.error } }, res.status);
      }
      return c.json({ ok: true, data: { album: res.album, event: res.album } });
    } catch (err) {
      return handleDriveError(c, err);
    }
  };

  app.patch('/update', (c) => handleUpdate(c));
  app.patch('/:albumId', (c) => handleUpdate(c, c.req.param('albumId')));
  app.patch('/:albumId/guest-design', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = guestDesignSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Please check your design settings and try again.' } }, 400);
    }
    const res = await albums.updateGuestDesign(
      actor.photographerId,
      c.req.param('albumId'),
      parsed.data,
      resolveGalleryBaseUrl(c, appCtx),
    );
    if ('error' in res) {
      return c.json({ ok: false, error: { code: res.code, message: res.error } }, res.status);
    }
    return c.json({ ok: true, data: { album: res.album, event: res.album } });
  });
  app.patch('/:albumId/visibility', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const raw = (await c.req.json().catch(() => ({}))) as {
      visibility?: 'public' | 'private';
      access_mode?: 'public' | 'pin' | 'otp' | 'private';
      upload_enabled?: boolean;
    };
    const accessMode = raw.access_mode ?? raw.visibility;
    try {
      const res = await albums.updateAlbum(
        actor.photographerId,
        c.req.param('albumId'),
        {
          ...(accessMode ? { access_mode: accessMode } : {}),
          ...(raw.upload_enabled !== undefined ? { upload_enabled: Boolean(raw.upload_enabled) } : {}),
        },
        resolveGalleryBaseUrl(c, appCtx),
      );
      if ('error' in res) return c.json({ ok: false, error: { code: res.code, message: res.error } }, res.status);
      return c.json({ ok: true, data: { album: res.album } });
    } catch (err) {
      return handleDriveError(c, err);
    }
  });

  const handleStatusTransition = async (c: Context, status: 'published' | 'archived' | 'active') => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const res = await albums.updateAlbum(
      actor.photographerId,
      c.req.param('albumId') ?? '',
      { status },
      resolveGalleryBaseUrl(c, appCtx),
    );
    if ('error' in res) return c.json({ ok: false, error: { code: res.code, message: res.error } }, res.status);
    return c.json({ ok: true, data: { album: res.album } });
  };

  app.post('/:albumId/publish', (c) => handleStatusTransition(c, 'published'));
  app.post('/:albumId/archive', (c) => handleStatusTransition(c, 'archived'));
  app.post('/:albumId/restore', (c) => handleStatusTransition(c, 'active'));

  const handleDelete = async (c: Context, targetId?: string) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    try {
      await new PlansService(appCtx).assertCanDeleteEvent(actor.photographerId);
    } catch (err) {
      return handleDriveError(c, err);
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      album_id?: string;
      confirm?: boolean;
      delete_drive_files?: boolean;
    };
    const albumId = targetId ?? body.album_id ?? '';
    const confirmed = body.confirm === true || c.req.query('confirm') === 'true';
    if (!albumId || !confirmed) {
      return c.json(
        {
          ok: false,
          error: {
            code: 'CONFIRMATION_REQUIRED',
            message: 'Explicit confirmation (confirm=true) is required before deleting an album.',
          },
        },
        400,
      );
    }

    const existing = await appCtx.db.get<{ id: string; drive_folder_id: string | null }>(
      `SELECT id, drive_folder_id FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [albumId, actor.photographerId],
    );
    if (!existing) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Album not found' } }, 404);

    const now = new Date().toISOString();
    const deleteDriveFiles =
      body.delete_drive_files === true || c.req.query('delete_drive_files') === 'true';

    await appCtx.db.transaction(async (tx) => {
      await tx.run(
        `UPDATE event_access_tokens SET revoked_at = COALESCE(revoked_at, $1), encrypted_token = NULL WHERE event_id = $2`,
        [now, albumId],
      );
      if (!deleteDriveFiles) {
        await tx.run(
          `UPDATE events SET status = 'archived', deleted_at = $1, updated_at = $1 WHERE id = $2`,
          [now, albumId],
        );
      } else {
        await tx.run(`UPDATE events SET status = 'deleting', updated_at = $1 WHERE id = $2`, [now, albumId]);
      }
    });

    if (deleteDriveFiles) {
      try {
        await media.deleteAlbumMediaPermanently(
          actor.photographerId,
          albumId,
          existing.drive_folder_id,
        );
        await appCtx.db.run(`UPDATE events SET deleted_at = $1, updated_at = $1 WHERE id = $2`, [now, albumId]);
      } catch (err) {
        console.error('[albums] album permanent deletion failed:', err);
        if (err instanceof GoogleDriveApiError) {
          return handleDriveError(c, err);
        }
        const msg = sanitizeUserErrorMessage(err, 'Unable to delete album files cleanly. Please try again.');
        return c.json({ ok: false, error: { code: 'DELETE_FAILED', message: msg } }, 502);
      }
    } else {
      await enqueueJob(appCtx.db, {
        eventId: albumId,
        photographerId: actor.photographerId,
        jobType: 'purge_face_index',
      }).catch(() => null);
    }

    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'photographer',
      action: 'photographer.album.delete',
      resourceType: 'event',
      resourceId: albumId,
      metadata: { delete_drive_files: deleteDriveFiles },
      ip: getClientIp(c),
    });

    return c.json({ ok: true, data: { album_id: albumId, deleted_drive_files: deleteDriveFiles } });
  };

  app.delete('/delete', (c) => handleDelete(c));
  app.delete('/:albumId', (c) => handleDelete(c, c.req.param('albumId')));
  app.post('/:albumId/delete', (c) => handleDelete(c, c.req.param('albumId')));

  // ---------------------------------------------------------------------------
  // Album Media Gallery, Thumbnails, Range Streaming, Original Download
  // ---------------------------------------------------------------------------
  const handleListMedia = async (c: Context) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const albumId = c.req.param('albumId') ?? '';
    const album = await appCtx.db.get<{ id: string }>(
      `SELECT id FROM events e
       WHERE e.id = $1 AND e.deleted_at IS NULL
         AND (e.photographer_id = $2 OR EXISTS (
           SELECT 1 FROM event_members em WHERE em.event_id = e.id AND em.photographer_id = $2
         ))`,
      [albumId, actor.photographerId],
    );
    if (!album) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Album not found' } }, 404);

    const typeParam = c.req.query('type');
    const sortParam = c.req.query('sort');
    const result = await media.listAlbumMedia(
      albumId,
      {
        page: Number(c.req.query('page') || 1),
        limit: Number(c.req.query('limit') || 40),
        q: c.req.query('q') ?? undefined,
        type: typeParam === 'image' || typeParam === 'video' ? typeParam : 'all',
        sort: sortParam === 'oldest' || sortParam === 'filename' ? sortParam : 'newest',
      },
      { mode: 'photographer' },
      false,
    );
    return c.json({ ok: true, data: result });
  };

  app.get('/:albumId/media', handleListMedia);
  app.get('/:albumId/photos', handleListMedia);

  app.get('/:albumId/media/:fileId/thumbnail', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const asset = await media.getOwnedAsset(c.req.param('albumId'), c.req.param('fileId'), actor.photographerId);
    if (!asset) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Media not found' } }, 404);
    try {
      const size = c.req.query('size') === 'medium' ? 'medium' : 'thumb';
      return await media.serveThumbnail(asset, size);
    } catch (err) {
      return handleDriveError(c, err);
    }
  });

  app.get('/:albumId/media/:fileId/content', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const asset = await media.getOwnedAsset(c.req.param('albumId'), c.req.param('fileId'), actor.photographerId);
    if (!asset) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Media not found' } }, 404);
    try {
      return await media.serveContent(asset, c.req.header('range'));
    } catch (err) {
      return handleDriveError(c, err);
    }
  });

  app.get('/:albumId/media/:fileId/download', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const asset = await media.getOwnedAsset(c.req.param('albumId'), c.req.param('fileId'), actor.photographerId);
    if (!asset) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Media not found' } }, 404);
    try {
      return await media.serveDownload(asset);
    } catch (err) {
      return handleDriveError(c, err);
    }
  });

  app.delete('/:albumId/media/:fileId', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const rawBody = await c.req.json().catch(() => null) as { mode?: unknown } | null;
    const rawMode = c.req.query('mode') ?? rawBody?.mode;
    const mode = rawMode === 'delete_permanently' ? 'delete_permanently' : 'remove_from_album';

    try {
      const res = await media.deleteMediaItems(
        actor.photographerId,
        c.req.param('albumId'),
        [c.req.param('fileId')],
        mode,
      );
      if (res.deletedCount === 0) {
        return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Media not found' } }, 404);
      }
      return c.json({ ok: true, data: { deleted_count: res.deletedCount, mode: res.mode } });
    } catch (err) {
      console.error('[albums] photo deletion failed:', err);
      if (err instanceof GoogleDriveApiError && err.httpStatus === 429) {
        return c.json(
          { ok: false, error: { code: err.code, message: err.message } },
          429,
        );
      }
      const msg = sanitizeUserErrorMessage(err, 'Unable to delete photo. Please try again.');
      return c.json({ ok: false, error: { code: 'DELETE_FAILED', message: msg } }, 502);
    }
  });

  app.post('/:albumId/media/batch-delete', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = batchIdsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }
    const mode = parsed.data.mode ?? 'remove_from_album';
    try {
      const res = await media.deleteMediaItems(
        actor.photographerId,
        c.req.param('albumId'),
        parsed.data.file_ids,
        mode,
      );
      return c.json({ ok: true, data: { deleted_count: res.deletedCount, mode: res.mode } });
    } catch (err) {
      console.error('[albums] photo deletion failed:', err);
      if (err instanceof GoogleDriveApiError && err.httpStatus === 429) {
        return c.json(
          { ok: false, error: { code: err.code, message: err.message } },
          429,
        );
      }
      const msg = sanitizeUserErrorMessage(err, 'Unable to delete photo. Please try again.');
      return c.json({ ok: false, error: { code: 'DELETE_FAILED', message: msg } }, 502);
    }
  });

  app.post('/:albumId/media/batch-download', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const albumId = c.req.param('albumId') ?? '';
    const owned = await appCtx.db.get<{ id: string }>(
      `SELECT id FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [albumId, actor.photographerId],
    );
    if (!owned) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Album not found' } }, 404);

    const parsed = batchIdsSchema.partial().safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }
    const res = await media.streamZipDownload(albumId, parsed.data.file_ids, undefined, false);
    if (res instanceof Response) return res;
    return c.json({ ok: false, error: { code: res.code, message: res.error } }, res.status);
  });

  // ---------------------------------------------------------------------------
  // Uploads: Direct Multipart (small files) + Resumable Multi-Chunk (large files)
  // ---------------------------------------------------------------------------
  app.post('/:albumId/upload', async (c) => {
    const albumId = c.req.param('albumId') ?? '';
    const actor = await authenticateAlbumUploader(c, appCtx, albumId);
    if (actor instanceof Response) return actor;
    const contentType = c.req.header('content-type') ?? '';

    if (contentType.includes('multipart/form-data')) {
      const form = await c.req.formData().catch(() => null);
      const file = form?.get('file');
      if (!(file instanceof File) || file.size === 0) {
        return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Missing file in form data' } }, 400);
      }
      const buf = Buffer.from(await file.arrayBuffer());
      const sha = sha256Hex(buf);
      try {
        const init = await uploads.initSession({
          albumId,
          photographerId: actor.photographerId,
          clientUploadId: `${file.name}-${buf.length}-${sha.slice(0, 12)}-${crypto.randomUUID().slice(0, 6)}`,
          filename: file.name,
          mimeType: file.type || 'application/octet-stream',
          byteSize: buf.length,
          sha256Hash: sha,
        });
        if (!init.ok) {
          return c.json({ ok: false, error: { code: init.code, message: init.message } }, init.status);
        }
        const chunk = await uploads.uploadChunk({
          photographerId: actor.photographerId,
          sessionId: init.data.id,
          chunk: buf,
          startByte: 0,
          endByte: buf.length - 1,
          totalBytes: buf.length,
        });
        if (!chunk.ok) {
          return c.json({ ok: false, error: { code: chunk.code, message: chunk.message } }, chunk.status);
        }
        const comp = await uploads.completeSession(actor.photographerId, init.data.id);
        if (!comp.ok) {
          return c.json({ ok: false, error: { code: comp.code, message: comp.message } }, comp.status);
        }
        return c.json({ ok: true, data: comp.data }, 201);
      } catch (err) {
        return handleDriveError(c, err);
      }
    }

    const parsed = uploadInitSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }
    try {
      const init = await uploads.initSession({
        albumId,
        photographerId: actor.photographerId,
        clientUploadId: parsed.data.client_upload_id,
        filename: parsed.data.filename,
        mimeType: parsed.data.mime_type,
        byteSize: parsed.data.byte_size,
        sha256Hash: parsed.data.sha256_hash,
        origin: c.req.header('origin'),
      });
      if (!init.ok) {
        return c.json(
          {
            ok: false,
            error: { code: init.code, message: init.message },
            ...(init.existing_photo_id ? { existing_photo_id: init.existing_photo_id } : {}),
          },
          init.status,
        );
      }
      return c.json({ ok: true, data: init.data }, init.status);
    } catch (err) {
      return handleDriveError(c, err);
    }
  });

  app.post('/:albumId/uploads/batch-init', async (c) => {
    const albumId = c.req.param('albumId') ?? '';
    const actor = await authenticateAlbumUploader(c, appCtx, albumId);
    if (actor instanceof Response) return actor;
    const parsed = batchUploadInitSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }
    try {
      const batch = await uploads.initSessionBatch({
        albumId,
        photographerId: actor.photographerId,
        origin: c.req.header('origin'),
        files: parsed.data.files.map((f) => ({
          clientUploadId: f.client_upload_id,
          filename: f.filename,
          mimeType: f.mime_type,
          byteSize: f.byte_size,
          sha256Hash: f.sha256_hash,
        })),
      });
      if (!batch.ok) {
        return c.json({ ok: false, error: { code: batch.code, message: batch.message } }, batch.status);
      }
      return c.json({ ok: true, data: batch.data }, batch.status);
    } catch (err) {
      return handleDriveError(c, err);
    }
  });

  app.post('/:albumId/uploads/process-batch', async (c) => {
    const albumId = c.req.param('albumId') ?? '';
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = processBatchSchema.safeParse(await c.req.json().catch(() => ({})));
    const { limit, concurrency } = parsed.success ? parsed.data : { limit: 6, concurrency: 2 };
    try {
      const res = await uploads.processAlbumPendingJobs(actor.photographerId, albumId, limit, concurrency);
      if (!res.ok) {
        return c.json({ ok: false, error: { code: res.code, message: res.message } }, res.status);
      }
      return c.json({ ok: true, data: res.data }, res.status);
    } catch (err) {
      return handleDriveError(c, err);
    }
  });

  app.get('/:albumId/uploads/:sessionId', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const session = await appCtx.db.get(
      `SELECT id, event_id, original_filename, mime_type, expected_bytes, uploaded_bytes, status, error_code, error_message, expires_at
       FROM upload_sessions WHERE id = $1 AND event_id = $2 AND photographer_id = $3`,
      [c.req.param('sessionId'), c.req.param('albumId'), actor.photographerId],
    );
    if (!session) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Upload session not found' } }, 404);
    return c.json({ ok: true, data: { session } });
  });

  app.delete('/:albumId/uploads/:sessionId', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const cancelled = await uploads.cancelSession(actor.photographerId, c.req.param('sessionId'));
    return c.json({ ok: true, data: { cancelled } });
  });

  app.put('/:albumId/uploads/:sessionId/chunk', async (c) => {
    const actor = await authenticateAlbumUploader(c, appCtx, c.req.param('albumId') ?? '');
    if (actor instanceof Response) return actor;
    const body = Buffer.from(await c.req.arrayBuffer());
    if (body.length === 0) {
      return c.json({ ok: false, error: { code: 'EMPTY_CHUNK', message: 'Chunk payload cannot be empty' } }, 400);
    }
    const range = parseContentRange(c.req.header('content-range'));
    const startByte = range ? range.start : 0;
    const endByte = range ? range.end : body.length - 1;
    const totalBytes = range ? range.total : body.length;
    try {
      const res = await uploads.uploadChunk({
        photographerId: actor.photographerId,
        sessionId: c.req.param('sessionId'),
        chunk: body,
        startByte,
        endByte,
        totalBytes,
      });
      if (!res.ok) {
        return c.json(
          {
            ok: false,
            error: { code: res.code, message: res.message },
            ...(res.expected_offset !== undefined ? { expected_offset: res.expected_offset } : {}),
          },
          res.status,
        );
      }
      return c.json({ ok: true, data: res.data }, 200);
    } catch (err) {
      return handleDriveError(c, err);
    }
  });

  app.post('/:albumId/uploads/:sessionId/complete', async (c) => {
    const actor = await authenticateAlbumUploader(c, appCtx, c.req.param('albumId') ?? '');
    if (actor instanceof Response) return actor;
    const parsed = completeUploadSchema.safeParse(await c.req.json().catch(() => ({})));
    const opts = parsed.success
      ? { storageObjectId: parsed.data.storage_object_id, deferProcessing: parsed.data.defer_processing }
      : {};
    try {
      const res = await uploads.completeSession(actor.photographerId, c.req.param('sessionId'), undefined, opts);
      if (!res.ok) return c.json({ ok: false, error: { code: res.code, message: res.message } }, res.status);
      return c.json({ ok: true, data: res.data }, res.status);
    } catch (err) {
      return handleDriveError(c, err);
    }
  });

  app.post('/:albumId/media/:fileId/retry', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const res = await uploads.retryFailedAsset(actor.photographerId, c.req.param('albumId'), c.req.param('fileId'));
    if (!res.ok) return c.json({ ok: false, error: { code: res.code, message: res.message } }, res.status);
    return c.json({ ok: true, data: res.data }, res.status);
  });

  app.get('/:albumId/members', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const members = await albums.listEventMembers(actor.photographerId, c.req.param('albumId'));
    if (!members) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Album not found or not owned by you' } }, 404);
    return c.json({ ok: true, data: { items: members } });
  });

  app.post('/:albumId/members', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const body = (await c.req.json().catch(() => null)) as { email?: string } | null;
    if (!body?.email || typeof body.email !== 'string') {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Photographer email is required' } }, 400);
    }
    try {
      const added = await albums.addEventMember(actor.photographerId, actor.profileId, c.req.param('albumId'), body.email);
      return c.json({ ok: true, data: { member: added } }, 201);
    } catch (err) {
      return handleDriveError(c, err);
    }
  });

  app.delete('/:albumId/members/:memberId', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const removed = await albums.removeEventMember(actor.photographerId, c.req.param('albumId'), c.req.param('memberId'));
    if (!removed) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Member not found' } }, 404);
    return c.json({ ok: true, data: { removed: true } });
  });

  // ---------------------------------------------------------------------------
  // Album QR Management (SVG, PNG, Regenerate, Revoke)
  // ---------------------------------------------------------------------------
  const handleAlbumQr = async (c: Context, regenerate: boolean) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const albumId = c.req.param('albumId') ?? '';
    const parsed = qrSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }
    const album = await appCtx.db.get<{ id: string; access_mode: string; status: string }>(
      `SELECT id, access_mode, status FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [albumId, actor.photographerId],
    );
    if (!album) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Album not found' } }, 404);
    if (album.access_mode === 'pin' && !parsed.data.pin) {
      return c.json({ ok: false, error: { code: 'PIN_REQUIRED', message: 'PIN is required for pin access mode' } }, 400);
    }
    if (album.status === 'draft' && album.access_mode !== 'private') {
      const now = new Date().toISOString();
      await appCtx.db.run(
        `UPDATE events SET status = 'published', published_at = COALESCE(published_at, $1), updated_at = $1 WHERE id = $2`,
        [now, albumId],
      );
    }
    const issued = await qr.issueShareToken({
      albumId,
      actorProfileId: actor.profileId,
      pin: parsed.data.pin,
      requireOtp: parsed.data.require_otp,
      expiresAt: parsed.data.expires_at,
      revokeExisting: regenerate,
      galleryBaseUrl: resolveGalleryBaseUrl(c, appCtx),
    });
    return c.json({ ok: true, data: issued }, 201);
  };

  app.post('/:albumId/qr', (c) => handleAlbumQr(c, false));
  app.post('/:albumId/qr/regenerate', (c) => handleAlbumQr(c, true));

  app.delete('/:albumId/qr', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const albumId = c.req.param('albumId') ?? '';
    const album = await appCtx.db.get<{ id: string }>(
      `SELECT id FROM events e
       WHERE e.id = $1 AND e.deleted_at IS NULL
         AND (e.photographer_id = $2 OR EXISTS (
           SELECT 1 FROM event_members em WHERE em.event_id = e.id AND em.photographer_id = $2
         ))`,
      [albumId, actor.photographerId],
    );
    if (!album) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Album not found' } }, 404);
    const revokedCount = await qr.revokeAll(albumId);
    return c.json({ ok: true, data: { revoked_count: revokedCount } });
  });

  app.get('/:albumId/qr/svg', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const album = await albums.getAlbumById(actor.photographerId, c.req.param('albumId'), resolveGalleryBaseUrl(c, appCtx));
    if (!album) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Album not found' } }, 404);
    if (!album.qr_url) return c.json({ ok: false, error: { code: 'QR_NOT_ISSUED', message: 'Generate QR first' } }, 404);
    const svg = await qr.renderSvg(album.qr_url);
    return new Response(svg, {
      status: 200,
      headers: {
        'content-type': 'image/svg+xml; charset=utf-8',
        'content-disposition': `attachment; filename="fluxget-qr-${album.id.slice(0, 8)}.svg"`,
      },
    });
  });

  app.get('/:albumId/qr/png', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const album = await albums.getAlbumById(actor.photographerId, c.req.param('albumId'), resolveGalleryBaseUrl(c, appCtx));
    if (!album) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Album not found' } }, 404);
    if (!album.qr_url) return c.json({ ok: false, error: { code: 'QR_NOT_ISSUED', message: 'Generate QR first' } }, 404);
    const png = await qr.renderPngBuffer(album.qr_url);
    return new Response(new Uint8Array(png), {
      status: 200,
      headers: {
        'content-type': 'image/png',
        'content-disposition': `attachment; filename="fluxget-qr-${album.id.slice(0, 8)}.png"`,
      },
    });
  });

  return app;
}
