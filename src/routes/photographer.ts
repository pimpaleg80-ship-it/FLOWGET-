import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { enqueueJob, getClientIp, writeAuditLog, type AppContext } from '../context.ts';
import { authenticateActivePhotographer } from '../middleware/auth.ts';
import { AlbumService } from '../services/albums/album.service.ts';
import { EntitlementError, PlansService } from '../services/billing/plans.service.ts';
import { indexEventUnindexedPhotos } from '../services/face/face-index.service.ts';
import { GoogleDriveApiError } from '../services/google/drive-http.ts';
import { MediaService } from '../services/google/media.service.ts';
import { UploadService } from '../services/google/upload.service.ts';
import { QrService } from '../services/qr/qr.service.ts';
import { randomToken, signJwt } from '../services/security/token-hash.service.ts';
import { resolveGalleryBaseUrl } from './qr.ts';

const createEventSchema = z.object({
  name: z.string().min(1).max(160),
  event_type: z.string().min(1).max(60),
  event_date: z.string().min(4).max(32),
  location: z.string().max(200).optional(),
  description: z.string().max(2000).optional(),
  access_mode: z.enum(['public', 'pin', 'otp', 'private']).default('public'),
  downloads_enabled: z.boolean().optional(),
  expires_at: z.string().datetime().optional(),
  retention_days: z.number().int().min(1).max(3650).default(365),
  existing_drive_folder_id: z.string().min(4).max(200).optional(),
});

const updateEventSchema = createEventSchema.partial().extend({
  cover_file_id: z.string().uuid().nullable().optional(),
  status: z.enum(['draft', 'active', 'published', 'archived', 'expired']).optional(),
});

const createUploadSchema = z.object({
  client_upload_id: z.string().min(1).max(160),
  filename: z.string().min(1).max(255),
  mime_type: z.string().min(1),
  byte_size: z.number().int().positive(),
  sha256_hash: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
});

const qrSchema = z.object({
  pin: z.string().min(4).max(12).optional(),
  require_otp: z.boolean().optional(),
  expires_at: z.string().datetime().optional(),
});

