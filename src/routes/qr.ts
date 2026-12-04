import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { getClientIp, writeAuditLog, type AppContext } from '../context.ts';
import { authenticateActivePhotographer } from '../middleware/auth.ts';
import { QrService } from '../services/qr/qr.service.ts';

const qrRequestSchema = z.object({
  album_id: z.string().uuid(),
  pin: z.string().min(4).max(12).optional(),
  require_otp: z.boolean().optional(),
  expires_at: z.string().datetime().optional(),
});

const qrRevokeSchema = z.object({
  album_id: z.string().uuid(),
});

export function resolveGalleryBaseUrl(c: Context, appCtx: AppContext): string {
  if (process.env.APP_BASE_URL || process.env.PUBLIC_GALLERY_BASE_URL) {
    return appCtx.config.publicGalleryBaseUrl;
  }
  const fHost = c.req.header('x-forwarded-host');
  const fProto = c.req.header('x-forwarded-proto') || 'https';
  if (fHost) return `${fProto}://${fHost}/album`;
  const origin = c.req.header('origin');
  if (origin && origin.startsWith('http')) {
    return `${origin.replace(/\/$/, '')}/album`;
  }
  return appCtx.config.publicGalleryBaseUrl;
}

export function createQrRoutes(appCtx: AppContext): Hono {
  const app = new Hono();
  const qr = new QrService(appCtx.db, appCtx.config);

  const issueForAlbum = async (c: Context, revokeExisting: boolean) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const parsed = qrRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }

    const album = await appCtx.db.get<{ id: string; access_mode: string }>(
      `SELECT id, access_mode FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [parsed.data.album_id, actor.photographerId],
    );
    if (!album) {
      return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Album not found' } }, 404);
    }
    if (album.access_mode === 'pin' && !parsed.data.pin) {
      return c.json({ ok: false, error: { code: 'PIN_REQUIRED', message: 'PIN is required for pin access mode' } }, 400);
    }

    const baseUrl = resolveGalleryBaseUrl(c, appCtx);
    if (!revokeExisting) {
      const existing = await qr.getOwnerShareInfo(album.id, baseUrl);
      if (existing.share_status === 'active' && existing.qr_url && !parsed.data.pin && !parsed.data.expires_at) {
        return c.json({ ok: true, data: existing }, 200);
      }
    }

    const issued = await qr.issueShareToken({
      albumId: album.id,
      actorProfileId: actor.profileId,
      pin: parsed.data.pin,
      requireOtp: parsed.data.require_otp,
      expiresAt: parsed.data.expires_at,
      revokeExisting,
      galleryBaseUrl: baseUrl,
    });

    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'photographer',
      action: revokeExisting ? 'photographer.qr.regenerate' : 'photographer.qr.generate',
      resourceType: 'event',
      resourceId: album.id,
      ip: getClientIp(c),
    });

    return c.json({ ok: true, data: issued }, 201);
  };

  app.post('/generate', (c) => issueForAlbum(c, false));
  app.post('/regenerate', (c) => issueForAlbum(c, true));

  app.post('/revoke', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const parsed = qrRevokeSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: { code: 'VALIDATION_ERROR', message: parsed.error.message } }, 400);
    }

    const album = await appCtx.db.get<{ id: string }>(
      `SELECT id FROM events WHERE id = $1 AND photographer_id = $2 AND deleted_at IS NULL`,
      [parsed.data.album_id, actor.photographerId],
    );
    if (!album) {
      return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Album not found' } }, 404);
    }

    const revokedCount = await qr.revokeAll(album.id);
    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'photographer',
      action: 'photographer.qr.revoke',
      resourceType: 'event',
      resourceId: album.id,
      metadata: { revoked_count: revokedCount },
      ip: getClientIp(c),
    });
    return c.json({ ok: true, data: { revoked_count: revokedCount } });
  });

  return app;
}
