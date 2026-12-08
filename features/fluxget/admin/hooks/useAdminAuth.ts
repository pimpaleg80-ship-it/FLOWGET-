import { useCallback, useEffect, useState } from 'react';
import { toFriendlyErrorMessage } from '../../shared/utils/errorMessage.ts';

const LEGACY_TOKEN_KEY = 'fg-admin-jwt';
const LEGACY_REFRESH_KEY = 'fg-admin-refresh';

export type AuthStatus = 'checking' | 'authenticated' | 'unauthenticated';

export interface AdminAuthState {
  status: AuthStatus;
  email: string | null;
  error: string | null;
  submitting: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

function purgeLegacyAdminTokens(): void {
  try {
    window.localStorage.removeItem(LEGACY_TOKEN_KEY);
    window.localStorage.removeItem(LEGACY_REFRESH_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function useAdminAuth(): AdminAuthState {
  const [status, setStatus] = useState<AuthStatus>('checking');
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    purgeLegacyAdminTokens();

    const check = async () => {
      try {
        let res = await fetch('/api/v1/auth/me', { credentials: 'include' });
        if (res.status === 401) {
          const refRes = await fetch('/api/v1/auth/refresh', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({}),
          });
          if (refRes.ok) {
            res = await fetch('/api/v1/auth/me', { credentials: 'include' });
          }
        }
        if (res.ok) {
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
        }
      } catch {
        // Ignore network errors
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
    purgeLegacyAdminTokens();
    try {
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email: inputEmail, password }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: { message?: string };
        data?: { profile?: { email: string; role: string } };
      };
      if (!res.ok || !json.ok || !json.data?.profile) {
        setError(toFriendlyErrorMessage(json.error?.message, 'Unable to sign in. Please check your credentials.'));
        return;
      }
      if (json.data.profile.role !== 'admin') {
        setError('Administrator privileges are required to sign in here.');
        return;
      }
      setEmail(json.data.profile.email);
      setStatus('authenticated');
    } catch {
      setError('Unable to reach sign-in service. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }, []);

  const logout = useCallback(async () => {
    purgeLegacyAdminTokens();
    try {
      await fetch('/api/v1/auth/logout', {
        method: 'POST',
        credentials: 'include',
      });
    } catch {
      // Ignore network errors while clearing session
    } finally {
      setEmail(null);
      setStatus('unauthenticated');
    }
  }, []);

  return { status, email, error, submitting, login, logout };
}
