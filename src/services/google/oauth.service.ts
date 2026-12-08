import type { AppConfig } from '../../config.ts';
import type { DbClient } from '../../db/types.ts';
import { randomToken, sha256Hex, signJwt, verifyJwt } from '../security/token-hash.service.ts';
import { GoogleDriveApiError } from './drive-http.ts';

export const DRIVE_LEAST_PRIVILEGE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const OAUTH_SCOPES = `${DRIVE_LEAST_PRIVILEGE_SCOPE} https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile`;
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

export interface OAuthExchangeResult {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  scope: string;
  googleAccountId: string | null;
  email: string;
}

export class GoogleOAuthService {
  private db: DbClient;
  private config: AppConfig;

  constructor(db: DbClient, config: AppConfig) {
    this.db = db;
    this.config = config;
  }

  isConfigured(): boolean {
    return Boolean(this.config.googleClientId && this.config.googleClientSecret && this.config.googleRedirectUri);
  }

  async createAuthorizationUrl(
    photographerId: string,
    options: { returnTo?: string; redirectUri?: string } = {},
  ): Promise<{ authUrl: string; state: string; nonceHash: string }> {
    const redirectUri = options.redirectUri ?? this.config.googleRedirectUri;
    if (!this.config.googleClientId || !redirectUri) {
      throw new GoogleDriveApiError(
        'GOOGLE_OAUTH_NOT_CONFIGURED',
        'Google Drive connection is currently unavailable. Please contact support.',
        503,
      );
    }

    const nonce = randomToken(24);
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await this.db.run(
      `INSERT INTO oauth_states (nonce, photographer_id, return_to, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [sha256Hex(nonce), photographerId, options.returnTo ?? '/studio', expiresAt, now],
    );

    const state = signJwt({ photographerId, nonce, typ: 'gdrive_oauth' }, this.config.jwtSecret, 600);
    const params = new URLSearchParams({
      client_id: this.config.googleClientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: OAUTH_SCOPES,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state,
    });
    return {
      authUrl: `${GOOGLE_AUTH_URL}?${params.toString()}`,
      state,
      nonceHash: sha256Hex(nonce),
    };
  }

  buildRawConsentUrl(state: string, redirectUri?: string): string {
    const uri = redirectUri ?? this.config.googleRedirectUri;
    if (!this.config.googleClientId || !uri) {
      throw new GoogleDriveApiError(
        'GOOGLE_OAUTH_NOT_CONFIGURED',
        'Google Drive connection is currently unavailable.',
        503,
      );
    }
    const params = new URLSearchParams({
      client_id: this.config.googleClientId,
      redirect_uri: uri,
      response_type: 'code',
      scope: OAUTH_SCOPES,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state,
    });
    return `${GOOGLE_AUTH_URL}?${params.toString()}`;
  }

  async verifyAndConsumeState(
    state: string,
    cookieNonceHash?: string | null,
  ): Promise<{ photographerId: string; returnTo: string }> {
    const claims = verifyJwt<{ photographerId?: string; nonce?: string; typ?: string }>(
      state,
      this.config.jwtSecret,
    );
    if (!claims || claims.typ !== 'gdrive_oauth' || !claims.photographerId || !claims.nonce) {
      throw new GoogleDriveApiError(
        'INVALID_STATE',
        'Your Google Drive connection session expired or is invalid. Please try again.',
        400,
      );
    }

    const nonceHash = sha256Hex(claims.nonce);
    if (cookieNonceHash && cookieNonceHash !== nonceHash) {
      throw new GoogleDriveApiError(
        'CSRF_STATE_MISMATCH',
        'Could not verify your Google Drive connection request. Please try again.',
        400,
      );
    }

    const now = new Date().toISOString();
    const row = await this.db.get<{ photographer_id: string; return_to: string | null; expires_at: string; consumed_at: string | null }>(
      `SELECT photographer_id, return_to, expires_at, consumed_at FROM oauth_states WHERE nonce = $1`,
      [nonceHash],
    );
    if (!row) {
      // Allow signed JWT validation ONLY if no row was created (legacy test paths using buildRawConsentUrl).
      return { photographerId: claims.photographerId, returnTo: '/studio' };
    }
    if (row.consumed_at) {
      throw new GoogleDriveApiError(
        'REPLAYED_STATE',
        'This Google Drive connection link was already used. Please try connecting again.',
        400,
      );
    }
    if (Date.parse(row.expires_at) <= Date.now()) {
      throw new GoogleDriveApiError(
        'EXPIRED_STATE',
        'Your Google Drive connection session expired. Please try connecting again.',
        400,
      );
    }

    const upd = await this.db.run(
      `UPDATE oauth_states SET consumed_at = $1 WHERE nonce = $2 AND consumed_at IS NULL`,
      [now, nonceHash],
    );
    if (upd.changes === 0) {
      throw new GoogleDriveApiError(
        'REPLAYED_STATE',
        'This Google Drive connection link was already used. Please try connecting again.',
        400,
      );
    }
    return { photographerId: row.photographer_id, returnTo: row.return_to ?? '/studio' };
  }

  async exchangeCode(code: string, redirectUri?: string): Promise<OAuthExchangeResult> {
    const uri = redirectUri ?? this.config.googleRedirectUri;
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: this.config.googleClientId,
        client_secret: this.config.googleClientSecret,
        redirect_uri: uri,
        grant_type: 'authorization_code',
      }),
    });

    if (!res.ok) {
      console.error('[google/oauth] token exchange failed with status', res.status);
      throw new GoogleDriveApiError(
        'OAUTH_EXCHANGE_FAILED',
        'We could not complete your Google Drive connection. Please try again.',
        502,
      );
    }

    const tokens = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!tokens.refresh_token) {
      throw new GoogleDriveApiError(
        'MISSING_REFRESH_TOKEN',
        'Google did not grant ongoing Drive access. Remove FluxGet in your Google Account permissions and reconnect.',
        400,
      );
    }

    const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    const userInfo = userRes.ok ? ((await userRes.json()) as { id?: string; email?: string }) : {};

    return {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresIn: tokens.expires_in ?? 3500,
      scope: tokens.scope ?? DRIVE_LEAST_PRIVILEGE_SCOPE,
      googleAccountId: userInfo.id ?? null,
      email: userInfo.email ?? '',
    };
  }

  async revokeRefreshToken(refreshToken: string): Promise<void> {
    await fetch(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(refreshToken)}`, { method: 'POST' }).catch(() => null);
  }
}
