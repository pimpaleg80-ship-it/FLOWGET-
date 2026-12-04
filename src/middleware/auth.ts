import type { Context } from 'hono';
import type { AppContext } from '../context.ts';
import { verifyJwt } from '../security/crypto.ts';
import {
  GUEST_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  readAuthCookie,
} from '../services/security/encryption.service.ts';

export interface AdminActor {
  profileId: string;
  email: string;
  role: 'admin';
  isSuperadmin: boolean;
}

export interface PhotographerActor {
  profileId: string;
  email: string;
  role: 'photographer';
  photographerId: string;
  displayName: string;
  status: string;
}

export interface GuestActor {
  eventId: string;
  tokenId: string;
  tokenVersion: number;
}

function bearerFromHeaderOnly(c: Context): string | null {
  const auth = c.req.header('authorization') ?? '';
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  return auth.slice(7).trim() || null;
}

function bearerFromHeader(c: Context): string | null {
  return bearerFromHeaderOnly(c) ?? readAuthCookie(c, SESSION_COOKIE_NAME);
}

export { REFRESH_COOKIE_NAME };

export async function authenticateAdmin(c: Context, appCtx: AppContext): Promise<AdminActor | Response> {
  const token = bearerFromHeader(c);
  if (!token) return c.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Missing bearer token' } }, 401);

  const verified = await appCtx.auth.verifyBearerToken(token);
  if (!verified) {
    return c.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Invalid or expired token' } }, 401);
  }

  const profile = await appCtx.db.get<{
    id: string;
    email: string;
    role: string;
    is_superadmin?: number | boolean;
  }>(
    `SELECT id, email, role, is_superadmin FROM profiles WHERE id = $1`,
    [verified.profileId],
  );
  if (!profile || profile.role !== 'admin') {
    return c.json({ ok: false, error: { code: 'FORBIDDEN', message: 'Admin privileges required' } }, 403);
  }
  return {
    profileId: profile.id,
    email: profile.email,
    role: 'admin',
    isSuperadmin: Boolean(profile.is_superadmin),
  };
}

export async function authenticateSuperAdmin(c: Context, appCtx: AppContext): Promise<AdminActor | Response> {
  const actor = await authenticateAdmin(c, appCtx);
  if (actor instanceof Response) return actor;
  if (!actor.isSuperadmin) {
    return c.json(
      { ok: false, error: { code: 'SUPERADMIN_REQUIRED', message: 'Superadmin privileges required for payment settings' } },
      403,
    );
  }
  return actor;
}

export async function authenticateActivePhotographer(
  c: Context,
  appCtx: AppContext,
): Promise<PhotographerActor | Response> {
  const token = bearerFromHeader(c);
  if (!token) return c.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Missing bearer token' } }, 401);

  const verified = await appCtx.auth.verifyBearerToken(token);
  if (!verified) {
    return c.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Invalid or expired token' } }, 401);
  }

  const row = await appCtx.db.get<{
    profile_id: string;
    email: string;
    role: string;
    photographer_id: string;
    display_name: string;
    status: string;
  }>(
    `SELECT pr.id AS profile_id, pr.email, pr.role, ph.id AS photographer_id, ph.display_name, ph.status
     FROM profiles pr
     JOIN photographers ph ON ph.profile_id = pr.id
     WHERE pr.id = $1`,
    [verified.profileId],
  );

  if (!row || row.role !== 'photographer') {
    return c.json({ ok: false, error: { code: 'FORBIDDEN', message: 'Photographer account required' } }, 403);
  }
  if (row.status !== 'active') {
    return c.json(
      { ok: false, error: { code: 'ACCOUNT_NOT_ACTIVE', message: `Photographer status is ${row.status}` } },
      403,
    );
  }

  return {
    profileId: row.profile_id,
    email: row.email,
    role: 'photographer',
    photographerId: row.photographer_id,
    displayName: row.display_name,
    status: row.status,
  };
}

export async function authenticateGuestSession(c: Context, appCtx: AppContext): Promise<GuestActor | Response> {
  const token = bearerFromHeaderOnly(c) ?? readAuthCookie(c, GUEST_COOKIE_NAME) ?? c.req.query('session') ?? null;
  if (!token) {
    return c.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Missing guest session token' } }, 401);
  }

  const claims = verifyJwt<{ typ?: string; eventId?: string; tokenId?: string; tokenVersion?: number }>(
    token,
    appCtx.config.guestJwtSecret,
  );
  if (!claims || claims.typ !== 'guest' || !claims.eventId || !claims.tokenId) {
    return c.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Invalid or expired guest session' } }, 401);
  }

  const row = await appCtx.db.get<{
    event_status: string;
    access_mode: string;
    event_expires_at: string | null;
    event_deleted_at: string | null;
    photographer_status: string;
    token_revoked_at: string | null;
    token_expires_at: string | null;
    token_version: number;
  }>(
    `SELECT e.status AS event_status, e.access_mode, e.expires_at AS event_expires_at,
            e.deleted_at AS event_deleted_at, ph.status AS photographer_status,
            t.revoked_at AS token_revoked_at, t.expires_at AS token_expires_at, t.token_version
     FROM event_access_tokens t
     JOIN events e ON e.id = t.event_id
     JOIN photographers ph ON ph.id = e.photographer_id
     WHERE t.id = $1 AND e.id = $2`,
    [claims.tokenId, claims.eventId],
  );

  if (
    !row ||
    row.event_deleted_at ||
    (row.event_status !== 'published' && row.event_status !== 'active') ||
    row.access_mode === 'private'
  ) {
    return c.json({ ok: false, error: { code: 'GALLERY_UNAVAILABLE', message: 'Gallery is not active' } }, 403);
  }
  if (row.photographer_status !== 'active') {
    return c.json({ ok: false, error: { code: 'GALLERY_UNAVAILABLE', message: 'Photographer is inactive' } }, 403);
  }
  const now = Date.now();
  if (row.token_revoked_at || row.token_version !== claims.tokenVersion) {
    return c.json({ ok: false, error: { code: 'TOKEN_REVOKED', message: 'QR access was revoked' } }, 410);
  }
  if (
    (row.token_expires_at && Date.parse(row.token_expires_at) <= now) ||
    (row.event_expires_at && Date.parse(row.event_expires_at) <= now)
  ) {
    return c.json({ ok: false, error: { code: 'TOKEN_EXPIRED', message: 'Gallery access expired' } }, 410);
  }

  return {
    eventId: claims.eventId,
    tokenId: claims.tokenId,
    tokenVersion: claims.tokenVersion,
  };
}
