import crypto from 'node:crypto';
import type { Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { AppContext } from '../context.ts';
import {
  GUEST_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  isHttpsRequest,
} from '../services/security/encryption.service.ts';

export const CSRF_COOKIE_NAME = 'fg_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';

/**
 * Generate a CSRF token.
 */
export function generateCsrfToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

/**
 * Middleware that sets a CSRF token cookie on the response.
 * Should be applied after successful authentication (login, signup, refresh).
 */
export function setCsrfCookie(c: Context, config: AppContext['config']): void {
  const token = generateCsrfToken();
  const secure = isHttpsRequest(c, config);
  setCookie(c, CSRF_COOKIE_NAME, token, {
    httpOnly: false, // readable by JS so the frontend can send it as a header
    secure,
    sameSite: 'Lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30, // 30 days
  });
  // Also expose the token as a response header for convenience
  c.header(CSRF_HEADER_NAME, token);
}

/**
 * Clear the CSRF cookie (on logout).
 */
export function clearCsrfCookie(c: Context): void {
  deleteCookie(c, CSRF_COOKIE_NAME, { path: '/' });
}

/**
 * Middleware factory for CSRF protection on state-changing endpoints.
 * When the request is authenticated via cookie (no Authorization header),
 * requires the X-CSRF-Token header to match the fg_csrf cookie.
 * Bearer-token-authenticated requests are exempt (Bearer tokens are not
 * vulnerable to CSRF).
 * Auth login/signup/forgot-password endpoints are exempt because they
 * establish the session and set the CSRF cookie.
 */
export function csrfProtection(config: AppContext['config']) {
  return async (c: Context, next: () => Promise<void>): Promise<Response | void> => {
    const method = c.req.method;
    const isStateChanging = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';

    if (!isStateChanging) {
      await next();
      return;
    }

    const path = c.req.path;

    // Exempt auth establishment endpoints: they set the CSRF cookie after success.
    if (
      path === '/api/v1/auth/login' ||
      path === '/api/v1/auth/signup' ||
      path === '/api/v1/auth/refresh' ||
      path === '/api/v1/auth/forgot-password' ||
      path === '/api/v1/auth/reset-password' ||
      path === '/api/v1/auth/logout'
    ) {
      await next();
      return;
    }

    // Exempt public guest entry points: these routes are designed for
    // unauthenticated guest access and handle their own authentication
    // via guest tokens. They don't modify photographer-owned data.
    if (
      path.startsWith('/api/public/') ||
      path.startsWith('/api/v1/guest/')
    ) {
      await next();
      return;
    }

    const authHeader = c.req.header('authorization') ?? '';
    const isBearerAuth = authHeader.toLowerCase().startsWith('bearer ');

    // Bearer token auth is not vulnerable to cookie-based CSRF.
    if (isBearerAuth) {
      await next();
      return;
    }

    // Check if there's an authenticated session cookie.
    const sessionCookie = getCookie(c, SESSION_COOKIE_NAME) ?? getCookie(c, GUEST_COOKIE_NAME);
    // If there's no session cookie at all, this isn't an authenticated request;
    // the auth middleware will reject it with 401 if needed. No CSRF needed.
    if (!sessionCookie) {
      await next();
      return;
    }

    // Cookie-authenticated state-changing request: require CSRF token.
    const cookieToken = getCookie(c, CSRF_COOKIE_NAME);
    const headerToken = c.req.header(CSRF_HEADER_NAME);

    if (!cookieToken || !headerToken) {
      return c.json({ ok: false, error: { code: 'CSRF_TOKEN_MISSING', message: 'CSRF token is required' } }, 403);
    }

    // Constant-time comparison to prevent timing attacks.
    const a = Buffer.from(cookieToken, 'utf8');
    const b = Buffer.from(headerToken, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return c.json({ ok: false, error: { code: 'CSRF_TOKEN_INVALID', message: 'Invalid CSRF token' } }, 403);
    }

    await next();
  };
}
