import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppConfig } from '../../config.ts';
import { decryptString, encryptString } from '../../security/crypto.ts';

export { decryptString, encryptString };

export const SESSION_COOKIE_NAME = 'fg_session';
export const REFRESH_COOKIE_NAME = 'fg_refresh';
export const OAUTH_STATE_COOKIE_NAME = 'fg_gdrive_oauth_state';
export const GUEST_COOKIE_NAME = 'fg_guest_session';

export function isHttpsRequest(c: Context, config: AppConfig): boolean {
  const proto = c.req.header('x-forwarded-proto') ?? '';
  if (proto.toLowerCase().includes('https')) return true;
  if (c.req.url.startsWith('https://')) return true;
  return config.nodeEnv === 'production' && config.appBaseUrl.startsWith('https://');
}

export function setHttpOnlyAuthCookies(
  c: Context,
  config: AppConfig,
  tokens: { accessToken: string; refreshToken?: string | null; maxAgeSeconds?: number },
): void {
  const secure = isHttpsRequest(c, config);
  setCookie(c, SESSION_COOKIE_NAME, tokens.accessToken, {
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    path: '/',
    maxAge: tokens.maxAgeSeconds ?? 60 * 60 * 2,
  });
  if (tokens.refreshToken) {
    setCookie(c, REFRESH_COOKIE_NAME, tokens.refreshToken, {
      httpOnly: true,
      secure,
      sameSite: 'Lax',
      path: '/api',
      maxAge: 60 * 60 * 24 * 30,
    });
  }
}

export function clearHttpOnlyAuthCookies(c: Context): void {
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
  deleteCookie(c, REFRESH_COOKIE_NAME, { path: '/api' });
}

export function readAuthCookie(c: Context, name: string): string | null {
  return getCookie(c, name) ?? null;
}

export function encryptCredential(value: string, key: Buffer): string {
  return encryptString(value, key);
}

export function decryptCredential(encoded: string, key: Buffer): string {
  return decryptString(encoded, key);
}
