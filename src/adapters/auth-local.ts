import crypto from 'node:crypto';
import type { AppConfig } from '../config.ts';
import type { DbClient } from '../db/types.ts';
import type {
  AuthErrorResult,
  AuthProvider,
  AuthTokenResult,
  SignupResult,
  VerifiedIdentity,
} from '../ports/auth.ts';
import { hashSecret, randomToken, signJwt, verifyJwt, verifySecret } from '../security/crypto.ts';

export class LocalAuthProvider implements AuthProvider {
  readonly mode = 'local' as const;
  private db: DbClient;
  private config: AppConfig;

  constructor(db: DbClient, config: AppConfig) {
    this.db = db;
    this.config = config;
  }

  async ensureBootstrapAdmin(): Promise<void> {
    const existing = await this.db.get<{ id: string }>(
      `SELECT id FROM profiles WHERE role = 'admin' LIMIT 1`,
    );
    if (existing) return;

    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO profiles (id, email, full_name, role, is_superadmin, password_hash, created_at, updated_at)
       VALUES ($1, $2, $3, 'admin', $4, $5, $6, $7)`,
      [
        crypto.randomUUID(),
        this.config.localAdminEmail,
        'Platform Admin',
        this.db.dialect === 'postgres' ? true : 1,
        hashSecret(this.config.localAdminPassword),
        now,
        now,
      ],
    );
  }

  async verifyBearerToken(token: string): Promise<VerifiedIdentity | null> {
    const claims = verifyJwt<{ sub?: string; email?: string; typ?: string }>(token, this.config.jwtSecret);
    if (!claims?.sub || claims.typ !== 'user') return null;
    const row = await this.db.get<{ id: string; email: string }>(
      `SELECT id, email FROM profiles WHERE id = $1`,
      [claims.sub],
    );
    if (!row) return null;
    return { profileId: row.id, email: row.email };
  }

  async invitePhotographer(input: {
    email: string;
    fullName: string;
    password?: string;
  }): Promise<{ profileId: string; temporaryPassword?: string }> {
    const email = input.email.toLowerCase();
    const tempPassword = input.password ?? randomToken(12);
    const profileId = crypto.randomUUID();
    const now = new Date().toISOString();

    await this.db.run(
      `INSERT INTO profiles (id, email, full_name, role, password_hash, created_at, updated_at)
       VALUES ($1, $2, $3, 'photographer', $4, $5, $6)`,
      [profileId, email, input.fullName, hashSecret(tempPassword), now, now],
    );
    return { profileId, temporaryPassword: tempPassword };
  }

  async setUserSuspended(_profileId: string, _suspended: boolean): Promise<void> {
    // Active status check against photographers.status enforces suspension on every request.
  }

  async loginWithPassword(email: string, password: string): Promise<AuthTokenResult | null> {
    const profile = await this.db.get<{ id: string; email: string; password_hash: string | null }>(
      `SELECT id, email, password_hash FROM profiles WHERE email = $1`,
      [email.toLowerCase()],
    );
    if (!profile || !verifySecret(password, profile.password_hash)) return null;
    const token = signJwt({ sub: profile.id, email: profile.email, typ: 'user' }, this.config.jwtSecret, 86400);
    return { token, refreshToken: null, expiresIn: 86400, profileId: profile.id };
  }

  async signupWithPassword(input: {
    email: string;
    password: string;
    fullName: string;
  }): Promise<SignupResult | AuthErrorResult> {
    const email = input.email.toLowerCase();
    const existing = await this.db.get<{ id: string }>(`SELECT id FROM profiles WHERE email = $1`, [email]);
    if (existing) {
      return { ok: false, status: 409, code: 'EMAIL_EXISTS', message: 'Account already exists with this email' };
    }
    const profileId = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO profiles (id, email, full_name, role, password_hash, created_at, updated_at)
       VALUES ($1, $2, $3, 'photographer', $4, $5, $6)`,
      [profileId, email, input.fullName, hashSecret(input.password), now, now],
    );
    const token = signJwt({ sub: profileId, email, typ: 'user' }, this.config.jwtSecret, 86400);
    return {
      ok: true,
      profileId,
      token,
      refreshToken: null,
      expiresIn: 86400,
      confirmationRequired: false,
    };
  }

  async requestPasswordReset(_email: string): Promise<void> {
    // Local mode has no mailer; handled silently to match Supabase non-enumeration behavior.
  }

  async completePasswordReset(input: {
    password: string;
    accessToken?: string;
    tokenHash?: string;
  }): Promise<{ ok: true; email?: string } | AuthErrorResult> {
    const raw = (input.accessToken || input.tokenHash || '').trim();
    const claims = raw ? verifyJwt<{ sub?: string; email?: string; typ?: string }>(raw, this.config.jwtSecret) : null;
    if (!claims?.sub || claims.typ !== 'recovery') {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RESET_TOKEN',
        message: 'This password reset link is invalid or has expired. Please request a new one.',
      };
    }
    const now = new Date().toISOString();
    const res = await this.db.run(
      `UPDATE profiles SET password_hash = $1, updated_at = $2 WHERE id = $3`,
      [hashSecret(input.password), now, claims.sub],
    );
    if (res.changes === 0) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RESET_TOKEN',
        message: 'This password reset link is invalid or has expired. Please request a new one.',
      };
    }
    return { ok: true, email: claims.email };
  }

  async logoutSession(_token: string): Promise<void> {
    // Stateless local JWTs expire naturally and are cleared client-side.
  }

  async deleteUser(_profileId: string): Promise<void> {
    // Local users are removed directly via profile deletion.
  }
}
