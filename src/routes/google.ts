import type { Context } from 'hono';
import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { getClientIp, writeAuditLog, type AppContext } from '../context.ts';
import { authenticateActivePhotographer } from '../middleware/auth.ts';
import { GoogleDriveApiError } from '../services/google/drive-http.ts';
import { AlbumService } from '../services/albums/album.service.ts';
import { GoogleAccountService } from '../services/google/account.service.ts';
import { GoogleDriveService } from '../services/google/drive.service.ts';
import { GoogleOAuthService } from '../services/google/oauth.service.ts';
import { GoogleTokenService } from '../services/google/token.service.ts';
import {
  isHttpsRequest,
  OAUTH_STATE_COOKIE_NAME,
  readAuthCookie,
} from '../services/security/encryption.service.ts';
import { sanitizeUserErrorMessage, validationErrorResponse } from './http-errors.ts';

const verifyFolderSchema = z.object({
  folder_id: z.string().min(4).max(256),
});

function extractDriveFolderId(raw: string): string {
  const trimmed = raw.trim();
  const urlMatch = /\/folders\/([a-zA-Z0-9_-]+)/.exec(trimmed) ?? /[?&]id=([a-zA-Z0-9_-]+)/.exec(trimmed);
  return urlMatch ? urlMatch[1] : trimmed;
}

function getGoogleServices(appCtx: AppContext) {
  if (appCtx.gdrive) {
    return {
      oauth: appCtx.gdrive.oauth,
      tokens: appCtx.gdrive.tokens,
      drive: appCtx.gdrive.drive,
      account: appCtx.gdrive.account,
    };
  }
  const tokens = new GoogleTokenService(appCtx.db, appCtx.config);
  const oauth = new GoogleOAuthService(appCtx.db, appCtx.config);
  const drive = new GoogleDriveService(appCtx.db, tokens);
  const account = new GoogleAccountService(appCtx.db, appCtx.config, oauth, tokens, drive);
  return { oauth, tokens, drive, account };
}

function wantsHtmlRedirect(c: Context): boolean {
  if (c.req.query('format') === 'json') return false;
  const accept = c.req.header('accept') ?? '';
  return accept.includes('text/html');
}

