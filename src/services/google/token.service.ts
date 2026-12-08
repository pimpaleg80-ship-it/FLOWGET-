import type { AppConfig } from '../../config.ts';
import type { DbClient } from '../../db/types.ts';
import { decryptCredential } from '../security/encryption.service.ts';
import { GoogleDriveApiError } from './drive-http.ts';

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

interface TokenCacheEntry {
  accessToken: string;
  expiresAtMs: number;
}

export class GoogleTokenService {
  private db: DbClient;
  private config: AppConfig;
  private cache = new Map<string, TokenCacheEntry>();

  constructor(db: DbClient, config: AppConfig) {
    this.db = db;
    this.config = config;
  }

  setAccessToken(photographerId: string, accessToken: string, expiresInSeconds = 3500): void {
    this.cache.set(photographerId, {
      accessToken,
      expiresAtMs: Date.now() + Math.max(60, expiresInSeconds - 90) * 1000,
    });
  }

  clearAccessToken(photographerId: string): void {
    this.cache.delete(photographerId);
  }

  async getAccessToken(photographerId: string): Promise<string> {
    const cached = this.cache.get(photographerId);
    if (cached && cached.expiresAtMs > Date.now()) {
      return cached.accessToken;
    }

    const row = await this.db.get<{ encrypted_refresh_token: string | null; status: string }>(
      `SELECT encrypted_refresh_token, status FROM google_drive_connections WHERE photographer_id = $1`,
      [photographerId],
    );
    if (!row || !row.encrypted_refresh_token || row.status === 'disconnected') {
      throw new GoogleDriveApiError('DRIVE_NOT_CONNECTED', 'Google Drive is not connected.', 409);
    }

    if (!this.config.googleClientId || !this.config.googleClientSecret) {
      throw new GoogleDriveApiError(
        'GOOGLE_OAUTH_NOT_CONFIGURED',
        'Google Drive connection is currently unavailable. Please contact support.',
        503,
      );
    }

    const refreshToken = decryptCredential(row.encrypted_refresh_token, this.config.encryptionKey);
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.config.googleClientId,
        client_secret: this.config.googleClientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      this.cache.delete(photographerId);
      if (errText.includes('invalid_grant')) {
        await this.db.run(
          `UPDATE google_drive_connections
           SET status = 'reconnect_required', last_error = 'Google authorization expired or revoked', updated_at = $1
           WHERE photographer_id = $2`,
          [new Date().toISOString(), photographerId],
        );
        throw new GoogleDriveApiError(
          'RECONNECT_REQUIRED',
          'Google Drive authorization was revoked or expired. Please reconnect your Google account.',
          401,
        );
      }
      console.error('[google/token] refresh failed with status', res.status);
      throw new GoogleDriveApiError(
        'TOKEN_REFRESH_FAILED',
        'Your Google Drive connection needs attention. Please reconnect your account.',
        502,
      );
    }

    const data = (await res.json()) as { access_token: string; expires_in?: number };
    if (row.status !== 'connected') {
      await this.db.run(
        `UPDATE google_drive_connections SET status = 'connected', last_error = NULL, updated_at = $1 WHERE photographer_id = $2`,
        [new Date().toISOString(), photographerId],
      ).catch(() => null);
    }
    this.setAccessToken(photographerId, data.access_token, data.expires_in ?? 3500);
    return data.access_token;
  }
}
