import crypto from 'node:crypto';
import QRCode from 'qrcode';
import type { AppConfig } from '../../config.ts';
import type { DbClient } from '../../db/types.ts';
import { decryptCredential, encryptCredential } from '../security/encryption.service.ts';
import { hashSecret, randomToken, sha256Hex } from '../security/token-hash.service.ts';

export interface IssuedShareResult {
  token_id: string;
  token: string;
  token_prefix: string;
  qr_url: string;
  expires_at: string | null;
  share_status: 'active';
}

export interface ActiveShareInfo {
  token_id: string;
  token_prefix: string;
  qr_url: string | null;
  expires_at: string | null;
  share_status: 'active' | 'expired' | 'revoked' | 'none';
}

export class QrService {
  private db: DbClient;
  private config: AppConfig;

  constructor(db: DbClient, config: AppConfig) {
    this.db = db;
    this.config = config;
  }

  buildPublicAlbumUrl(rawToken: string, galleryBaseUrl?: string): string {
    const base = (galleryBaseUrl ?? this.config.publicGalleryBaseUrl).replace(/\/$/, '');
    return `${base}/${rawToken}`;
  }

  async issueShareToken(input: {
    albumId: string;
    actorProfileId: string;
    pin?: string;
    requireOtp?: boolean;
    expiresAt?: string;
    revokeExisting: boolean;
    galleryBaseUrl?: string;
  }): Promise<IssuedShareResult> {
    const now = new Date().toISOString();
    const rawToken = randomToken(32);
    const tokenHash = sha256Hex(rawToken);
    const encryptedToken = encryptCredential(rawToken, this.config.encryptionKey);
    const tokenPrefix = rawToken.slice(0, 8);
    const tokenId = crypto.randomUUID();
    const pinHash = input.pin ? hashSecret(input.pin) : null;
    const requireOtp = input.requireOtp
      ? this.db.dialect === 'postgres'
        ? true
        : 1
      : this.db.dialect === 'postgres'
        ? false
        : 0;

    let reused: IssuedShareResult | null = null;

    await this.db.transaction(async (tx) => {
      if (!input.revokeExisting) {
        const existing = await tx.get<{
          id: string;
          token_prefix: string;
          encrypted_token: string | null;
          expires_at: string | null;
          revoked_at: string | null;
        }>(
          `SELECT id, token_prefix, encrypted_token, expires_at, revoked_at
           FROM event_access_tokens
           WHERE event_id = $1 AND revoked_at IS NULL
           ORDER BY token_version DESC
           LIMIT 1`,
          [input.albumId],
        );
        const notExpired = !existing?.expires_at || Date.parse(existing.expires_at) > Date.now();
        if (existing?.encrypted_token && notExpired) {
          try {
            const existingRawToken = decryptCredential(existing.encrypted_token, this.config.encryptionKey);
            const nextPinHash = input.pin !== undefined ? hashSecret(input.pin) : undefined;
            const nextExpiresAt = input.expiresAt !== undefined ? input.expiresAt : existing.expires_at;
            if (input.pin !== undefined || input.requireOtp !== undefined || input.expiresAt !== undefined) {
              await tx.run(
                `UPDATE event_access_tokens
                 SET pin_hash = COALESCE($1, pin_hash),
                     require_otp = CASE WHEN $2 IS NOT NULL THEN $2 ELSE require_otp END,
                     expires_at = $3
                 WHERE id = $4`,
                [
                  nextPinHash ?? null,
                  input.requireOtp !== undefined ? requireOtp : null,
                  nextExpiresAt,
                  existing.id,
                ],
              );
            }
            reused = {
              token_id: existing.id,
              token: existingRawToken,
              token_prefix: existing.token_prefix,
              qr_url: this.buildPublicAlbumUrl(existingRawToken, input.galleryBaseUrl),
              expires_at: nextExpiresAt,
              share_status: 'active',
            };
            return;
          } catch {
            // Fall through to issue a fresh token if decryption fails
          }
        }
      }

      const latest = await tx.get<{ max_v: number | null }>(
        `SELECT MAX(token_version) AS max_v FROM event_access_tokens WHERE event_id = $1`,
        [input.albumId],
      );
      const nextVersion = (latest?.max_v ?? 0) + 1;

      if (input.revokeExisting) {
        await tx.run(
          `UPDATE event_access_tokens
           SET revoked_at = COALESCE(revoked_at, $1), encrypted_token = NULL
           WHERE event_id = $2`,
          [now, input.albumId],
        );
      }

      await tx.run(
        `INSERT INTO event_access_tokens
           (id, event_id, token_hash, token_prefix, encrypted_token, pin_hash, require_otp, token_version, expires_at, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          tokenId,
          input.albumId,
          tokenHash,
          tokenPrefix,
          encryptedToken,
          pinHash,
          requireOtp,
          nextVersion,
          input.expiresAt ?? null,
          input.actorProfileId,
          now,
        ],
      );
    });

    if (reused) return reused;

    return {
      token_id: tokenId,
      token: rawToken,
      token_prefix: tokenPrefix,
      qr_url: this.buildPublicAlbumUrl(rawToken, input.galleryBaseUrl),
      expires_at: input.expiresAt ?? null,
      share_status: 'active',
    };
  }

  async getOwnerShareInfo(albumId: string, galleryBaseUrl?: string): Promise<ActiveShareInfo> {
    const latest = await this.db.get<{
      id: string;
      token_prefix: string;
      encrypted_token: string | null;
      expires_at: string | null;
      revoked_at: string | null;
    }>(
      `SELECT id, token_prefix, encrypted_token, expires_at, revoked_at
       FROM event_access_tokens
       WHERE event_id = $1
       ORDER BY token_version DESC
       LIMIT 1`,
      [albumId],
    );

    if (!latest) {
      return { token_id: '', token_prefix: '', qr_url: null, expires_at: null, share_status: 'none' };
    }
    if (latest.revoked_at) {
      return {
        token_id: latest.id,
        token_prefix: latest.token_prefix,
        qr_url: null,
        expires_at: latest.expires_at,
        share_status: 'revoked',
      };
    }
    if (latest.expires_at && Date.parse(latest.expires_at) <= Date.now()) {
      return {
        token_id: latest.id,
        token_prefix: latest.token_prefix,
        qr_url: null,
        expires_at: latest.expires_at,
        share_status: 'expired',
      };
    }

    let qrUrl: string | null = null;
    if (latest.encrypted_token) {
      try {
        const raw = decryptCredential(latest.encrypted_token, this.config.encryptionKey);
        qrUrl = this.buildPublicAlbumUrl(raw, galleryBaseUrl);
      } catch {
        qrUrl = null;
      }
    }

    return {
      token_id: latest.id,
      token_prefix: latest.token_prefix,
      qr_url: qrUrl,
      expires_at: latest.expires_at,
      share_status: 'active',
    };
  }

  async revokeAll(albumId: string): Promise<number> {
    const now = new Date().toISOString();
    const res = await this.db.run(
      `UPDATE event_access_tokens
       SET revoked_at = COALESCE(revoked_at, $1), encrypted_token = NULL
       WHERE event_id = $2 AND revoked_at IS NULL`,
      [now, albumId],
    );
    return res.changes;
  }

  async renderSvg(url: string): Promise<string> {
    return QRCode.toString(url, {
      type: 'svg',
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#4a061b', light: '#ffffff' },
    });
  }

  async renderPngBuffer(url: string): Promise<Buffer> {
    return QRCode.toBuffer(url, {
      type: 'png',
      width: 512,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#4a061b', light: '#ffffff' },
    });
  }
}
