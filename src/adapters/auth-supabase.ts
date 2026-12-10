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
import { verifyJwt } from '../security/crypto.ts';

interface JwkEntry extends crypto.JsonWebKey {
  kid?: string;
  alg?: string;
}

interface SupabaseAuthUser {
  id?: string;
  email?: string;
  identities?: unknown[];
}

interface SupabaseSessionPayload {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user?: SupabaseAuthUser;
  id?: string;
  email?: string;
  identities?: unknown[];
}

/**
 * Supabase Auth Gateway adapter using:
 * - Publishable/anon key (`apikey`) for public GoTrue auth flows
 * - Secret/service key (`apikey`, plus `Bearer` only for legacy JWT keys) for Admin API
 * - JWKS (ES256/RS256) + HS256 fallback + `/auth/v1/user` verification
 * Never deploys or calls Supabase Edge Functions.
 */
export class SupabaseAuthProvider implements AuthProvider {
  readonly mode = 'supabase' as const;
  private db: DbClient;
  private config: AppConfig;
  private jwksCache: { fetchedAt: number; keys: JwkEntry[] } | null = null;

  constructor(db: DbClient, config: AppConfig) {
    this.db = db;
    this.config = config;
    if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
      throw new Error(
        'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required when AUTH_MODE=supabase',
      );
    }
  }

  private publicKey(): string {
    return this.config.supabaseAnonKey || this.config.supabaseServiceRoleKey;
  }

  private serviceHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const key = this.config.supabaseServiceRoleKey;
    return {
      apikey: key,
      // New `sb_secret_...` keys are non-JWT API keys and must not be sent as `Authorization: Bearer`.
      ...(key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${key}` }),
      ...extra,
    };
  }

  private async getJwks(forceRefresh = false): Promise<JwkEntry[]> {
    if (!forceRefresh && this.jwksCache && Date.now() - this.jwksCache.fetchedAt < 10 * 60 * 1000) {
      return this.jwksCache.keys;
    }
    const res = await fetch(`${this.config.supabaseUrl}/auth/v1/.well-known/jwks.json`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { keys?: JwkEntry[] };
    const keys = data.keys ?? [];
    this.jwksCache = { fetchedAt: Date.now(), keys };
    return keys;
  }

  private async verifyAsymmetricJwt(token: string): Promise<VerifiedIdentity | null> {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, bodyB64, sigB64] = parts;

    let header: { alg?: string; kid?: string };
    let claims: { sub?: string; email?: string; role?: string; exp?: number };
    try {
      header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as { alg?: string; kid?: string };
      claims = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8'));
    } catch {
      return null;
    }

    if (header.alg !== 'ES256' && header.alg !== 'RS256') return null;
    const now = Math.floor(Date.now() / 1000);
    if (!claims.sub || claims.role !== 'authenticated' || typeof claims.exp !== 'number' || claims.exp <= now) {
      return null;
    }

    let keys = await this.getJwks(false);
    let jwk = keys.find((k) => !header.kid || k.kid === header.kid);
    if (!jwk && header.kid) {
      keys = await this.getJwks(true);
      jwk = keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) return null;

    const publicKey = crypto.createPublicKey({ key: jwk as never, format: 'jwk' });
    const sig = Buffer.from(sigB64, 'base64url');
    const signingInput = Buffer.from(`${headerB64}.${bodyB64}`, 'utf8');
    const ok =
      header.alg === 'ES256'
        ? crypto.verify('sha256', signingInput, { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig)
        : crypto.verify('sha256', signingInput, publicKey, sig);

    if (!ok) return null;
    return { profileId: claims.sub, email: claims.email ?? '' };
  }

  async ensureBootstrapAdmin(): Promise<void> {
    const listRes = await fetch(`${this.config.supabaseUrl}/auth/v1/admin/users?page=1&per_page=50`, {
      headers: this.serviceHeaders(),
      signal: AbortSignal.timeout(5000),
    }).catch(() => null);
    if (!listRes?.ok) return;

    const listed = (await listRes.json()) as { users?: SupabaseAuthUser[] };
    const existingAuthAdmin = listed.users?.find(
      (u) => u.email?.toLowerCase() === this.config.localAdminEmail,
    );

    if (existingAuthAdmin?.id) {
      const now = new Date().toISOString();
      await this.db.run(
        `INSERT INTO profiles (id, email, full_name, role, created_at, updated_at)
         VALUES ($1, $2, 'Platform Admin', 'admin', $3, $4)
         ON CONFLICT (id) DO UPDATE SET role = 'admin', updated_at = EXCLUDED.updated_at`,
        [existingAuthAdmin.id, this.config.localAdminEmail, now, now],
      );
      return;
    }

    // Check if an unlinked local-mode placeholder profile would block `on_auth_user_created` on email uniqueness.
    const unlinkedLocalAdmin = await this.db.get<{ id: string; password_hash: string | null }>(
      `SELECT id, password_hash FROM profiles WHERE email = $1 AND role = 'admin'`,
      [this.config.localAdminEmail],
    );
    if (unlinkedLocalAdmin) {
      const refs = await this.db.get<{ cnt: number | string }>(
        `SELECT (
           (SELECT COUNT(*) FROM photographers WHERE profile_id = $1 OR invited_by = $1) +
           (SELECT COUNT(*) FROM event_access_tokens WHERE created_by = $1)
         ) AS cnt`,
        [unlinkedLocalAdmin.id],
      );
      if (Number(refs?.cnt ?? 0) > 0) return;
      await this.db.run(`DELETE FROM profiles WHERE id = $1`, [unlinkedLocalAdmin.id]);
    } else {
      const anyAdmin = await this.db.get<{ id: string }>(
        `SELECT id FROM profiles WHERE role = 'admin' LIMIT 1`,
      );
      if (anyAdmin) return;
    }

    await this.bootstrapAdmin(this.config.localAdminEmail, this.config.localAdminPassword, 'Platform Admin');
  }

  async verifyBearerToken(token: string): Promise<VerifiedIdentity | null> {
    const asym = await this.verifyAsymmetricJwt(token).catch(() => null);
    if (asym) return asym;

    if (this.config.supabaseJwtSecret) {
      const claims = verifyJwt<{ sub?: string; email?: string; role?: string }>(
        token,
        this.config.supabaseJwtSecret,
      );
      if (claims?.sub && claims.role === 'authenticated') {
        return { profileId: claims.sub, email: claims.email ?? '' };
      }
    }

    const res = await fetch(`${this.config.supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: this.publicKey(),
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return null;
    const user = (await res.json()) as { id?: string; email?: string };
    if (!user.id || !user.email) return null;
    return { profileId: user.id, email: user.email };
  }

  async loginWithPassword(email: string, password: string): Promise<AuthTokenResult | null> {
    const res = await fetch(`${this.config.supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: this.publicKey(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: email.toLowerCase(), password }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as SupabaseSessionPayload;
    if (!data.access_token || !data.user?.id) return null;
    return {
      token: data.access_token,
      refreshToken: data.refresh_token ?? null,
      expiresIn: data.expires_in,
      profileId: data.user.id,
    };
  }

  async signupWithPassword(input: {
    email: string;
    password: string;
    fullName: string;
  }): Promise<SignupResult | AuthErrorResult> {
    const email = input.email.toLowerCase();
    // Create via Admin API with email_confirm=true to avoid Supabase's 2/hr built-in SMTP rate limit.
    const res = await fetch(`${this.config.supabaseUrl}/auth/v1/admin/users`, {
      method: 'POST',
      headers: this.serviceHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        email,
        password: input.password,
        email_confirm: true,
        user_metadata: { full_name: input.fullName },
      }),
    });

    const body = (await res.json().catch(() => ({}))) as SupabaseSessionPayload & {
      msg?: string;
      error_description?: string;
      message?: string;
    };

    if (!res.ok) {
      const msg = body.msg ?? body.error_description ?? body.message ?? 'Sign up failed';
      if (res.status === 422 || /already|exists|registered/i.test(msg)) {
        return {
          ok: false,
          status: 409,
          code: 'EMAIL_EXISTS',
          message: 'Account already exists with this email',
        };
      }
      return {
        ok: false,
        status: res.status >= 400 && res.status < 500 ? res.status : 400,
        code: 'SIGNUP_FAILED',
        message: msg,
      };
    }

    const userId = body.user?.id ?? body.id;
    if (!userId) {
      return {
        ok: false,
        status: 500,
        code: 'SIGNUP_FAILED',
        message: 'Could not create account',
      };
    }

    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO profiles (id, email, full_name, role, created_at, updated_at)
       VALUES ($1, $2, $3, 'photographer', $4, $5)
       ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, updated_at = EXCLUDED.updated_at`,
      [userId, email, input.fullName, now, now],
    );

    const session = await this.loginWithPassword(email, input.password);
    return {
      ok: true,
      profileId: userId,
      token: session?.token ?? null,
      refreshToken: session?.refreshToken ?? null,
      expiresIn: session?.expiresIn,
      confirmationRequired: !session?.token,
    };
  }

  async refreshSession(refreshToken: string): Promise<AuthTokenResult | null> {
    const res = await fetch(`${this.config.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        apikey: this.publicKey(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as SupabaseSessionPayload;
    if (!data.access_token || !data.user?.id) return null;
    return {
      token: data.access_token,
      refreshToken: data.refresh_token ?? refreshToken,
      expiresIn: data.expires_in,
      profileId: data.user.id,
    };
  }

  async requestPasswordReset(email: string, redirectTo?: string): Promise<AuthErrorResult | void> {
    const url = new URL(`${this.config.supabaseUrl}/auth/v1/recover`);
    if (redirectTo) {
      // GoTrue reads redirect_to from query string; keep JSON copy for older proxies.
      url.searchParams.set('redirect_to', redirectTo);
    }

    let res: Response;
    try {
      res = await fetch(url.toString(), {
        method: 'POST',
        headers: {
          apikey: this.publicKey(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: email.toLowerCase(),
          ...(redirectTo ? { redirect_to: redirectTo } : {}),
        }),
      });
    } catch (err) {
      console.error('[auth/supabase] password recovery request network error', {
        message: err instanceof Error ? err.message : String(err),
      });
      return {
        ok: false,
        status: 502,
        code: 'RESET_EMAIL_FAILED',
        message: 'Unable to send password reset email right now. Please try again.',
      };
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      console.error('[auth/supabase] password recovery request failed', {
        status: res.status,
        body: text.slice(0, 300),
      });
      if (res.status === 429) {
        return {
          ok: false,
          status: 429,
          code: 'RATE_LIMITED',
          message: 'Too many reset emails requested recently. Please wait a few minutes and try again.',
        };
      }
      return {
        ok: false,
        status: 502,
        code: 'RESET_EMAIL_FAILED',
        message: 'Unable to send password reset email right now. Please try again.',
      };
    }
  }

  async completePasswordReset(input: {
    password: string;
    accessToken?: string;
    tokenHash?: string;
  }): Promise<{ ok: true; email?: string } | AuthErrorResult> {
    let token = input.accessToken?.trim() ?? '';

    if (!token && input.tokenHash?.trim()) {
      const verifyRes = await fetch(`${this.config.supabaseUrl}/auth/v1/verify`, {
        method: 'POST',
        headers: {
          apikey: this.publicKey(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'recovery',
          token_hash: input.tokenHash.trim(),
        }),
      }).catch(() => null);

      if (!verifyRes) {
        return {
          ok: false,
          status: 502,
          code: 'RESET_FAILED',
          message: 'Unable to reach sign-in service. Please try again.',
        };
      }

      const verifyBody = (await verifyRes.json().catch(() => ({}))) as SupabaseSessionPayload & {
        msg?: string;
        error_description?: string;
        message?: string;
      };
      if (!verifyRes.ok || !verifyBody.access_token) {
        console.error('[auth/supabase] recovery token verification failed', {
          status: verifyRes.status,
          msg: verifyBody.msg ?? verifyBody.error_description ?? verifyBody.message,
        });
        return {
          ok: false,
          status: 400,
          code: 'INVALID_RESET_TOKEN',
          message: 'This password reset link is invalid or has expired. Please request a new one.',
        };
      }
      token = verifyBody.access_token;
    }

    if (!token) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_RESET_TOKEN',
        message: 'This password reset link is invalid or has expired. Please request a new one.',
      };
    }

    const updateRes = await fetch(`${this.config.supabaseUrl}/auth/v1/user`, {
      method: 'PUT',
      headers: {
        apikey: this.publicKey(),
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ password: input.password }),
    }).catch(() => null);

    if (!updateRes) {
      return {
        ok: false,
        status: 502,
        code: 'RESET_FAILED',
        message: 'Unable to update your password right now. Please try again.',
      };
    }

    const updateBody = (await updateRes.json().catch(() => ({}))) as {
      email?: string;
      msg?: string;
      error_description?: string;
      message?: string;
      error_code?: string;
    };

    if (!updateRes.ok) {
      const rawMsg = updateBody.msg ?? updateBody.error_description ?? updateBody.message ?? '';
      console.error('[auth/supabase] password update failed', {
        status: updateRes.status,
        error_code: updateBody.error_code,
        msg: rawMsg,
      });
      if (updateRes.status === 401 || updateRes.status === 403 || /expired|invalid|jwt|session/i.test(rawMsg)) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_RESET_TOKEN',
          message: 'This password reset link is invalid or has expired. Please request a new one.',
        };
      }
      if (/same_password|different from the old/i.test(rawMsg)) {
        return {
          ok: false,
          status: 400,
          code: 'SAME_PASSWORD',
          message: 'New password must be different from your current password.',
        };
      }
      return {
        ok: false,
        status: 400,
        code: 'RESET_FAILED',
        message: 'Could not update your password. Choose at least 8 characters and try again.',
      };
    }

    return { ok: true, email: updateBody.email };
  }

  async logoutSession(token: string): Promise<void> {
    await fetch(`${this.config.supabaseUrl}/auth/v1/logout`, {
      method: 'POST',
      headers: {
        apikey: this.publicKey(),
        Authorization: `Bearer ${token}`,
      },
    }).catch(() => null);
  }

  async bootstrapAdmin(email: string, password: string, fullName = 'Platform Admin'): Promise<{ profileId: string }> {
    const res = await fetch(`${this.config.supabaseUrl}/auth/v1/admin/users`, {
      method: 'POST',
      headers: this.serviceHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        email: email.toLowerCase(),
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      }),
    });
    if (!res.ok) {
      throw new Error(`Supabase admin bootstrap failed (${res.status}): ${await res.text()}`);
    }
    const created = (await res.json()) as { id: string };
    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO profiles (id, email, full_name, role, is_superadmin, created_at, updated_at)
       VALUES ($1, $2, $3, 'admin', $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET role = 'admin', is_superadmin = $4, full_name = EXCLUDED.full_name, updated_at = EXCLUDED.updated_at`,
      [created.id, email.toLowerCase(), fullName, this.db.dialect === 'postgres' ? true : 1, now, now],
    );
    return { profileId: created.id };
  }

  async invitePhotographer(input: {
    email: string;
    fullName: string;
    password?: string;
  }): Promise<{ profileId: string; temporaryPassword?: string }> {
    const email = input.email.toLowerCase();
    const usePasswordCreate = Boolean(input.password);
    const endpoint = usePasswordCreate
      ? `${this.config.supabaseUrl}/auth/v1/admin/users`
      : `${this.config.supabaseUrl}/auth/v1/invite`;

    const payload = usePasswordCreate
      ? {
          email,
          password: input.password,
          email_confirm: true,
          user_metadata: { full_name: input.fullName },
        }
      : {
          email,
          data: { full_name: input.fullName },
        };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: this.serviceHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const msg = await res.text();
      throw new Error(`Supabase invite/create failed (${res.status}): ${msg}`);
    }
    const created = (await res.json()) as { id: string };
    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO profiles (id, email, full_name, role, created_at, updated_at)
       VALUES ($1, $2, $3, 'photographer', $4, $5)
       ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, updated_at = EXCLUDED.updated_at`,
      [created.id, email, input.fullName, now, now],
    );
    return { profileId: created.id };
  }

  async setUserSuspended(profileId: string, suspended: boolean): Promise<void> {
    const banDuration = suspended ? '876000h' : 'none';
    const res = await fetch(`${this.config.supabaseUrl}/auth/v1/admin/users/${profileId}`, {
      method: 'PUT',
      headers: this.serviceHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ ban_duration: banDuration }),
    });
    if (!res.ok) {
      throw new Error(`Supabase user status update failed (${res.status})`);
    }
  }

  async deleteUser(profileId: string): Promise<void> {
    const res = await fetch(`${this.config.supabaseUrl}/auth/v1/admin/users/${profileId}`, {
      method: 'DELETE',
      headers: this.serviceHeaders(),
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`Account deletion failed (${res.status})`);
    }
  }
}
