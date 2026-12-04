import crypto from 'node:crypto';
import type { AppConfig } from '../../config.ts';
import type { DbClient } from '../../db/types.ts';
import { decryptCredential, encryptCredential } from '../security/encryption.service.ts';
import { GoogleDriveApiError } from './drive-http.ts';
import type { GoogleDriveService } from './drive.service.ts';
import type { GoogleOAuthService } from './oauth.service.ts';
import type { GoogleTokenService } from './token.service.ts';

export interface DriveAccountStatus {
  configured: boolean;
  mode: 'local' | 'gdrive';
  status: 'connected' | 'reconnect_required' | 'disconnected' | 'not_configured';
  email?: string | null;
  google_account_id?: string | null;
  root_folder_id?: string | null;
  albums_folder_id?: string | null;
  scopes?: string | null;
  connected_at?: string | null;
  last_health_check_at?: string | null;
  error?: string | null;
  picker?: {
    enabled: boolean;
    api_key: string | null;
    app_id: string | null;
  };
}

export class GoogleAccountService {
  private db: DbClient;
  private config: AppConfig;
  private oauth: GoogleOAuthService;
  private tokens: GoogleTokenService;
  private drive: GoogleDriveService;

  constructor(
    db: DbClient,
    config: AppConfig,
    oauth: GoogleOAuthService,
    tokens: GoogleTokenService,
    drive: GoogleDriveService,
  ) {
    this.db = db;
    this.config = config;
    this.oauth = oauth;
    this.tokens = tokens;
    this.drive = drive;
  }

  async completeConnection(
    photographerId: string,
    code: string,
    redirectUri?: string,
  ): Promise<{ email: string; googleAccountId: string | null; rootFolderId: string; albumsFolderId: string }> {
    const exchanged = await this.oauth.exchangeCode(code, redirectUri);
    this.tokens.setAccessToken(photographerId, exchanged.accessToken, exchanged.expiresIn);

    const existing = await this.db.get<{ root_folder_id: string | null; albums_folder_id: string | null; connected_at: string | null }>(
      `SELECT root_folder_id, albums_folder_id, connected_at FROM google_drive_connections WHERE photographer_id = $1`,
      [photographerId],
    );

    const { rootFolderId, albumsFolderId } = await this.drive.ensureRootHierarchyWithToken(
      exchanged.accessToken,
      existing?.root_folder_id,
      existing?.albums_folder_id,
    );

    const encRefresh = encryptCredential(exchanged.refreshToken, this.config.encryptionKey);
    const now = new Date().toISOString();
    const connectedAt = existing?.connected_at ?? now;

    await this.db.run(
      `INSERT INTO google_drive_connections
         (id, photographer_id, google_account_id, google_account_email, encrypted_refresh_token, key_version,
          scopes, root_folder_id, albums_folder_id, status, connected_at, last_health_check_at, last_error, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 1, $6, $7, $8, 'connected', $9, $10, NULL, $11, $12)
       ON CONFLICT (photographer_id) DO UPDATE SET
         google_account_id = EXCLUDED.google_account_id,
         google_account_email = EXCLUDED.google_account_email,
         encrypted_refresh_token = EXCLUDED.encrypted_refresh_token,
         scopes = EXCLUDED.scopes,
         root_folder_id = EXCLUDED.root_folder_id,
         albums_folder_id = EXCLUDED.albums_folder_id,
         status = 'connected',
         connected_at = COALESCE(google_drive_connections.connected_at, EXCLUDED.connected_at),
         last_health_check_at = EXCLUDED.last_health_check_at,
         last_error = NULL,
         updated_at = EXCLUDED.updated_at`,
      [
        crypto.randomUUID(),
        photographerId,
        exchanged.googleAccountId,
        exchanged.email,
        encRefresh,
        exchanged.scope,
        rootFolderId,
        albumsFolderId,
        connectedAt,
        now,
        now,
        now,
      ],
    );

    await this.db.run(
      `UPDATE photographers SET storage_mode = 'gdrive_personal', updated_at = $1 WHERE id = $2`,
      [now, photographerId],
    );

    return {
      email: exchanged.email,
      googleAccountId: exchanged.googleAccountId,
      rootFolderId,
      albumsFolderId,
    };
  }

