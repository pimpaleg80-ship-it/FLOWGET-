import crypto from 'node:crypto';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { setCookie } from 'hono/cookie';
import { z } from 'zod';
import { getClientIp, type AppContext } from '../context.ts';
import { ALLOWED_IMAGE_MIMES, detectImageMime } from '../security/magic-bytes.ts';
import { AlbumAccessService } from '../services/albums/album-access.service.ts';
import { parseGuestDesignJson } from '../services/albums/guest-design.ts';
import { indexEventUnindexedPhotos } from '../services/face/face-index.service.ts';
import { GoogleDriveApiError } from '../services/google/drive-http.ts';
import { MediaService } from '../services/google/media.service.ts';
import { UploadService } from '../services/google/upload.service.ts';
import { EntitlementError } from '../services/billing/plans.service.ts';
import { GUEST_COOKIE_NAME, isHttpsRequest } from '../services/security/encryption.service.ts';
import { hashSecret, sha256Hex, verifySecret } from '../services/security/token-hash.service.ts';
import { validationErrorResponse } from './http-errors.ts';

const validateShareSchema = z.object({
  token: z.string().min(10),
  pin: z.string().min(4).max(12).optional(),
});

const otpRequestSchema = z.object({
  contact: z.string().min(3).max(160),
});

const otpVerifySchema = z.object({
  challenge_id: z.string().uuid(),
  code: z.string().regex(/^\d{6}$/),
});

const zipSchema = z.object({
  file_ids: z.array(z.string().uuid()).max(200).optional(),
  photo_ids: z.array(z.string().uuid()).max(200).optional(),
});

const publicUploadInitSchema = z.object({
  client_upload_id: z.string().min(1).max(160),
  filename: z.string().min(1).max(255),
  mime_type: z.string().min(1).max(120),
  byte_size: z.number().int().positive(),
  sha256_hash: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
});

function parseContentRange(header: string | undefined): { start: number; end: number; total: number } | null {
  if (!header) return null;
  const m = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(header.trim());
  if (!m) return null;
  const start = Number(m[1]);
  const end = Number(m[2]);
  const total = Number(m[3]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(total)) return null;
  return { start, end, total };
}

function setGuestCookie(c: Context, appCtx: AppContext, jwt: string) {
  setCookie(c, GUEST_COOKIE_NAME, jwt, {
    httpOnly: true,
    secure: isHttpsRequest(c, appCtx.config),
    sameSite: 'Lax',
    path: '/',
    maxAge: 60 * 60 * 2,
  });
}

function handleError(c: Context, err: unknown) {
  if (err instanceof EntitlementError) {
    return c.json({ ok: false, error: { code: err.code, message: err.message } }, err.httpStatus as 400 | 401 | 403 | 404 | 409 | 413 | 415 | 503);
  }
  if (err instanceof GoogleDriveApiError) {
    return c.json({ ok: false, error: { code: err.code, message: err.message } }, err.httpStatus as 400 | 401 | 403 | 404 | 409 | 429 | 502 | 507);
  }
  throw err;
}

