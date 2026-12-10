import crypto from 'node:crypto';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { getClientIp, writeAuditLog } from '../context.ts';
import { timingSafeEqualString } from '../security/crypto.ts';
import {
  REFRESH_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  clearHttpOnlyAuthCookies,
  readAuthCookie,
  setHttpOnlyAuthCookies,
} from '../services/security/encryption.service.ts';
import { getCookie } from 'hono/cookie';
import { CSRF_COOKIE_NAME, setCsrfCookie, clearCsrfCookie } from '../security/csrf.ts';
import { PlansService } from '../services/billing/plans.service.ts';
import { validationErrorResponse } from './http-errors.ts';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  full_name: z.string().min(1).max(120),
  display_name: z.string().min(1).max(120).optional(),
});

const refreshSchema = z.object({
  refresh_token: z.string().min(10),
});

const forgotPasswordSchema = z.object({
  email: z.string().email(),
  redirect_to: z.string().url().optional(),
});

const resetPasswordSchema = z
  .object({
    password: z.string().min(8).max(128),
    access_token: z.string().min(10).max(4096).optional(),
    token_hash: z.string().min(10).max(1024).optional(),
  })
  .refine((d) => Boolean(d.access_token || d.token_hash), {
    message: 'Reset token is required',
  });

const bootstrapAdminSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  full_name: z.string().min(1).max(120).optional(),
});

interface ProfileRow {
  id: string;
  email: string;
  full_name: string;
  role: string;
}

interface PhotographerRow {
  id: string;
  display_name: string;
  status: string;
}

async function ensurePhotographerRecord(
  appCtx: AppContext,
  profile: ProfileRow,
  displayName?: string,
): Promise<PhotographerRow | null> {
  if (profile.role !== 'photographer') return null;

  let photographer = await appCtx.db.get<PhotographerRow>(
    `SELECT id, display_name, status FROM photographers WHERE profile_id = $1`,
    [profile.id],
  );
  if (!photographer) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const label = displayName?.trim() || profile.full_name || profile.email.split('@')[0] || 'Photographer';
    const storageMode = appCtx.config.storageMode === 'gdrive' ? 'gdrive_personal' : 'local';
    await appCtx.db.run(
      `INSERT INTO photographers (id, profile_id, display_name, status, storage_mode, created_at, updated_at)
       VALUES ($1, $2, $3, 'active', $4, $5, $6)
       ON CONFLICT (profile_id) DO NOTHING`,
      [id, profile.id, label, storageMode, now, now],
    );
    photographer = await appCtx.db.get<PhotographerRow>(
      `SELECT id, display_name, status FROM photographers WHERE profile_id = $1`,
      [profile.id],
    );
  }
  return photographer ?? null;
}

function resolveAuthToken(c: Context): string {
  const header = c.req.header('authorization') ?? '';
  if (header.toLowerCase().startsWith('bearer ')) {
    const t = header.slice(7).trim();
    if (t) return t;
  }
  return readAuthCookie(c, SESSION_COOKIE_NAME) ?? '';
}

