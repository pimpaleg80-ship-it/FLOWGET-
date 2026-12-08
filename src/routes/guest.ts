import crypto from 'node:crypto';
import fs from 'node:fs';
import { Hono } from 'hono';
import { setCookie } from 'hono/cookie';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { getClientIp, type AppContext } from '../context.ts';
import { authenticateGuestSession } from '../middleware/auth.ts';
import { ALLOWED_IMAGE_MIMES, detectImageMime } from '../security/magic-bytes.ts';
import { AlbumAccessService } from '../services/albums/album-access.service.ts';
import { indexEventUnindexedPhotos } from '../services/face/face-index.service.ts';
import { MediaService } from '../services/google/media.service.ts';
import { GUEST_COOKIE_NAME, isHttpsRequest } from '../services/security/encryption.service.ts';
import { hashSecret, sha256Hex, verifySecret } from '../services/security/token-hash.service.ts';

const validateQrSchema = z.object({
  token: z.string().min(10),
  pin: z.string().min(4).max(12).optional(),
});

const otpRequestSchema = z.object({
  token: z.string().min(10),
  contact: z.string().min(3).max(160),
});

const otpVerifySchema = z.object({
  challenge_id: z.string().uuid(),
  code: z.string().regex(/^\d{6}$/),
});

const zipRequestSchema = z.object({
  photo_ids: z.array(z.string().uuid()).max(200).optional(),
});