export function createPublicAlbumRoutes(appCtx: AppContext): Hono {
  const app = new Hono();
  const access = new AlbumAccessService(appCtx);
  const media = new MediaService(appCtx);
  const uploads = new UploadService(appCtx);

  app.post('/validate-share', async (c) => {
    const ip = getClientIp(c);
    const rl = appCtx.rateLimiter.check(`pub_val:${ip}`, 30, 60_000);
    if (!rl.allowed) return c.json({ ok: false, error: { code: 'TOO_MANY_ATTEMPTS', message: 'Slow down' } }, 429);

    const parsed = validateShareSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }

    const row = await access.lookupShareToken(parsed.data.token);
    if (row instanceof Response) return row;

    if (row.access_mode === 'pin' || row.pin_hash) {
      if (!parsed.data.pin) {
        return c.json({ ok: true, data: { status: 'pin_required', album_title: row.event_name } });
      }
      if (!verifySecret(parsed.data.pin, row.pin_hash)) {
        return c.json({ ok: false, error: { code: 'INVALID_PIN', message: 'Incorrect gallery PIN' } }, 401);
      }
    }

    if (row.access_mode === 'otp' || Boolean(row.require_otp)) {
      return c.json({ ok: true, data: { status: 'otp_required', album_title: row.event_name } });
    }

    const session = access.issueGuestJwt(row);
    setGuestCookie(c, appCtx, session.guest_session_jwt);
    return c.json({
      ok: true,
      data: {
        status: 'authorized',
        ...session,
        album: {
          id: row.event_id,
          title: row.event_name,
          event_type: row.event_type,
          event_date: row.event_date,
          location: row.location,
          description: row.description,
          downloads_enabled: Boolean(row.downloads_enabled ?? true),
        },
      },
    });
  });

  app.get('/albums/:shareToken', async (c) => {
    const rawToken = c.req.param('shareToken');
    const row = await access.lookupShareToken(rawToken);
    if (row instanceof Response) return row;

    const counts = await appCtx.db.get<{
      image_count: number;
      video_count: number;
      total_bytes: number;
    }>(
      `SELECT
         COALESCE(SUM(CASE WHEN media_type = 'image' THEN 1 ELSE 0 END), 0) AS image_count,
         COALESCE(SUM(CASE WHEN media_type = 'video' THEN 1 ELSE 0 END), 0) AS video_count,
         COALESCE(SUM(byte_size), 0) AS total_bytes
       FROM photo_assets
       WHERE event_id = $1 AND status = 'ready' AND deleted_at IS NULL`,
      [row.event_id],
    );
    const fsSetting = await appCtx.db.get<{ enabled: number | boolean }>(
      `SELECT enabled FROM face_search_settings WHERE event_id = $1`,
      [row.event_id],
    );

    const needsUnlock =
      row.access_mode === 'pin' || row.access_mode === 'otp' || Boolean(row.pin_hash) || Boolean(row.require_otp);
    let unlocked = !needsUnlock;
    if (needsUnlock) {
      const check = await access.verifyPublicAccess(c, rawToken, false);
      unlocked = !(check instanceof Response);
    }

    const rawDesign = parseGuestDesignJson(row.guest_design_json);
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const toPublicMediaUrl = (ref: string | null, size: 'thumb' | 'medium' = 'thumb') => {
      if (!ref) return null;
      if (uuidRe.test(ref)) {
        const qs = size === 'medium' ? '?size=medium' : '';
        return `/api/public/albums/${encodeURIComponent(rawToken)}/media/${encodeURIComponent(ref)}/thumbnail${qs}`;
      }
      return ref;
    };
    const guestDesign = {
      ...rawDesign,
      cover_image_reference: toPublicMediaUrl(rawDesign.cover_image_reference, 'medium'),
      photographer_logo_reference: toPublicMediaUrl(rawDesign.photographer_logo_reference, 'thumb'),
    };

    return c.json({
      ok: true,
      data: {
        unlocked,
        protection:
          row.access_mode === 'pin' || Boolean(row.pin_hash)
            ? 'pin'
            : row.access_mode === 'otp' || Boolean(row.require_otp)
              ? 'otp'
              : 'none',
        album: {
          id: row.event_id,
          title: row.event_name,
          name: row.event_name,
          event_type: row.event_type,
          event_date: row.event_date,
          location: row.location ?? '',
          description: row.description ?? '',
          cover_thumbnail_url: row.cover_file_id
            ? `/api/public/albums/${encodeURIComponent(rawToken)}/media/${row.cover_file_id}/thumbnail`
            : null,
          access_mode: row.access_mode,
          downloads_enabled: Boolean(row.downloads_enabled ?? true),
          upload_enabled: Boolean(row.upload_enabled),
          expires_at: row.token_expires_at ?? row.event_expires_at ?? null,
          image_count: Number(counts?.image_count ?? 0),
          video_count: Number(counts?.video_count ?? 0),
          total_bytes: Number(counts?.total_bytes ?? 0),
          face_search_enabled: Boolean(fsSetting?.enabled),
          guest_design: guestDesign,
        },
      },
    });
  });

  app.post('/albums/:shareToken/otp/request', async (c) => {
    const ip = getClientIp(c);
    const rl = appCtx.rateLimiter.check(`pub_otp_req:${ip}`, 5, 60_000);
    if (!rl.allowed) return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many OTP requests' } }, 429);

    const parsed = otpRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }

    const row = await access.lookupShareToken(c.req.param('shareToken'));
    if (row instanceof Response) return row;

    const code = String(crypto.randomInt(100000, 999999));
    const challengeId = crypto.randomUUID();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await appCtx.db.run(
      `INSERT INTO guest_otp_challenges (id, access_token_id, contact_hash, otp_hash, attempts, expires_at, created_at)
       VALUES ($1, $2, $3, $4, 0, $5, $6)`,
      [challengeId, row.token_id, sha256Hex(parsed.data.contact.toLowerCase()), hashSecret(code), expiresAt, now],
    );

    if (appCtx.config.nodeEnv !== 'production') {
      console.log(`[DEV OTP] challenge=${challengeId} code=${code}`);
    }

    return c.json({
      ok: true,
      data: {
        challenge_id: challengeId,
        expires_at: expiresAt,
        ...(appCtx.config.nodeEnv === 'test' ? { dev_otp: code } : {}),
      },
    });
  });

  app.post('/albums/:shareToken/otp/verify', async (c) => {
    const parsed = otpVerifySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }

    const row = await access.lookupShareToken(c.req.param('shareToken'));
    if (row instanceof Response) return row;

    const ch = await appCtx.db.get<{
      id: string;
      access_token_id: string;
      otp_hash: string;
      attempts: number;
      expires_at: string;
      verified_at: string | null;
    }>(
      `SELECT * FROM guest_otp_challenges WHERE id = $1 AND access_token_id = $2`,
      [parsed.data.challenge_id, row.token_id],
    );

    if (!ch || ch.verified_at || Date.parse(ch.expires_at) <= Date.now()) {
      return c.json({ ok: false, error: { code: 'OTP_EXPIRED', message: 'Challenge invalid or expired' } }, 401);
    }
    if (ch.attempts >= 5) {
      return c.json({ ok: false, error: { code: 'TOO_MANY_ATTEMPTS', message: 'Max OTP attempts exceeded' } }, 429);
    }
    if (!verifySecret(parsed.data.code, ch.otp_hash)) {
      await appCtx.db.run(`UPDATE guest_otp_challenges SET attempts = attempts + 1 WHERE id = $1`, [ch.id]);
      return c.json({ ok: false, error: { code: 'INVALID_OTP', message: 'Incorrect OTP code' } }, 401);
    }

    await appCtx.db.run(`UPDATE guest_otp_challenges SET verified_at = $1 WHERE id = $2`, [
      new Date().toISOString(),
      ch.id,
    ]);
    const session = access.issueGuestJwt(row);
    setGuestCookie(c, appCtx, session.guest_session_jwt);
    return c.json({ ok: true, data: { status: 'authorized', ...session } });
  });

  app.get('/albums/:shareToken/media', async (c) => {
    const rawToken = c.req.param('shareToken');
    const row = await access.verifyPublicAccess(c, rawToken, false);
    if (row instanceof Response) return row;

    const typeParam = c.req.query('type');
    const sortParam = c.req.query('sort');
    const result = await media.listAlbumMedia(
      row.event_id,
      {
        page: Number(c.req.query('page') || 1),
        limit: Number(c.req.query('limit') || 40),
        q: c.req.query('q') ?? undefined,
        type: typeParam === 'image' || typeParam === 'video' ? typeParam : 'all',
        sort: sortParam === 'oldest' || sortParam === 'filename' ? sortParam : 'newest',
      },
      { mode: 'public', shareToken: rawToken },
      true,
    );
    return c.json({ ok: true, data: result });
  });

  app.get('/albums/:shareToken/media/:fileId/thumbnail', async (c) => {
    const row = await access.verifyPublicAccess(c, c.req.param('shareToken'), false);
    if (row instanceof Response) return row;

    const asset = await media.getOwnedAsset(row.event_id, c.req.param('fileId'));
    if (!asset) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Media not found' } }, 404);
    try {
      const size = c.req.query('size') === 'medium' ? 'medium' : 'thumb';
      return await media.serveThumbnail(asset, size, c.req.header('if-none-match'));
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/albums/:shareToken/media/:fileId/content', async (c) => {
    const row = await access.verifyPublicAccess(c, c.req.param('shareToken'), false);
    if (row instanceof Response) return row;

    const asset = await media.getOwnedAsset(row.event_id, c.req.param('fileId'));
    if (!asset) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Media not found' } }, 404);
    try {
      return await media.serveContent(asset, c.req.header('range'), c.req.header('if-none-match'));
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/albums/:shareToken/media/:fileId/download', async (c) => {
    const row = await access.verifyPublicAccess(c, c.req.param('shareToken'), true);
    if (row instanceof Response) return row;

    const ip = getClientIp(c);
    const rl = appCtx.rateLimiter.check(`pub_dl:${ip}:${row.event_id}`, 60, 60_000);
    if (!rl.allowed) return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many downloads' } }, 429);

    const asset = await media.getOwnedAsset(row.event_id, c.req.param('fileId'));
    if (!asset) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Media not found' } }, 404);
    try {
      return await media.serveDownload(asset, { eventId: row.event_id, tokenId: row.token_id, clientIp: ip });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/albums/:shareToken/downloads/zip', async (c) => {
    const row = await access.verifyPublicAccess(c, c.req.param('shareToken'), true);
    if (row instanceof Response) return row;

    const ip = getClientIp(c);
    const rl = appCtx.rateLimiter.check(`pub_zip:${ip}:${row.event_id}`, 5, 60_000);
    if (!rl.allowed) return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many ZIP requests' } }, 429);

    const parsed = zipSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }

    const ids = parsed.data.file_ids ?? parsed.data.photo_ids;
    const res = await media.streamZipDownload(row.event_id, ids, { tokenId: row.token_id, clientIp: ip }, true);
    if (res instanceof Response) return res;
    return c.json({ ok: false, error: { code: res.code, message: res.error } }, res.status);
  });

  app.post('/albums/:shareToken/face-search', async (c) => {
    const rawToken = c.req.param('shareToken');
    const row = await access.verifyPublicAccess(c, rawToken, false);
    if (row instanceof Response) return row;

    const ip = getClientIp(c);
    const rl = appCtx.rateLimiter.check(`pub_face:${ip}:${row.event_id}`, 10, 60_000);
    if (!rl.allowed) return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many face searches' } }, 429);

    const setting = await appCtx.db.get<{ enabled: number | boolean; consent_text_version: string }>(
      `SELECT enabled, consent_text_version FROM face_search_settings WHERE event_id = $1`,
      [row.event_id],
    );
    if (!setting || !Boolean(setting.enabled)) {
      return c.json({ ok: false, error: { code: 'FACE_SEARCH_DISABLED', message: 'Face search is disabled for this album' } }, 403);
    }

    const form = await c.req.formData().catch(() => null);
    if (!form) return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Multipart form required' } }, 400);
    if (form.get('consent_accepted') !== 'true') {
      return c.json({ ok: false, error: { code: 'CONSENT_REQUIRED', message: 'Explicit consent is required' } }, 400);
    }

    const selfie = form.get('selfie');
    if (!(selfie instanceof File) || selfie.size === 0 || selfie.size > 5 * 1024 * 1024) {
      return c.json({ ok: false, error: { code: 'INVALID_SELFIE', message: 'Selfie required and must be <= 5 MB' } }, 400);
    }

    const buf = Buffer.from(await selfie.arrayBuffer());
    const detected = detectImageMime(buf);
    if (!detected || !ALLOWED_IMAGE_MIMES.has(detected)) {
      return c.json({ ok: false, error: { code: 'INVALID_IMAGE', message: 'Unsupported selfie format' } }, 415);
    }

    await indexEventUnindexedPhotos(appCtx, row.event_id, 10).catch(() => 0);

    const candidatesRows = await appCtx.db.query<{
      photo_asset_id: string;
      embedding_json: string | number[];
      bbox_json: string | number[];
    }>(
      `SELECT fir.photo_asset_id, fir.embedding_json, fir.bbox_json
       FROM face_index_records fir
       JOIN photo_assets pa ON pa.id = fir.photo_asset_id
       WHERE fir.event_id = $1 AND fir.status = 'active' AND pa.status = 'ready' AND pa.deleted_at IS NULL`,
      [row.event_id],
    );

    const candidates = candidatesRows.map((r) => ({
      photo_asset_id: r.photo_asset_id,
      embedding: (typeof r.embedding_json === 'string' ? JSON.parse(r.embedding_json) : r.embedding_json) as number[],
      bbox: (typeof r.bbox_json === 'string' ? JSON.parse(r.bbox_json) : r.bbox_json) as number[],
    }));

    const result = await appCtx.face.searchSelfie(buf, candidates, appCtx.config.faceMatchThreshold);
    const encTok = encodeURIComponent(rawToken);
    return c.json({
      ok: true,
      data: {
        disclaimer: 'Candidate visual matches only; not a verified identity assertion.',
        selfie_faces_detected: result.selfieFacesDetected,
        matches: result.matches.map((m) => ({
          photo_id: m.photo_asset_id,
          confidence: m.confidence,
          thumbnail_url: `/api/public/albums/${encTok}/media/${m.photo_asset_id}/thumbnail`,
          content_url: `/api/public/albums/${encTok}/media/${m.photo_asset_id}/content`,
          download_url: `/api/public/albums/${encTok}/media/${m.photo_asset_id}/download`,
        })),
      },
    });
  });

  app.post('/albums/:shareToken/upload', async (c) => {
    const rawToken = c.req.param('shareToken');
    const row = await access.verifyPublicAccess(c, rawToken, false);
    if (row instanceof Response) return row;
    if (!Boolean(row.upload_enabled)) {
      return c.json({ ok: false, error: { code: 'UPLOADS_DISABLED', message: 'Uploads are disabled for this album' } }, 403);
    }

    const ip = getClientIp(c);
    // Match 200-file max upload batch per minute so full guest batches aren't throttled at 30.
    const rl = appCtx.rateLimiter.check(`pub_up:${ip}:${row.event_id}`, 200, 60_000);
    if (!rl.allowed) return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many uploads' } }, 429);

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
          albumId: row.event_id,
          photographerId: row.photographer_id,
          clientUploadId: `${file.name}-${buf.length}-${sha.slice(0, 12)}-${crypto.randomUUID().slice(0, 6)}`,
          filename: file.name,
          mimeType: file.type || 'application/octet-stream',
          byteSize: buf.length,
          sha256Hash: sha,
        });
        if (!init.ok) return c.json({ ok: false, error: { code: init.code, message: init.message } }, init.status);
        const chunk = await uploads.uploadChunk({
          photographerId: row.photographer_id,
          sessionId: init.data.id,
          chunk: buf,
          startByte: 0,
          endByte: buf.length - 1,
          totalBytes: buf.length,
        });
        if (!chunk.ok) return c.json({ ok: false, error: { code: chunk.code, message: chunk.message } }, chunk.status);
        const comp = await uploads.completeSession(row.photographer_id, init.data.id);
        if (!comp.ok) return c.json({ ok: false, error: { code: comp.code, message: comp.message } }, comp.status);
        return c.json({ ok: true, data: comp.data }, 201);
      } catch (err) {
        return handleError(c, err);
      }
    }

    const parsed = publicUploadInitSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }
    try {
      const init = await uploads.initSession({
        albumId: row.event_id,
        photographerId: row.photographer_id,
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
      return handleError(c, err);
    }
  });

  app.put('/albums/:shareToken/uploads/:sessionId/chunk', async (c) => {
    const row = await access.verifyPublicAccess(c, c.req.param('shareToken'), false);
    if (row instanceof Response) return row;
    if (!Boolean(row.upload_enabled)) {
      return c.json({ ok: false, error: { code: 'UPLOADS_DISABLED', message: 'Uploads are disabled for this album' } }, 403);
    }
    const body = Buffer.from(await c.req.arrayBuffer());
    if (body.length === 0) {
      return c.json({ ok: false, error: { code: 'EMPTY_CHUNK', message: 'Chunk payload cannot be empty' } }, 400);
    }
    const range = parseContentRange(c.req.header('content-range'));
    try {
      const res = await uploads.uploadChunk({
        photographerId: row.photographer_id,
        sessionId: c.req.param('sessionId'),
        eventId: row.event_id,
        chunk: body,
        startByte: range ? range.start : 0,
        endByte: range ? range.end : body.length - 1,
        totalBytes: range ? range.total : body.length,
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
      return handleError(c, err);
    }
  });

  app.post('/albums/:shareToken/uploads/:sessionId/complete', async (c) => {
    const row = await access.verifyPublicAccess(c, c.req.param('shareToken'), false);
    if (row instanceof Response) return row;
    if (!Boolean(row.upload_enabled)) {
      return c.json({ ok: false, error: { code: 'UPLOADS_DISABLED', message: 'Uploads are disabled for this album' } }, 403);
    }
    const body = (await c.req.json().catch(() => null)) as { storage_object_id?: string } | null;
    try {
      const res = await uploads.completeSession(row.photographer_id, c.req.param('sessionId'), row.event_id, {
        storageObjectId: typeof body?.storage_object_id === 'string' ? body.storage_object_id : undefined,
      });
      if (!res.ok) return c.json({ ok: false, error: { code: res.code, message: res.message } }, res.status);
      return c.json({ ok: true, data: res.data }, 200);
    } catch (err) {
      return handleError(c, err);
    }
  });

  return app;
}