export function createGoogleRoutes(appCtx: AppContext): Hono {
  const app = new Hono();

  app.get('/connect', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const { oauth } = getGoogleServices(appCtx);
    if (!oauth.isConfigured()) {
      if (c.req.query('redirect') === 'true') {
        return c.redirect('/studio?drive_error=not_configured', 302);
      }
      return c.json(
        {
          ok: false,
          error: {
            code: 'GOOGLE_OAUTH_NOT_CONFIGURED',
            message: 'Google Drive connection is currently unavailable. Please contact support.',
          },
        },
        503,
      );
    }

    const returnTo = c.req.query('return_to') || '/studio';
    const safeReturnTo = returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/studio';
    const { authUrl, nonceHash } = await oauth.createAuthorizationUrl(actor.photographerId, {
      returnTo: safeReturnTo,
    });

    setCookie(c, OAUTH_STATE_COOKIE_NAME, nonceHash, {
      httpOnly: true,
      secure: isHttpsRequest(c, appCtx.config),
      sameSite: 'Lax',
      path: '/',
      maxAge: 600,
    });

    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'photographer',
      action: 'google.oauth.start',
      resourceType: 'google_drive_connection',
      resourceId: actor.photographerId,
      ip: getClientIp(c),
    });

    if (c.req.query('redirect') === 'true') {
      return c.redirect(authUrl, 302);
    }
    return c.json({ ok: true, data: { auth_url: authUrl } });
  });

  app.get('/callback', async (c) => {
    const { oauth, account } = getGoogleServices(appCtx);
    const oauthErr = c.req.query('error');
    const code = c.req.query('code');
    const state = c.req.query('state');
    const cookieNonce = readAuthCookie(c, OAUTH_STATE_COOKIE_NAME);
    deleteCookie(c, OAUTH_STATE_COOKIE_NAME, { path: '/' });

    if (oauthErr) {
      if (wantsHtmlRedirect(c)) {
        return c.redirect(`/studio?drive_error=${encodeURIComponent(oauthErr)}`, 302);
      }
      return c.json({ ok: false, error: { code: 'OAUTH_DENIED', message: 'Google Drive connection was cancelled.' } }, 400);
    }

    if (!code || !state) {
      if (wantsHtmlRedirect(c)) {
        return c.redirect('/studio?drive_error=missing_code_or_state', 302);
      }
      return c.json({ ok: false, error: { code: 'INVALID_CALLBACK', message: 'Could not complete Google Drive connection. Please try again.' } }, 400);
    }

    try {
      const { photographerId, returnTo } = await oauth.verifyAndConsumeState(state, cookieNonce);
      const res = await account.completeConnection(photographerId, code);

      // Initialize Drive folders & safely relocate unambiguous root files for albums created prior to OAuth.
      await new AlbumService(appCtx).reconcilePhotographerFolderlessAlbums(photographerId).catch(() => null);

      await appCtx.db.run(
        `UPDATE event_cleanup_jobs
         SET status = 'retry_scheduled', next_retry_at = $1, last_error = NULL, updated_at = $1
         WHERE photographer_id = $2 AND status = 'reconnect_required'`,
        [new Date().toISOString(), photographerId],
      ).catch(() => null);

      await writeAuditLog(appCtx, {
        actorRole: 'photographer',
        action: 'google.oauth.connected',
        resourceType: 'google_drive_connection',
        resourceId: photographerId,
        metadata: { email: res.email, rootFolderId: res.rootFolderId },
        ip: getClientIp(c),
      });

      if (wantsHtmlRedirect(c)) {
        const sep = returnTo.includes('?') ? '&' : '?';
        return c.redirect(`${returnTo}${sep}drive=connected`, 302);
      }
      return c.json({ ok: true, data: { status: 'connected', ...res } });
    } catch (err) {
      if (!(err instanceof GoogleDriveApiError)) console.error('[google/callback] error:', err);
      const codeStr = err instanceof GoogleDriveApiError ? err.code : 'OAUTH_FAILED';
      const msg =
        err instanceof GoogleDriveApiError
          ? err.message
          : sanitizeUserErrorMessage(err, 'Could not connect Google Drive. Please try again.');
      const status = err instanceof GoogleDriveApiError ? (err.httpStatus as 400 | 401 | 502) : 400;
      if (wantsHtmlRedirect(c)) {
        return c.redirect(`/studio?drive_error=${encodeURIComponent(codeStr)}`, 302);
      }
      return c.json({ ok: false, error: { code: codeStr, message: msg } }, status);
    }
  });

  app.get('/status', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const { account } = getGoogleServices(appCtx);
    const verifyRemote = c.req.query('verify') !== 'false';
    const status = await account.getStatus(actor.photographerId, verifyRemote);
    return c.json({ ok: true, data: status });
  });

  app.post('/disconnect', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const { account } = getGoogleServices(appCtx);
    await account.disconnect(actor.photographerId);
    await writeAuditLog(appCtx, {
      actorProfileId: actor.profileId,
      actorRole: 'photographer',
      action: 'google.oauth.disconnect',
      resourceType: 'google_drive_connection',
      resourceId: actor.photographerId,
      ip: getClientIp(c),
    });
    return c.json({ ok: true, data: { status: 'disconnected' } });
  });

  app.get('/folders', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const { drive, oauth } = getGoogleServices(appCtx);
    if (!oauth.isConfigured()) {
      return c.json({ ok: true, data: { items: [] } });
    }
    try {
      const parentId = c.req.query('parent_id') || undefined;
      const items = await drive.listAuthorizedFolders(actor.photographerId, parentId);
      return c.json({ ok: true, data: { items } });
    } catch (err) {
      if (!(err instanceof GoogleDriveApiError)) console.error('[google/folders] error:', err);
      const codeStr = err instanceof GoogleDriveApiError ? err.code : 'DRIVE_ERROR';
      const msg =
        err instanceof GoogleDriveApiError
          ? err.message
          : sanitizeUserErrorMessage(err, 'Could not load your Google Drive folders. Please try again.');
      const status = err instanceof GoogleDriveApiError ? (err.httpStatus as 401 | 403 | 409 | 502) : 502;
      return c.json({ ok: false, error: { code: codeStr, message: msg } }, status);
    }
  });

  app.post('/folders/verify', async (c) => {
    const actor = await authenticateActivePhotographer(c, appCtx);
    if (actor instanceof Response) return actor;

    const parsed = verifyFolderSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }

    const { drive } = getGoogleServices(appCtx);
    try {
      const folder = await drive.verifyExistingFolder(actor.photographerId, extractDriveFolderId(parsed.data.folder_id));
      return c.json({ ok: true, data: { folder } });
    } catch (err) {
      if (!(err instanceof GoogleDriveApiError)) console.error('[google/folders/verify] error:', err);
      const codeStr = err instanceof GoogleDriveApiError ? err.code : 'DRIVE_ERROR';
      const msg =
        err instanceof GoogleDriveApiError
          ? err.message
          : sanitizeUserErrorMessage(err, 'Could not verify the selected Google Drive folder.');
      const status = err instanceof GoogleDriveApiError ? (err.httpStatus as 400 | 401 | 403 | 404 | 409 | 502) : 400;
      return c.json({ ok: false, error: { code: codeStr, message: msg } }, status);
    }
  });

  return app;
}