export function createGuestRoutes(appCtx: AppContext): Hono {
  const app = new Hono();
  const access = new AlbumAccessService(appCtx);
  const media = new MediaService(appCtx);

  app.post('/qr/validate', async (c) => {
    const ip = getClientIp(c);
    const rl = appCtx.rateLimiter.check(`qr_validate:${ip}`, 30, 60_000);
    if (!rl.allowed) return c.json({ ok: false, error: { code: 'TOO_MANY_ATTEMPTS', message: 'Slow down' } }, 429);

    const parsed = validateQrSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }

    const row = await access.lookupShareToken(parsed.data.token);
    if (row instanceof Response) return row;

    if (row.access_mode === 'pin' || row.pin_hash) {
      if (!parsed.data.pin) {
        return c.json({ ok: true, data: { status: 'pin_required', event_name: row.event_name } });
      }
      if (!verifySecret(parsed.data.pin, row.pin_hash)) {
        return c.json({ ok: false, error: { code: 'INVALID_PIN', message: 'Incorrect gallery PIN' } }, 401);
      }
    }

    if (row.access_mode === 'otp' || Boolean(row.require_otp)) {
      return c.json({ ok: true, data: { status: 'otp_required', event_name: row.event_name } });
    }

    const session = access.issueGuestJwt(row);
    setCookie(c, GUEST_COOKIE_NAME, session.guest_session_jwt, {
      httpOnly: true,
      secure: isHttpsRequest(c, appCtx.config),
      sameSite: 'Lax',
      path: '/',
      maxAge: 60 * 60 * 2,
    });
    return c.json({
      ok: true,
      data: {
        status: 'authorized',
        ...session,
        event: {
          id: row.event_id,
          name: row.event_name,
          event_type: row.event_type,
          event_date: row.event_date,
          location: row.location,
          description: row.description,
          downloads_enabled: Boolean(row.downloads_enabled ?? true),
        },
      },
    });
  });

  app.post('/qr/otp/request', async (c) => {
    const ip = getClientIp(c);
    const rl = appCtx.rateLimiter.check(`otp_req:${ip}`, 5, 60_000);
    if (!rl.allowed) return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many OTP requests' } }, 429);

    const parsed = otpRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }

    const row = await access.lookupShareToken(parsed.data.token);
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

  app.post('/qr/otp/verify', async (c) => {
    const parsed = otpVerifySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }

    const ch = await appCtx.db.get<{
      id: string;
      access_token_id: string;
      otp_hash: string;
      attempts: number;
      expires_at: string;
      verified_at: string | null;
    }>(`SELECT * FROM guest_otp_challenges WHERE id = $1`, [parsed.data.challenge_id]);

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

    const tokenRow = await appCtx.db.get<Parameters<AlbumAccessService['issueGuestJwt']>[0]>(
      `SELECT t.id AS token_id, t.event_id, e.photographer_id, t.pin_hash, t.require_otp, t.token_version,
              t.expires_at AS token_expires_at, t.revoked_at,
              e.name AS event_name, e.event_type, e.event_date, e.location, e.description, e.cover_file_id,
              e.access_mode, e.status AS event_status, e.downloads_enabled,
              e.expires_at AS event_expires_at, e.deleted_at,
              ph.status AS photographer_status
       FROM event_access_tokens t
       JOIN events e ON e.id = t.event_id
       JOIN photographers ph ON ph.id = e.photographer_id
       WHERE t.id = $1`,
      [ch.access_token_id],
    );
    if (
      !tokenRow ||
      tokenRow.revoked_at ||
      (tokenRow.event_status !== 'published' && tokenRow.event_status !== 'active')
    ) {
      return c.json({ ok: false, error: { code: 'GALLERY_UNAVAILABLE', message: 'Gallery unavailable' } }, 403);
    }

    const session = access.issueGuestJwt(tokenRow);
    setCookie(c, GUEST_COOKIE_NAME, session.guest_session_jwt, {
      httpOnly: true,
      secure: isHttpsRequest(c, appCtx.config),
      sameSite: 'Lax',
      path: '/',
      maxAge: 60 * 60 * 2,
    });
    return c.json({ ok: true, data: { status: 'authorized', ...session } });
  });

  app.get('/gallery', async (c) => {
    const guest = await authenticateGuestSession(c, appCtx);
    if (guest instanceof Response) return guest;

    const event = await appCtx.db.get(
      `SELECT id, name, event_type, event_date, location, description, downloads_enabled, expires_at, published_at
       FROM events WHERE id = $1`,
      [guest.eventId],
    );
    const fsSetting = await appCtx.db.get<{ enabled: number | boolean }>(
      `SELECT enabled FROM face_search_settings WHERE event_id = $1`,
      [guest.eventId],
    );
    const photos = await appCtx.db.query<{
      id: string;
      original_filename: string;
      mime_type: string;
      media_type: string;
      byte_size: number;
      width: number | null;
      height: number | null;
      video_duration_ms: number | null;
      captured_at: string | null;
      created_at: string;
    }>(
      `SELECT id, original_filename, mime_type, media_type, byte_size, width, height, video_duration_ms, captured_at, created_at
       FROM photo_assets
       WHERE event_id = $1 AND status = 'ready' AND deleted_at IS NULL
       ORDER BY created_at ASC`,
      [guest.eventId],
    );

    return c.json({
      ok: true,
      data: {
        event,
        face_search_enabled: Boolean(fsSetting?.enabled),
        photos: photos.map((p) => ({
          id: p.id,
          file_name: p.original_filename,
          mime_type: p.mime_type,
          media_type: p.media_type,
          byte_size: Number(p.byte_size),
          width: p.width,
          height: p.height,
          video_duration_ms: p.video_duration_ms !== null ? Number(p.video_duration_ms) : null,
          captured_at: p.captured_at,
          thumb_url: `/api/v1/guest/gallery/photos/${p.id}/preview?size=thumb`,
          preview_url: `/api/v1/guest/gallery/photos/${p.id}/preview?size=medium`,
          download_url: `/api/v1/guest/gallery/photos/${p.id}/download`,
        })),
      },
    });
  });

  app.get('/gallery/photos/:photoId/preview', async (c) => {
    const guest = await authenticateGuestSession(c, appCtx);
    if (guest instanceof Response) return guest;
    const asset = await media.getOwnedAsset(guest.eventId, c.req.param('photoId'));
    if (!asset) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Photo not found' } }, 404);
    const size = c.req.query('size') === 'medium' ? 'medium' : 'thumb';
    return media.serveThumbnail(asset, size);
  });

  app.get('/gallery/photos/:photoId/download', async (c) => {
    const guest = await authenticateGuestSession(c, appCtx);
    if (guest instanceof Response) return guest;

    const event = await appCtx.db.get<{ downloads_enabled: number | boolean }>(
      `SELECT downloads_enabled FROM events WHERE id = $1`,
      [guest.eventId],
    );
    if (event && event.downloads_enabled !== undefined && !Boolean(event.downloads_enabled)) {
      return c.json({ ok: false, error: { code: 'DOWNLOADS_DISABLED', message: 'Downloads are disabled' } }, 403);
    }

    const ip = getClientIp(c);
    const rl = appCtx.rateLimiter.check(`dl:${ip}:${guest.eventId}`, 60, 60_000);
    if (!rl.allowed) return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Download rate limit exceeded' } }, 429);

    const asset = await media.getOwnedAsset(guest.eventId, c.req.param('photoId'));
    if (!asset) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Photo not found' } }, 404);
    return media.serveDownload(asset, { eventId: guest.eventId, tokenId: guest.tokenId, clientIp: ip });
  });

  app.post('/gallery/downloads/zip', async (c) => {
    const guest = await authenticateGuestSession(c, appCtx);
    if (guest instanceof Response) return guest;

    const event = await appCtx.db.get<{ downloads_enabled: number | boolean }>(
      `SELECT downloads_enabled FROM events WHERE id = $1`,
      [guest.eventId],
    );
    if (event && event.downloads_enabled !== undefined && !Boolean(event.downloads_enabled)) {
      return c.json({ ok: false, error: { code: 'DOWNLOADS_DISABLED', message: 'Downloads are disabled' } }, 403);
    }

    const ip = getClientIp(c);
    const rl = appCtx.rateLimiter.check(`zip:${ip}:${guest.eventId}`, 5, 60_000);
    if (!rl.allowed) return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many bulk ZIP requests' } }, 429);

    const parsed = zipRequestSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }

    const res = await media.streamZipDownload(
      guest.eventId,
      parsed.data.photo_ids,
      { tokenId: guest.tokenId, clientIp: ip },
      true,
    );
    if (res instanceof Response) return res;
    return c.json({ ok: false, error: { code: res.code, message: res.error } }, res.status);
  });

  app.get('/gallery/downloads/zip/:jobId', async (c) => {
    const guest = await authenticateGuestSession(c, appCtx);
    if (guest instanceof Response) return guest;
    const job = await appCtx.db.get<{ id: string; status: string; result_json: string | null; last_error: string | null }>(
      `SELECT id, status, result_json, last_error FROM processing_jobs WHERE id = $1 AND event_id = $2 AND job_type = 'zip_export'`,
      [c.req.param('jobId'), guest.eventId],
    );
    if (!job) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'ZIP job not found' } }, 404);
    if (job.status !== 'succeeded' || !job.result_json) {
      return c.json({ ok: true, data: { job_id: job.id, status: job.status, error: job.last_error } });
    }
    const result = (typeof job.result_json === 'string' ? JSON.parse(job.result_json) : job.result_json) as {
      zipPath: string;
    };
    if (!fs.existsSync(result.zipPath)) {
      return c.json({ ok: false, error: { code: 'ZIP_EXPIRED', message: 'Export expired' } }, 410);
    }
    const stream = fs.createReadStream(result.zipPath);
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: 200,
      headers: {
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename="event-${guest.eventId.slice(0, 8)}.zip"`,
        'x-content-type-options': 'nosniff',
      },
    });
  });

  app.post('/gallery/face-search', async (c) => {
    const guest = await authenticateGuestSession(c, appCtx);
    if (guest instanceof Response) return guest;

    const ip = getClientIp(c);
    const rl = appCtx.rateLimiter.check(`face:${ip}:${guest.eventId}`, 10, 60_000);
    if (!rl.allowed) return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many face searches' } }, 429);

    const setting = await appCtx.db.get<{ enabled: number | boolean; consent_text_version: string }>(
      `SELECT enabled, consent_text_version FROM face_search_settings WHERE event_id = $1`,
      [guest.eventId],
    );
    if (!setting || !Boolean(setting.enabled)) {
      return c.json({ ok: false, error: { code: 'FACE_SEARCH_DISABLED', message: 'Face search is disabled for this event' } }, 403);
    }

    const form = await c.req.formData().catch(() => null);
    if (!form) return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Multipart form required' } }, 400);
    if (form.get('consent_accepted') !== 'true') {
      return c.json({ ok: false, error: { code: 'CONSENT_REQUIRED', message: 'Explicit consent is required' } }, 400);
    }
    const consentVer = form.get('consent_version');
    if (typeof consentVer === 'string' && consentVer !== setting.consent_text_version) {
      return c.json({ ok: false, error: { code: 'CONSENT_VERSION_MISMATCH', message: 'Outdated consent version' } }, 400);
    }

    const selfie = form.get('selfie');
    if (!(selfie instanceof File) || selfie.size === 0 || selfie.size > 5 * 1024 * 1024) {
      return c.json({ ok: false, error: { code: 'INVALID_SELFIE', message: 'Selfie required and must be <= 5 MB' } }, 400);
    }

    const buf = Buffer.from(await selfie.arrayBuffer());
    const detected = detectImageMime(buf);
    if (!detected || !ALLOWED_IMAGE_MIMES.has(detected)) {
      return c.json({ ok: false, error: { code: 'INVALID_IMAGE', message: 'Unsupported selfie image format' } }, 415);
    }

    await indexEventUnindexedPhotos(appCtx, guest.eventId, 10).catch(() => 0);

    const rows = await appCtx.db.query<{
      photo_asset_id: string;
      embedding_json: string | number[];
      bbox_json: string | number[];
    }>(
      `SELECT fir.photo_asset_id, fir.embedding_json, fir.bbox_json
       FROM face_index_records fir
       JOIN photo_assets pa ON pa.id = fir.photo_asset_id
       WHERE fir.event_id = $1 AND fir.status = 'active' AND pa.status = 'ready' AND pa.deleted_at IS NULL`,
      [guest.eventId],
    );

    const candidates = rows.map((r) => ({
      photo_asset_id: r.photo_asset_id,
      embedding: (typeof r.embedding_json === 'string' ? JSON.parse(r.embedding_json) : r.embedding_json) as number[],
      bbox: (typeof r.bbox_json === 'string' ? JSON.parse(r.bbox_json) : r.bbox_json) as number[],
    }));

    const result = await appCtx.face.searchSelfie(buf, candidates, appCtx.config.faceMatchThreshold);
    return c.json({
      ok: true,
      data: {
        disclaimer: 'Candidate visual matches only; not a verified identity assertion.',
        selfie_faces_detected: result.selfieFacesDetected,
        matches: result.matches.map((m) => ({
          photo_id: m.photo_asset_id,
          confidence: m.confidence,
          thumb_url: `/api/v1/guest/gallery/photos/${m.photo_asset_id}/preview?size=thumb`,
          preview_url: `/api/v1/guest/gallery/photos/${m.photo_asset_id}/preview?size=medium`,
          download_url: `/api/v1/guest/gallery/photos/${m.photo_asset_id}/download`,
        })),
      },
    });
  });

  return app;
}
