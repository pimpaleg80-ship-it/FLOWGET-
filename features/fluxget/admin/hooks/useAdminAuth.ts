import { useCallback, useEffect, useState } from 'react';

const TOKEN_KEY = 'fg-admin-jwt';
const REFRESH_KEY = 'fg-admin-refresh';

export type AuthStatus = 'checking' | 'authenticated' | 'unauthenticated';

export interface AdminAuthState {
  status: AuthStatus;
  email: string | null;
  error: string | null;
  submitting: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

export function useAdminAuth(): AdminAuthState {
  const [status, setStatus] = useState<AuthStatus>('checking');
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    const check = async () => {
      let token: string;
      let refresh: string;
      try {
        token = window.localStorage.getItem(TOKEN_KEY) ?? '';
        refresh = window.localStorage.getItem(REFRESH_KEY) ?? '';
      } catch {
        token = '';
        refresh = '';
      }
      if (!token) {
        // Also support HTTP-only session cookie hydration
        try {
          const cookieRes = await fetch('/api/v1/auth/me', { credentials: 'same-origin' });
          if (cookieRes.ok) {
            const cookieJson = (await cookieRes.json()) as {
              ok?: boolean;
              data?: { profile?: { email: string; role: string } };
            };
            if (cookieJson.ok && cookieJson.data?.profile?.role === 'admin') {
              if (active) {
                setEmail(cookieJson.data.profile.email);
                setStatus('authenticated');
              }
              return;
            }
          }
        } catch {
          // Ignore network errors
        }
        if (active) setStatus('unauthenticated');
        return;
      }

      try {
        let res = await fetch('/api/v1/auth/me', {
          headers: { authorization: `Bearer ${token}` },
          credentials: 'same-origin',
        });
        if (res.status === 401 && refresh) {
          const refRes = await fetch('/api/v1/auth/refresh', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ refresh_token: refresh }),
          });
          const refJson = (await refRes.json().catch(() => null)) as {
            ok?: boolean;
            data?: { access_token?: string; refresh_token?: string };
          } | null;
          if (refRes.ok && refJson?.ok && refJson.data?.access_token) {
            token = refJson.data.access_token;
            try {
              window.localStorage.setItem(TOKEN_KEY, token);
              if (refJson.data.refresh_token) {
                window.localStorage.setItem(REFRESH_KEY, refJson.data.refresh_token);
              }
            } catch {
              // Ignore storage write errors.
            }
            res = await fetch('/api/v1/auth/me', {
              headers: { authorization: `Bearer ${token}` },
            });
          }
        }

        if (!res.ok) {
          if (active) setStatus('unauthenticated');
          return;
        }
        const json = (await res.json()) as {
          ok?: boolean;
          data?: { profile?: { email: string; role: string } };
        };
        if (json.ok && json.data?.profile?.role === 'admin') {
          if (active) {
            setEmail(json.data.profile.email);
            setStatus('authenticated');
          }
          return;
        }
      } catch {
        // Backend offline; keep unauthenticated so guard shows login or explicit demo bypass.
      }
      if (active) setStatus('unauthenticated');
    };
    void check();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (inputEmail: string, password: string) => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ email: inputEmail, password }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: { message?: string };
        data?: { access_token?: string; refresh_token?: string | null; profile?: { email: string; role: string } };
      };
      if (!res.ok || !json.ok || !json.data?.access_token) {
        setError(json.error?.message ?? 'Login failed');
        return;
      }
      if (json.data.profile?.role !== 'admin') {
        setError('Admin privileges are required to access /admin');
        return;
      }
      try {
        window.localStorage.setItem(TOKEN_KEY, json.data.access_token);
        if (json.data.refresh_token) {
          window.localStorage.setItem(REFRESH_KEY, json.data.refresh_token);
        }
      } catch {
        // Ignore storage write errors.
      }
      setEmail(json.data.profile.email);
      setStatus('authenticated');
    } catch {
      setError('Unable to reach sign-in service. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }, []);

  const logout = useCallback(() => {
    try {
      const token = window.localStorage.getItem(TOKEN_KEY);
      void fetch('/api/v1/auth/logout', {
        method: 'POST',
        ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
        credentials: 'same-origin',
      }).catch(() => null);
      window.localStorage.removeItem(TOKEN_KEY);
      window.localStorage.removeItem(REFRESH_KEY);
    } catch {
      // Ignore storage errors.
    }
    setEmail(null);
    setStatus('unauthenticated');
  }, []);

  return { status, email, error, submitting, login, logout };
}
