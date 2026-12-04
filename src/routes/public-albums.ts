import crypto from 'node:crypto';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { setCookie } from 'hono/cookie';
import { z } from 'zod';
import { getClientIp, type AppContext } from '../context.ts';
import { ALLOWED_IMAGE_MIMES, detectImageMime } from '../security/magic-bytes.ts';
import { AlbumAccessService } from '../services/albums/album-access.service.ts';
import { GoogleDriveApiError } from '../services/google/drive-http.ts';
import { MediaService } from '../services/google/media.service.ts';
import { GUEST_COOKIE_NAME, isHttpsRequest } from '../services/security/encryption.service.ts';
import { hashSecret, sha256Hex, verifySecret } from '../services/security/token-hash.service.ts';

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
  if (err instanceof GoogleDriveApiError) {
    return c.json({ ok: false, error: { code: err.code, message: err.message } }, err.httpStatus as 400 | 401 | 403 | 404 | 409 | 429 | 502 | 507);
  }
  throw err;
}

export function createPublicAlbumRoutes(appCtx: AppContext): Hono {
  const app = new Hono();
  const access = new AlbumAccessService(appCtx);
  const media = new MediaService(appCtx);

  app.post('/validate-share', async (c) => {
    const ip = getClientIp(c);
    const rl = appCtx.rateLimiter.check(`pub_val:${ip}`, 30, 60_000);
    if (!rl.allowed) return c.json({ ok: false, error: { code: 'TOO_MANY_ATTEMPTS', message: 'Slow down' } }, 429);

    const parsed = validateShareSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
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
          expires_at: row.token_expires_at ?? row.event_expires_at ?? null,
          image_count: Number(counts?.image_count ?? 0),
          video_count: Number(counts?.video_count ?? 0),
          total_bytes: Number(counts?.total_bytes ?? 0),
          face_search_enabled: Boolean(fsSetting?.enabled),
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
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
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
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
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
      return await media.serveThumbnail(asset, size);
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
      return await media.serveContent(asset, c.req.header('range'));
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
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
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

  return app;
}
