/**
 * CSRF helpers for the frontend.
 *
 * Reads the `fg_csrf` cookie (set by the backend on login/signup) and
 * returns headers to include on state-changing API requests.
 * Double-submit cookie pattern: the same value is sent as a cookie and
 * as the `X-CSRF-Token` header. The server verifies they match.
 */

const CSRF_COOKIE_NAME = 'fg_csrf';
const CSRF_HEADER_NAME = 'x-csrf-token';

/**
 * Read the CSRF token from cookies.
 */
export function getCsrfToken(): string | null {
  if (typeof document === 'undefined') return null;
  // CSRF_COOKIE_NAME is a hardcoded constant with no regex-special characters.
  const match = document.cookie.match(
    new RegExp('(?:^|; )' + CSRF_COOKIE_NAME + '=([^;]*)'),
  );
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * Returns headers including the CSRF token when available.
 * Use this for POST/PUT/PATCH/DELETE requests that rely on cookie auth.
 */
export function csrfHeaders(): Record<string, string> {
  const token = getCsrfToken();
  if (!token) return {};
  return { [CSRF_HEADER_NAME]: token };
}

/**
 * Ensures `fg_csrf` is present for pre-existing cookie sessions that signed in
 * before CSRF cookie issuance or after cookie rotation.
 */
export async function ensureCsrfToken(): Promise<void> {
  if (getCsrfToken()) return;
  await fetch('/api/v1/auth/me', { credentials: 'include' }).catch(() => null);
}
