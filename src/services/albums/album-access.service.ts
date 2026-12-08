import type { Context } from 'hono';
import type { AppContext } from '../../context.ts';
import { GUEST_COOKIE_NAME, readAuthCookie } from '../security/encryption.service.ts';
import { sha256Hex, signJwt, verifyJwt } from '../security/token-hash.service.ts';

export interface ShareTokenRow {
  token_id: string;
  event_id: string;
  photographer_id: string;
  pin_hash: string | null;
  require_otp: number | boolean;
  token_version: number;
  token_expires_at: string | null;
  revoked_at: string | null;
  event_name: string;
  event_type: string;
  event_date: string;
  location: string | null;
  description: string | null;
  cover_file_id: string | null;
  access_mode: string;
  event_status: string;
  downloads_enabled: number | boolean;
  upload_enabled?: number | boolean;
  event_expires_at: string | null;
  event_expiry_at?: string | null;
  cleanup_status?: string | null;
  guest_design_json?: string | null;
  deleted_at: string | null;
  photographer_status: string;
}

export class AlbumAccessService {
  private ctx: AppContext;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  async lookupShareToken(rawToken: string): Promise<ShareTokenRow | Response> {
    const row = await this.ctx.db.get<ShareTokenRow>(
      `SELECT t.id AS token_id, t.event_id, e.photographer_id, t.pin_hash, t.require_otp, t.token_version,
              t.expires_at AS token_expires_at, t.revoked_at,
              e.name AS event_name, e.event_type, e.event_date, e.location, e.description, e.cover_file_id,
              e.access_mode, e.status AS event_status, e.downloads_enabled, e.upload_enabled,
              e.expires_at AS event_expires_at, e.event_expiry_at, e.cleanup_status, e.guest_design_json, e.deleted_at,
              ph.status AS photographer_status
       FROM event_access_tokens t
       JOIN events e ON e.id = t.event_id
       JOIN photographers ph ON ph.id = e.photographer_id
       WHERE t.token_hash = $1`,
      [sha256Hex(rawToken)],
    );

    if (!row || row.deleted_at) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: { code: 'INVALID_QR', message: 'This gallery link is invalid or no longer available.' },
        }),
        {
          status: 404,
          headers: { 'content-type': 'application/json' },
        },
      );
    }
    if (row.revoked_at) {
      return new Response(
        JSON.stringify({ ok: false, error: { code: 'TOKEN_REVOKED', message: 'This share link has been revoked' } }),
        { status: 410, headers: { 'content-type': 'application/json' } },
      );
    }
    const now = Date.now();
    if (
      row.event_status === 'expired' ||
      (row.token_expires_at && Date.parse(row.token_expires_at) <= now) ||
      (row.event_expires_at && Date.parse(row.event_expires_at) <= now) ||
      (row.event_expiry_at && Date.parse(row.event_expiry_at) <= now) ||
      (row.cleanup_status && row.cleanup_status !== 'none')
    ) {
      return new Response(
        JSON.stringify({ ok: false, error: { code: 'TOKEN_EXPIRED', message: 'This album has expired and is no longer available in the gallery.' } }),
        { status: 410, headers: { 'content-type': 'application/json' } },
      );
    }
    if (
      (row.event_status !== 'published' && row.event_status !== 'active') ||
      row.access_mode === 'private' ||
      row.photographer_status !== 'active'
    ) {
      return new Response(
        JSON.stringify({ ok: false, error: { code: 'GALLERY_PRIVATE', message: 'Album is not currently public' } }),
        { status: 403, headers: { 'content-type': 'application/json' } },
      );
    }
    return row;
  }

  issueGuestJwt(row: ShareTokenRow): { guest_session_jwt: string; expires_at: string } {
    const ttl = 2 * 60 * 60;
    const jwt = signJwt(
      { typ: 'guest', eventId: row.event_id, tokenId: row.token_id, tokenVersion: row.token_version },
      this.ctx.config.guestJwtSecret,
      ttl,
    );
    return {
      guest_session_jwt: jwt,
      expires_at: new Date(Date.now() + ttl * 1000).toISOString(),
    };
  }

  async verifyPublicAccess(
    c: Context,
    rawToken: string,
    requireDownloadPermission = false,
  ): Promise<ShareTokenRow | Response> {
    const row = await this.lookupShareToken(rawToken);
    if (row instanceof Response) return row;

    if (requireDownloadPermission && !Boolean(row.downloads_enabled ?? true)) {
      return c.json(
        { ok: false, error: { code: 'DOWNLOADS_DISABLED', message: 'Downloads are disabled for this album' } },
        403,
      );
    }

    const needsUnlock = row.access_mode === 'pin' || row.access_mode === 'otp' || Boolean(row.pin_hash) || Boolean(row.require_otp);
    if (!needsUnlock) {
      return row;
    }

    const auth = c.req.header('authorization') ?? '';
    const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : null;
    const guestJwt = bearer || readAuthCookie(c, GUEST_COOKIE_NAME) || c.req.query('session') || null;
    if (!guestJwt) {
      return c.json({ ok: false, error: { code: 'UNLOCK_REQUIRED', message: 'Verification required to open album' } }, 401);
    }

    const claims = verifyJwt<{ typ?: string; eventId?: string; tokenId?: string; tokenVersion?: number }>(
      guestJwt,
      this.ctx.config.guestJwtSecret,
    );
    if (
      !claims ||
      claims.typ !== 'guest' ||
      claims.eventId !== row.event_id ||
      claims.tokenId !== row.token_id ||
      claims.tokenVersion !== row.token_version
    ) {
      return c.json({ ok: false, error: { code: 'INVALID_SESSION', message: 'Guest session invalid or expired' } }, 401);
    }
    return row;
  }
}