const faceSearchConfigSchema = z.object({
  enabled: z.boolean(),
  delete_existing: z.boolean().optional(),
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

function handleDriveErr(c: Context, err: unknown) {
  if (err instanceof EntitlementError) {
    return c.json({ ok: false, error: { code: err.code, message: err.message } }, err.httpStatus as 400 | 401 | 403 | 404 | 409 | 413 | 415 | 503);
  }
  if (err instanceof GoogleDriveApiError) {
    return c.json({ ok: false, error: { code: err.code, message: err.message } }, err.httpStatus as 400 | 401 | 403 | 404 | 409 | 429 | 502 | 503 | 507);
  }
  throw err;
}

export function createPhotographerRoutes(appCtx: AppContext): Hono {
  const app = new Hono();
  const albums = new AlbumService(appCtx);
  const uploads = new UploadService(appCtx);
  const media = new MediaService(appCtx);
  const qr = new QrService(appCtx.db, appCtx.config);

  // ---------------------------------------------------------------------------
  // Events / Albums CRUD & Lifecycle
  // ---------------------------------------------------------------------------
  app.post('/events', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const parsed = createEventSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }

    try {
      const event = await albums.createAlbum(actor.photographerId, parsed.data, resolveGalleryBaseUrl(c, appCtx));
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'photographer',
        action: 'photographer.event.create',
        resourceType: 'event',
        resourceId: event.id,
        ip: getClientIp(c),
      });
      return c.json({ ok: true, data: { event } }, 201);
    } catch (err) {
      return handleDriveErr(c, err);
    }
  });

  app.get('/events', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const items = await albums.listAlbums(actor.photographerId, resolveGalleryBaseUrl(c, appCtx));
    return c.json({ ok: true, data: { items } });
  });

  app.get('/events/:eventId', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const event = await albums.getAlbumById(actor.photographerId, c.req.param('eventId'), resolveGalleryBaseUrl(c, appCtx));
    if (!event) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Event not found' } }, 404);
    return c.json({ ok: true, data: { event } });
  });

  app.patch('/events/:eventId', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = updateEventSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }
    const res = await albums.updateAlbum(
      actor.photographerId,
      c.req.param('eventId'),
      parsed.data,
      resolveGalleryBaseUrl(c, appCtx),
    );
    if ('error' in res) return c.json({ ok: false, error: { code: res.code, message: res.error } }, res.status);
    return c.json({ ok: true, data: { event: res.album } });
  });

  app.post('/events/:eventId/publish', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const event = await appCtx.db.get<{ id: string; status: string; expires_at: string | null }>(
      `SELECT id, status, expires_at FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [c.req.param('eventId'), actor.photographerId],
    );
    if (!event) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Event not found' } }, 404);
    if (event.status === 'deleting') {
      return c.json({ ok: false, error: { code: 'EVENT_DELETING', message: 'Event is being deleted' } }, 409);
    }
    if (event.expires_at && Date.parse(event.expires_at) <= Date.now()) {
      return c.json({ ok: false, error: { code: 'EVENT_EXPIRED', message: 'Event expiry is in the past' } }, 409);
    }

    const now = new Date().toISOString();
    await appCtx.db.run(
      `UPDATE events SET status = 'published', published_at = COALESCE(published_at, $1), updated_at = $1 WHERE id = $2`,
      [now, event.id],
    );
    return c.json({ ok: true, data: { event_id: event.id, status: 'published', published_at: now } });
  });

  app.post('/events/:eventId/archive', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const res = await albums.updateAlbum(actor.photographerId, c.req.param('eventId'), { status: 'archived' });
    if ('error' in res) return c.json({ ok: false, error: { code: res.code, message: res.error } }, res.status);
    return c.json({ ok: true, data: { event_id: c.req.param('eventId'), status: 'archived' } });
  });

  app.delete('/events/:eventId', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    try {
      await new PlansService(appCtx).assertCanDeleteEvent(actor.photographerId);
    } catch (err) {
      return handleDriveErr(c, err);
    }

    const eventId = c.req.param('eventId');
    const event = await appCtx.db.get<{ id: string }>(
      `SELECT id FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [eventId, actor.photographerId],
    );
    if (!event) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Event not found' } }, 404);

    const now = new Date().toISOString();
    await appCtx.db.transaction(async (tx) => {
      await tx.run(`UPDATE events SET status = 'deleting', updated_at = $1 WHERE id = $2`, [now, eventId]);
      await tx.run(
        `UPDATE event_access_tokens SET revoked_at = COALESCE(revoked_at, $1), encrypted_token = NULL WHERE event_id = $2`,
        [now, eventId],
      );
    });

    const jobId = await enqueueJob(appCtx.db, {
      eventId,
      photographerId: actor.photographerId,
      jobType: 'delete_event_cleanup',
    });

    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'photographer',
      action: 'photographer.event.delete',
      resourceType: 'event',
      resourceId: eventId,
      metadata: { cleanup_job_id: jobId },
      ip: getClientIp(c),
    });

    return c.json({ ok: true, data: { event_id: eventId, status: 'deleting', cleanup_job_id: jobId } });
  });

  // ---------------------------------------------------------------------------
  // Google Drive OAuth & Connection Health (compatible paths)
  // ---------------------------------------------------------------------------
  app.get('/drive/oauth/start', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    if (!appCtx.gdrive || !appCtx.gdrive.oauth.isConfigured()) {
      return c.json({
        ok: true,
        data: {
          mode: 'local',
          connected: true,
          message: 'STORAGE_MODE=local active; Google Drive OAuth activates when GOOGLE_CLIENT_ID is set',
        },
      });
    }

    const nonce = randomToken(16);
    const state = signJwt({ photographerId: actor.photographerId, nonce, typ: 'gdrive_oauth' }, appCtx.config.jwtSecret, 600);
    const authUrl = appCtx.gdrive.buildOAuthConsentUrl(state);
    if (c.req.query('redirect') === 'true') {
      return c.redirect(authUrl, 302);
    }
    return c.json({ ok: true, data: { auth_url: authUrl } });
  });

  app.get('/drive/oauth/callback', async (c) => {
    if (!appCtx.gdrive) {
      return c.json({ ok: false, error: { code: 'LOCAL_STORAGE_MODE', message: 'Google Drive mode is disabled' } }, 400);
    }
    const code = c.req.query('code');
    const state = c.req.query('state');
    if (!code || !state) {
      return c.json({ ok: false, error: { code: 'INVALID_CALLBACK', message: 'Missing code or state' } }, 400);
    }

    try {
      const { photographerId, returnTo } = await appCtx.gdrive.oauth.verifyAndConsumeState(state);
      const result = await appCtx.gdrive.completeOAuthCallback(photographerId, code);
      if ((c.req.header('accept') ?? '').includes('text/html') && c.req.query('format') !== 'json') {
        return c.redirect(`${returnTo}?drive=connected`, 302);
      }
      return c.json({ ok: true, data: { status: 'connected', ...result } });
    } catch (err) {
      return handleDriveErr(c, err);
    }
  });

  app.get('/drive/status', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    if (!appCtx.gdrive) {
      const root = await appCtx.storage.ensurePhotographerReady(actor.photographerId);
      return c.json({ ok: true, data: { mode: 'local', status: 'connected', root_folder_id: root.rootFolderId } });
    }
    const status = await appCtx.gdrive.account.getStatus(actor.photographerId, c.req.query('verify') !== 'false');
    return c.json({ ok: true, data: status });
  });

  app.post('/drive/disconnect', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    if (!appCtx.gdrive) {
      return c.json({ ok: true, data: { mode: 'local', status: 'disconnected' } });
    }
    await appCtx.gdrive.disconnect(actor.photographerId);
    return c.json({ ok: true, data: { mode: 'gdrive', status: 'disconnected' } });
  });

  // ---------------------------------------------------------------------------
  // Resumable Multi-Media Uploads & Photos Management
  // ---------------------------------------------------------------------------
  app.post('/events/:eventId/uploads', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = createUploadSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }
    try {
      const init = await uploads.initSession({
        albumId: c.req.param('eventId'),
        photographerId: actor.photographerId,
        clientUploadId: parsed.data.client_upload_id,
        filename: parsed.data.filename,
        mimeType: parsed.data.mime_type,
        byteSize: parsed.data.byte_size,
        sha256Hash: parsed.data.sha256_hash,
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
      return handleDriveErr(c, err);
    }
  });

  app.get('/uploads/:sessionId', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const session = await appCtx.db.get(
      `SELECT id, event_id, original_filename, mime_type, expected_bytes, uploaded_bytes, status, error_code, error_message, expires_at
       FROM upload_sessions WHERE id = $1 AND photographer_id = $2`,
      [c.req.param('sessionId'), actor.photographerId],
    );
    if (!session) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Upload session not found' } }, 404);
    return c.json({ ok: true, data: { session } });
  });

  app.put('/uploads/:sessionId/chunk', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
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
      return handleDriveErr(c, err);
    }
  });

  app.post('/uploads/:sessionId/complete', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    try {
      const res = await uploads.completeSession(actor.photographerId, c.req.param('sessionId'));
      if (!res.ok) return c.json({ ok: false, error: { code: res.code, message: res.message } }, res.status);
      return c.json({ ok: true, data: res.data }, res.status);
    } catch (err) {
      return handleDriveErr(c, err);
    }
  });

  app.get('/events/:eventId/photos', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const eventId = c.req.param('eventId');
    const event = await appCtx.db.get<{ id: string }>(
      `SELECT id FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [eventId, actor.photographerId],
    );
    if (!event) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Event not found' } }, 404);

    const listed = await media.listAlbumMedia(
      eventId,
      { page: Number(c.req.query('page') || 1), limit: Number(c.req.query('limit') || 100) },
      { mode: 'photographer' },
      false,
    );
    return c.json({ ok: true, data: { items: listed.items } });
  });

  app.delete('/events/:eventId/photos/:photoId', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const eventId = c.req.param('eventId');
    const photoId = c.req.param('photoId');
    const photo = await appCtx.db.get<{ id: string }>(
      `SELECT id FROM photo_assets WHERE id = $1 AND event_id = $2 AND photographer_id = $3 AND deleted_at IS NULL`,
      [photoId, eventId, actor.photographerId],
    );
    if (!photo) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Photo not found' } }, 404);

    const rawMode = c.req.query('mode');
    const mode = rawMode === 'delete_permanently' ? 'delete_permanently' : 'remove_from_album';
    try {
      await media.deleteMediaItems(actor.photographerId, eventId, [photoId], mode);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete photo deletion';
      return c.json({ ok: false, error: { code: 'DELETE_FAILED', message: msg } }, 502);
    }
    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'photographer',
      action: 'photographer.photo.delete',
      resourceType: 'photo_asset',
      resourceId: photoId,
      ip: getClientIp(c),
    });

    return c.json({ ok: true, data: { photo_id: photoId, status: 'deleted' } });
  });

  // ---------------------------------------------------------------------------
  // QR Access Management
  // ---------------------------------------------------------------------------
  const issueQr = async (c: Context, regenerate: boolean) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const parsed = qrSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }

    const eventId = c.req.param('eventId') ?? '';
    const event = await appCtx.db.get<{ id: string; access_mode: string }>(
      `SELECT id, access_mode FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [eventId, actor.photographerId],
    );
    if (!event) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Event not found' } }, 404);
    if (event.access_mode === 'pin' && !parsed.data.pin) {
      return c.json({ ok: false, error: { code: 'PIN_REQUIRED', message: 'PIN is required for pin access mode' } }, 400);
    }

    const issued = await qr.issueShareToken({
      albumId: eventId,
      actorProfileId: actor.profileId,
      pin: parsed.data.pin,
      requireOtp: parsed.data.require_otp,
      expiresAt: parsed.data.expires_at,
      revokeExisting: regenerate,
      galleryBaseUrl: resolveGalleryBaseUrl(c, appCtx),
    });

    if (regenerate) {
      await writeAuditLog(appCtx, {
        actorProfileId: actor.profileId,
        actorRole: 'photographer',
        action: 'photographer.qr.regenerate',
        resourceType: 'event',
        resourceId: eventId,
        ip: getClientIp(c),
      });
    }
    return c.json({ ok: true, data: issued }, 201);
  };

  app.post('/events/:eventId/qr', (c) => issueQr(c, false));
  app.post('/events/:eventId/qr/regenerate', (c) => issueQr(c, true));

  app.delete('/events/:eventId/qr', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;
    const eventId = c.req.param('eventId');
    const event = await appCtx.db.get<{ id: string }>(
      `SELECT id FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [eventId, actor.photographerId],
    );
    if (!event) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Event not found' } }, 404);
    const revokedCount = await qr.revokeAll(eventId);
    return c.json({ ok: true, data: { revoked_count: revokedCount } });
  });

  // ---------------------------------------------------------------------------
  // Optional Face-Search Module Toggle & Purge
  // ---------------------------------------------------------------------------
  app.put('/events/:eventId/face-search', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const parsed = faceSearchConfigSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }

    const eventId = c.req.param('eventId');
    const event = await appCtx.db.get<{ id: string }>(
      `SELECT id FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [eventId, actor.photographerId],
    );
    if (!event) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Event not found' } }, 404);

    const now = new Date().toISOString();
    const enabledVal = parsed.data.enabled
      ? appCtx.db.dialect === 'postgres'
        ? true
        : 1
      : appCtx.db.dialect === 'postgres'
        ? false
        : 0;
    const purgeAt = !parsed.data.enabled && parsed.data.delete_existing !== false ? now : null;

    await appCtx.db.run(
      `INSERT INTO face_search_settings (event_id, enabled, provider, consent_text_version, purge_requested_at, updated_at)
       VALUES ($1, $2, 'python_local', 'v1', $3, $4)
       ON CONFLICT (event_id) DO UPDATE SET
         enabled = EXCLUDED.enabled,
         purge_requested_at = EXCLUDED.purge_requested_at,
         updated_at = EXCLUDED.updated_at`,
      [eventId, enabledVal, purgeAt, now],
    );

    let indexedNow = 0;
    let queuedJobs = 0;
    let purgeJobId: string | null = null;
    if (parsed.data.enabled) {
      indexedNow = await indexEventUnindexedPhotos(appCtx, eventId, 8).catch(() => 0);
      const photos = await appCtx.db.query<{ id: string }>(
        `SELECT pa.id
         FROM photo_assets pa
         WHERE pa.event_id = $1 AND pa.media_type = 'image' AND pa.status = 'ready' AND pa.deleted_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM processing_jobs pj
             WHERE pj.photo_asset_id = pa.id AND pj.job_type = 'face_index' AND pj.status = 'succeeded'
           )`,
        [eventId],
      );
      for (const p of photos) {
        await enqueueJob(appCtx.db, {
          eventId,
          photoAssetId: p.id,
          photographerId: actor.photographerId,
          jobType: 'face_index',
        });
        queuedJobs++;
      }
    } else if (purgeAt) {
      await appCtx.db.run(`DELETE FROM face_index_records WHERE event_id = $1`, [eventId]);
      await appCtx.db.run(`DELETE FROM processing_jobs WHERE event_id = $1 AND job_type = 'face_index'`, [eventId]);
      purgeJobId = await enqueueJob(appCtx.db, {
        eventId,
        photographerId: actor.photographerId,
        jobType: 'purge_face_index',
      });
    }

    return c.json({
      ok: true,
      data: {
        event_id: eventId,
        enabled: parsed.data.enabled,
        indexed_now: indexedNow,
        queued_index_jobs: queuedJobs,
        purge_job_id: purgeJobId,
      },
    });
  });

  return app;
}
