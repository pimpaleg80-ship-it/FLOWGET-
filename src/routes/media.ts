import type { Context } from 'hono';
import { Hono } from 'hono';
import type { AppContext } from '../context.ts';
import { authenticateActivePhotographer } from '../middleware/auth.ts';
import { AlbumAccessService } from '../services/albums/album-access.service.ts';
import { GoogleDriveApiError } from '../services/google/drive-http.ts';
import { MediaService, type MediaAssetRow } from '../services/google/media.service.ts';

interface AssetWithEvent extends MediaAssetRow {
  event_status: string;
  event_access_mode: string;
  event_expires_at: string | null;
  event_expiry_at?: string | null;
  event_cleanup_status?: string | null;
  event_deleted_at: string | null;
  photographer_status: string;
}

async function resolveAccessibleAsset(
  c: Context,
  appCtx: AppContext,
  fileId: string,
): Promise<MediaAssetRow | Response> {
  const row = await appCtx.db.get<AssetWithEvent>(
    `SELECT pa.*,
            e.status AS event_status,
            e.access_mode AS event_access_mode,
            e.expires_at AS event_expires_at,
            e.event_expiry_at AS event_expiry_at,
            e.cleanup_status AS event_cleanup_status,
            e.deleted_at AS event_deleted_at,
            ph.status AS photographer_status
     FROM photo_assets pa
     JOIN events e ON e.id = pa.event_id
     JOIN photographers ph ON ph.id = e.photographer_id
     WHERE (CAST(pa.id AS TEXT) = $1 OR pa.storage_object_id = $1)
       AND pa.deleted_at IS NULL
       AND pa.status != 'deleted'
     LIMIT 1`,
    [fileId],
  );

  if (!row || row.event_deleted_at) {
    return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Media not found' } }, 404);
  }

  const notExpired =
    row.event_status !== 'expired' &&
    (!row.event_expires_at || Date.parse(row.event_expires_at) > Date.now()) &&
    (!row.event_expiry_at || Date.parse(row.event_expiry_at) > Date.now()) &&
    (!row.event_cleanup_status || row.event_cleanup_status === 'none');
  const isPublicLive =
    row.event_access_mode === 'public' &&
    (row.event_status === 'published' || row.event_status === 'active') &&
    row.photographer_status === 'active' &&
    notExpired &&
    row.status === 'ready';

  if (isPublicLive) {
    return row;
  }

  const shareToken = c.req.query('share');
  if (shareToken) {
    const check = await new AlbumAccessService(appCtx).verifyPublicAccess(c, shareToken, false);
    if (!(check instanceof Response) && check.event_id === row.event_id && row.status === 'ready') {
      return row;
    }
  }

  const actor = await authenticateActivePhotographer(c, appCtx);
  if (!(actor instanceof Response)) {
    const isMember =
      actor.photographerId === row.photographer_id ||
      Boolean(
        await appCtx.db.get<{ id: string }>(
          `SELECT id FROM event_members WHERE event_id = $1 AND photographer_id = $2`,
          [row.event_id, actor.photographerId],
        ),
      );
    if (isMember) return row;
  }

  return c.json({ ok: false, error: { code: 'FORBIDDEN', message: 'Album access denied' } }, 403);
}

function handleMediaError(c: Context, err: unknown) {
  if (err instanceof GoogleDriveApiError) {
    return c.json(
      { ok: false, error: { code: err.code, message: err.message } },
      err.httpStatus as 400 | 401 | 403 | 404 | 409 | 429 | 502 | 507,
    );
  }
  throw err;
}

export function createMediaRoutes(appCtx: AppContext): Hono {
  const app = new Hono();
  const media = new MediaService(appCtx);

  app.get('/:fileId', async (c) => {
    const asset = await resolveAccessibleAsset(c, appCtx, c.req.param('fileId'));
    if (asset instanceof Response) return asset;
    try {
      return await media.serveContent(asset, c.req.header('range'), c.req.header('if-none-match'));
    } catch (err) {
      return handleMediaError(c, err);
    }
  });

  app.get('/:fileId/thumbnail', async (c) => {
    const asset = await resolveAccessibleAsset(c, appCtx, c.req.param('fileId'));
    if (asset instanceof Response) return asset;
    try {
      const q = c.req.query('size');
      const size = q === 'large' ? 'large' : q === 'medium' ? 'medium' : 'thumb';
      return await media.serveThumbnail(asset, size, c.req.header('if-none-match'));
    } catch (err) {
      return handleMediaError(c, err);
    }
  });

  app.get('/:fileId/preview', async (c) => {
    const asset = await resolveAccessibleAsset(c, appCtx, c.req.param('fileId'));
    if (asset instanceof Response) return asset;
    try {
      return await media.serveThumbnail(asset, 'medium', c.req.header('if-none-match'));
    } catch (err) {
      return handleMediaError(c, err);
    }
  });

  app.get('/:fileId/large-preview', async (c) => {
    const asset = await resolveAccessibleAsset(c, appCtx, c.req.param('fileId'));
    if (asset instanceof Response) return asset;
    try {
      return await media.serveThumbnail(asset, 'large', c.req.header('if-none-match'));
    } catch (err) {
      return handleMediaError(c, err);
    }
  });

  app.get('/:fileId/original', async (c) => {
    const asset = await resolveAccessibleAsset(c, appCtx, c.req.param('fileId'));
    if (asset instanceof Response) return asset;
    try {
      return await media.serveContent(asset, c.req.header('range'), c.req.header('if-none-match'));
    } catch (err) {
      return handleMediaError(c, err);
    }
  });

  return app;
}