  async getStatus(photographerId: string, verifyRemote = true): Promise<DriveAccountStatus> {
    const picker = {
      enabled: Boolean(this.config.googleApiKey && this.config.googlePickerAppId),
      api_key: this.config.googleApiKey || null,
      app_id: this.config.googlePickerAppId || null,
    };
    const configured = this.oauth.isConfigured();
    const effectiveMode: 'local' | 'gdrive' =
      this.config.storageMode === 'gdrive' || configured ? 'gdrive' : 'local';

    const conn = await this.db.get<{
      status: 'connected' | 'reconnect_required' | 'disconnected';
      google_account_id: string | null;
      google_account_email: string | null;
      scopes: string | null;
      root_folder_id: string | null;
      albums_folder_id: string | null;
      connected_at: string | null;
      last_health_check_at: string | null;
      last_error: string | null;
      encrypted_refresh_token: string | null;
    }>(
      `SELECT status, google_account_id, google_account_email, scopes, root_folder_id, albums_folder_id,
              connected_at, last_health_check_at, last_error, encrypted_refresh_token
       FROM google_drive_connections WHERE photographer_id = $1`,
      [photographerId],
    );

    if (effectiveMode === 'local' && !conn) {
      return { configured: false, mode: 'local', status: 'connected', picker };
    }
    if (!configured && (!conn || !conn.encrypted_refresh_token)) {
      return {
        configured: false,
        mode: effectiveMode,
        status: 'not_configured',
        error: 'Google OAuth credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured yet.',
        picker,
      };
    }
    if (!conn || conn.status === 'disconnected' || !conn.encrypted_refresh_token) {
      return {
        configured,
        mode: 'gdrive',
        status: 'disconnected',
        root_folder_id: conn?.root_folder_id ?? null,
        albums_folder_id: conn?.albums_folder_id ?? null,
        picker,
      };
    }

    if (!verifyRemote) {
      return {
        configured,
        mode: 'gdrive',
        status: conn.status,
        email: conn.google_account_email,
        google_account_id: conn.google_account_id,
        root_folder_id: conn.root_folder_id,
        albums_folder_id: conn.albums_folder_id,
        scopes: conn.scopes,
        connected_at: conn.connected_at,
        last_health_check_at: conn.last_health_check_at,
        error: conn.last_error,
        picker,
      };
    }

    try {
      const about = await this.drive.getAboutInfo(photographerId);
      const { rootFolderId, albumsFolderId } = await this.drive.ensurePhotographerReady(photographerId);
      const now = new Date().toISOString();
      const email = about.email ?? conn.google_account_email;
      await this.db.run(
        `UPDATE google_drive_connections
         SET status = 'connected', google_account_email = COALESCE($1, google_account_email),
             last_health_check_at = $2, last_error = NULL, updated_at = $2
         WHERE photographer_id = $3`,
        [email, now, photographerId],
      );
      return {
        configured,
        mode: 'gdrive',
        status: 'connected',
        email,
        google_account_id: conn.google_account_id,
        root_folder_id: rootFolderId,
        albums_folder_id: albumsFolderId,
        scopes: conn.scopes,
        connected_at: conn.connected_at,
        last_health_check_at: now,
        error: null,
        picker,
      };
    } catch (err) {
      const msg = err instanceof GoogleDriveApiError || err instanceof Error ? err.message : 'Drive health check failed';
      const now = new Date().toISOString();
      await this.db.run(
        `UPDATE google_drive_connections
         SET status = 'reconnect_required', last_health_check_at = $1, last_error = $2, updated_at = $1
         WHERE photographer_id = $3`,
        [now, msg, photographerId],
      );
      return {
        configured,
        mode: 'gdrive',
        status: 'reconnect_required',
        email: conn.google_account_email,
        google_account_id: conn.google_account_id,
        root_folder_id: conn.root_folder_id,
        albums_folder_id: conn.albums_folder_id,
        scopes: conn.scopes,
        connected_at: conn.connected_at,
        last_health_check_at: now,
        error: msg,
        picker,
      };
    }
  }

  async disconnect(photographerId: string): Promise<void> {
    const row = await this.db.get<{ encrypted_refresh_token: string | null }>(
      `SELECT encrypted_refresh_token FROM google_drive_connections WHERE photographer_id = $1`,
      [photographerId],
    );
    if (row?.encrypted_refresh_token) {
      try {
        const rawRefresh = decryptCredential(row.encrypted_refresh_token, this.config.encryptionKey);
        await this.oauth.revokeRefreshToken(rawRefresh);
      } catch {
        // Proceed with local wipe even if upstream revoke failed.
      }
    }
    this.tokens.clearAccessToken(photographerId);
    await this.db.run(
      `UPDATE google_drive_connections
       SET encrypted_refresh_token = NULL, status = 'disconnected', last_error = NULL, updated_at = $1
       WHERE photographer_id = $2`,
      [new Date().toISOString(), photographerId],
    );
  }
}