export function createAuthRoutes(appCtx: AppContext): Hono {
  const app = new Hono();

  app.get('/config', (c) => {
    if (appCtx.config.nodeEnv === 'production') {
      return c.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Not found' } }, 404);
    }
    // Public auth config only (publishable/anon key is safe for clients; secret/service_role is NEVER exposed).
    return c.json({
      ok: true,
      data: {
        auth_mode: appCtx.config.authMode,
        supabase_url: appCtx.config.supabaseUrl || null,
        supabase_anon_key: appCtx.config.supabaseAnonKey || null,
      },
    });
  });

  app.post('/bootstrap-admin', async (c) => {
    const ip = getClientIp(c);
    const gate = await appCtx.rateLimiter.checkDistributed(`auth:bootstrap:${ip}`, 5, 15 * 60_000);
    if (!gate.allowed) {
      return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many bootstrap attempts' } }, 429);
    }

    const expectedSecret = (appCtx.config.bootstrapAdminSecret || process.env.BOOTSTRAP_ADMIN_SECRET || '').trim();
    if (appCtx.config.nodeEnv === 'production' && !expectedSecret) {
      return c.json({ ok: false, error: { code: 'BOOTSTRAP_DISABLED', message: 'Bootstrap admin is disabled' } }, 403);
    }
    if (expectedSecret || appCtx.config.nodeEnv === 'production') {
      const providedSecret = (c.req.header('x-bootstrap-secret') ?? '').trim();
      if (!timingSafeEqualString(providedSecret, expectedSecret)) {
        return c.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Invalid bootstrap secret' } }, 401);
      }
    }

    const adminCount = await appCtx.db.get<{ cnt: number | string }>(
      `SELECT COUNT(*) AS cnt FROM profiles WHERE role = 'admin'`,
    );
    if (Number(adminCount?.cnt ?? 0) > 0) {
      return c.json({ ok: false, error: { code: 'ADMIN_EXISTS', message: 'Platform admin already exists' } }, 409);
    }
    if (!appCtx.auth.bootstrapAdmin) {
      return c.json({ ok: false, error: { code: 'LOCAL_AUTO_SEEDED', message: 'Local admin already auto-seeded' } }, 400);
    }

    const parsed = bootstrapAdminSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }

    const created = await appCtx.auth.bootstrapAdmin(parsed.data.email, parsed.data.password, parsed.data.full_name);
    await writeAuditLog(appCtx, {
      actorProfileId: created.profileId,
      actorRole: 'admin',
      action: 'auth.bootstrap_admin',
      resourceType: 'profile',
      resourceId: created.profileId,
      ip: getClientIp(c),
    });
    return c.json({ ok: true, data: { profile_id: created.profileId, email: parsed.data.email.toLowerCase() } }, 201);
  });

  app.post('/signup', async (c) => {
    const ip = getClientIp(c);
    const gate = await appCtx.rateLimiter.checkDistributed(`auth:signup:${ip}`, 10, 5 * 60_000);
    if (!gate.allowed) {
      return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many signup attempts' } }, 429);
    }

    const parsed = signupSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }

    const email = parsed.data.email.toLowerCase();
    const existing = await appCtx.db.get<{ id: string }>(`SELECT id FROM profiles WHERE email = $1`, [email]);
    if (existing) {
      return c.json({ ok: false, error: { code: 'EMAIL_EXISTS', message: 'Account already exists with this email' } }, 409);
    }

    const result = await appCtx.auth.signupWithPassword({
      email,
      password: parsed.data.password,
      fullName: parsed.data.full_name.trim(),
    });
    if (!result.ok) {
      return c.json({ ok: false, error: { code: result.code, message: result.message } }, result.status as 400 | 409);
    }

    const profile =
      (await appCtx.db.get<ProfileRow>(`SELECT id, email, full_name, role FROM profiles WHERE id = $1`, [result.profileId])) ??
      { id: result.profileId, email, full_name: parsed.data.full_name.trim(), role: 'photographer' };

    const photographer = await ensurePhotographerRecord(appCtx, profile, parsed.data.display_name);
    if (photographer) {
      await new PlansService(appCtx).startTrial(photographer.id, result.profileId).catch(() => null);
    }

    await writeAuditLog(appCtx, {
      actorProfileId: result.profileId,
      actorRole: profile.role,
      action: 'auth.signup',
      resourceType: 'profile',
      resourceId: result.profileId,
      ip,
    });

    if (result.token) {
      setHttpOnlyAuthCookies(c, appCtx.config, {
        accessToken: result.token,
        refreshToken: result.refreshToken,
        maxAgeSeconds: result.expiresIn ?? undefined,
      });
      setCsrfCookie(c, appCtx.config);
    }

    return c.json(
      {
        ok: true,
        data: {
          access_token: result.token,
          refresh_token: result.refreshToken,
          expires_in: result.expiresIn ?? null,
          confirmation_required: result.confirmationRequired,
          profile,
          photographer_id: photographer?.id ?? null,
        },
      },
      201,
    );
  });

  app.post('/login', async (c) => {
    const ip = getClientIp(c);
    const gate = await appCtx.rateLimiter.checkDistributed(`auth:login:${ip}`, 25, 5 * 60_000);
    if (!gate.allowed) {
      return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many login attempts' } }, 429);
    }

    const parsed = loginSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }

    const res = await appCtx.auth.loginWithPassword(parsed.data.email, parsed.data.password);
    if (!res) {
      return c.json({ ok: false, error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } }, 401);
    }

    let profile = await appCtx.db.get<ProfileRow>(
      `SELECT id, email, full_name, role FROM profiles WHERE id = $1`,
      [res.profileId],
    );
    if (!profile) {
      const email = parsed.data.email.toLowerCase();
      const now = new Date().toISOString();
      const fallbackName = email.split('@')[0] || 'Photographer';
      await appCtx.db.run(
        `INSERT INTO profiles (id, email, full_name, role, created_at, updated_at)
         VALUES ($1, $2, $3, 'photographer', $4, $5)
         ON CONFLICT (id) DO NOTHING`,
        [res.profileId, email, fallbackName, now, now],
      );
      profile = await appCtx.db.get<ProfileRow>(
        `SELECT id, email, full_name, role FROM profiles WHERE id = $1`,
        [res.profileId],
      );
    }

    const photographer = profile ? await ensurePhotographerRecord(appCtx, profile) : null;

    if (photographer && (photographer.status === 'suspended' || photographer.status === 'revoked')) {
      return c.json(
        { ok: false, error: { code: 'ACCOUNT_NOT_ACTIVE', message: `Account status is ${photographer.status}` } },
        403,
      );
    }

    // Activate an invited photographer upon their first successful login.
    if (photographer && photographer.status === 'invited') {
      await appCtx.db.run(
        `UPDATE photographers SET status = 'active', updated_at = $1 WHERE id = $2`,
        [new Date().toISOString(), photographer.id],
      );
    }

    await writeAuditLog(appCtx, {
      actorProfileId: res.profileId,
      actorRole: profile?.role ?? 'unknown',
      action: 'auth.login',
      resourceType: 'profile',
      resourceId: res.profileId,
      ip,
    });

    setHttpOnlyAuthCookies(c, appCtx.config, {
      accessToken: res.token,
      refreshToken: res.refreshToken,
      maxAgeSeconds: res.expiresIn ?? undefined,
    });
    setCsrfCookie(c, appCtx.config);

    return c.json({
      ok: true,
      data: {
        access_token: res.token,
        refresh_token: res.refreshToken,
        expires_in: res.expiresIn ?? null,
        profile,
        photographer_id: photographer?.id ?? null,
      },
    });
  });

  app.post('/refresh', async (c) => {
    if (!appCtx.auth.refreshSession) {
      return c.json(
        { ok: false, error: { code: 'REFRESH_UNSUPPORTED', message: 'Session refresh is unavailable.' } },
        400,
      );
    }

    const body = await c.req.json().catch(() => null) as { refresh_token?: string } | null;
    const cookieRefresh = readAuthCookie(c, REFRESH_COOKIE_NAME);
    const parsed = refreshSchema.safeParse(body?.refresh_token ? body : cookieRefresh ? { refresh_token: cookieRefresh } : null);
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }

    const res = await appCtx.auth.refreshSession(parsed.data.refresh_token);
    if (!res) {
      return c.json({ ok: false, error: { code: 'INVALID_TOKEN', message: 'Invalid or expired refresh token' } }, 401);
    }

    const profile = await appCtx.db.get<ProfileRow>(
      `SELECT id, email, full_name, role FROM profiles WHERE id = $1`,
      [res.profileId],
    );
    const photographer = await appCtx.db.get<PhotographerRow>(
      `SELECT id, display_name, status FROM photographers WHERE profile_id = $1`,
      [res.profileId],
    );
    if (photographer && (photographer.status === 'suspended' || photographer.status === 'revoked')) {
      clearHttpOnlyAuthCookies(c);
      return c.json(
        { ok: false, error: { code: 'ACCOUNT_NOT_ACTIVE', message: `Account status is ${photographer.status}` } },
        403,
      );
    }

    setHttpOnlyAuthCookies(c, appCtx.config, {
      accessToken: res.token,
      refreshToken: res.refreshToken,
      maxAgeSeconds: res.expiresIn ?? undefined,
    });
    setCsrfCookie(c, appCtx.config);

    return c.json({
      ok: true,
      data: {
        access_token: res.token,
        refresh_token: res.refreshToken,
        expires_in: res.expiresIn ?? null,
        profile: profile ?? null,
        photographer_id: photographer?.id ?? null,
      },
    });
  });

  app.post('/forgot-password', async (c) => {
    const ip = getClientIp(c);
    const gate = await appCtx.rateLimiter.checkDistributed(`auth:recover:${ip}`, 5, 15 * 60_000);
    if (!gate.allowed) {
      return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many reset requests' } }, 429);
    }

    const parsed = forgotPasswordSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }

    const trustedOrigins = new Set<string>();
    const reqOrigin = new URL(c.req.url).origin;
    trustedOrigins.add(reqOrigin);
    for (const candidate of [
      appCtx.config.appBaseUrl,
      appCtx.config.publicGalleryBaseUrl,
      ...appCtx.config.allowedOrigins,
    ]) {
      if (!candidate) continue;
      try {
        trustedOrigins.add(new URL(candidate).origin);
      } catch {
        // Ignore malformed optional origin URL
      }
    }

    let safeRedirectTo = `${(appCtx.config.appBaseUrl || reqOrigin).replace(/\/$/, '')}/login`;
    if (parsed.data.redirect_to) {
      try {
        const target = new URL(parsed.data.redirect_to);
        if (trustedOrigins.has(target.origin)) {
          target.hash = '';
          safeRedirectTo = target.toString();
        }
      } catch {
        // Keep trusted default /login redirect URL
      }
    }

    const resetRes = await appCtx.auth.requestPasswordReset?.(parsed.data.email, safeRedirectTo);
    if (resetRes && !resetRes.ok) {
      return c.json(
        { ok: false, error: { code: resetRes.code, message: resetRes.message } },
        resetRes.status as 400 | 429 | 502,
      );
    }
    return c.json({ ok: true, data: { sent: true } });
  });

  app.post('/reset-password', async (c) => {
    const ip = getClientIp(c);
    const gate = await appCtx.rateLimiter.checkDistributed(`auth:reset:${ip}`, 10, 15 * 60_000);
    if (!gate.allowed) {
      return c.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many reset attempts. Please try again later.' } }, 429);
    }

    const parsed = resetPasswordSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return validationErrorResponse(c, parsed.error);
    }

    if (!appCtx.auth.completePasswordReset) {
      return c.json(
        { ok: false, error: { code: 'RESET_UNSUPPORTED', message: 'Password reset is unavailable right now.' } },
        503,
      );
    }

    const result = await appCtx.auth.completePasswordReset({
      password: parsed.data.password,
      accessToken: parsed.data.access_token,
      tokenHash: parsed.data.token_hash,
    });
    if (!result.ok) {
      return c.json(
        { ok: false, error: { code: result.code, message: result.message } },
        result.status as 400 | 502,
      );
    }

    clearHttpOnlyAuthCookies(c);
    clearCsrfCookie(c);

    if (result.email) {
      const profile = await appCtx.db.get<{ id: string }>(
        `SELECT id FROM profiles WHERE LOWER(email) = LOWER($1)`,
        [result.email],
      );
      if (profile) {
        await writeAuditLog(appCtx, {
          actorProfileId: profile.id,
          actorRole: 'user',
          action: 'auth.password_reset',
          resourceType: 'profile',
          resourceId: profile.id,
          ip,
        });
      }
    }

    return c.json({ ok: true, data: { reset: true, email: result.email ?? null } });
  });

  app.post('/logout', async (c) => {
    const token = resolveAuthToken(c);
    clearHttpOnlyAuthCookies(c);
    clearCsrfCookie(c);
    if (token) {
      const verified = await appCtx.auth.verifyBearerToken(token).catch(() => null);
      await appCtx.auth.logoutSession?.(token);
      if (verified) {
        await writeAuditLog(appCtx, {
          actorProfileId: verified.profileId,
          actorRole: 'user',
          action: 'auth.logout',
          resourceType: 'profile',
          resourceId: verified.profileId,
          ip: getClientIp(c),
        });
      }
    }
    return c.json({ ok: true, data: { logged_out: true } });
  });

  app.get('/me', async (c) => {
    const token = resolveAuthToken(c);
    if (!token) {
      return c.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Missing bearer token' } }, 401);
    }

    const verified = await appCtx.auth.verifyBearerToken(token);
    if (!verified) {
      return c.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Invalid token' } }, 401);
    }

    const profile = await appCtx.db.get<ProfileRow>(
      `SELECT id, email, full_name, role FROM profiles WHERE id = $1`,
      [verified.profileId],
    );
    const photographer = profile ? await ensurePhotographerRecord(appCtx, profile) : null;

    if (!readAuthCookie(c, SESSION_COOKIE_NAME)) {
      setHttpOnlyAuthCookies(c, appCtx.config, { accessToken: token });
    }
    if (!getCookie(c, CSRF_COOKIE_NAME)) {
      setCsrfCookie(c, appCtx.config);
    }

    return c.json({ ok: true, data: { profile, photographer: photographer ?? null } });
  });

  return app;
}
