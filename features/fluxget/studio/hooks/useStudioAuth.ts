import { useCallback, useEffect, useState } from 'react';
import type { StudioSession } from '../../shared/types/studio.ts';

const STUDIO_SESSION_KEY = 'fg-studio-session';

function readStoredSession(): StudioSession | null {
  try {
    const raw = window.localStorage.getItem(STUDIO_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StudioSession>;
    if (parsed.mode === 'api' && parsed.token && parsed.email) {
      return {
        mode: 'api',
        email: parsed.email,
        displayName: parsed.displayName ?? parsed.email,
        token: parsed.token,
        refreshToken: parsed.refreshToken,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function saveSession(session: StudioSession | null): void {
  try {
    if (session) {
      window.localStorage.setItem(STUDIO_SESSION_KEY, JSON.stringify(session));
    } else {
      window.localStorage.removeItem(STUDIO_SESSION_KEY);
    }
  } catch {
    // Ignore storage quota/access errors.
  }
}

export interface StudioAuthResult {
  ok: boolean;
  role?: 'admin' | 'photographer';
  confirmationRequired?: boolean;
  error?: string;
}

interface AuthResponsePayload {
  ok?: boolean;
  error?: { message?: string };
  data?: {
    access_token?: string | null;
    refresh_token?: string | null;
    confirmation_required?: boolean;
    profile?: { email: string; full_name: string; role: 'admin' | 'photographer' };
  };
}

export function useStudioAuth() {
  const [session, setSession] = useState<StudioSession | null>(readStoredSession);

  useEffect(() => {
    if (session) return;
    let active = true;
    fetch('/api/v1/auth/me', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { ok?: boolean; data?: { profile?: { email: string; full_name: string; role: 'admin' | 'photographer' } } } | null) => {
        const p = json?.data?.profile;
        if (active && json?.ok && p?.email && p.role !== 'admin') {
          const restored: StudioSession = {
            mode: 'api',
            email: p.email,
            displayName: p.full_name || p.email,
            token: 'cookie-session',
          };
          saveSession(restored);
          setSession(restored);
        }
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [session]);

  useEffect(() => {
    if (!session || session.mode !== 'api' || !session.token) return;
    let active = true;
    const validate = async () => {
      try {
        const headers: Record<string, string> = {};
        if (session.token !== 'cookie-session') {
          headers.authorization = `Bearer ${session.token}`;
        }
        const res = await fetch('/api/v1/auth/me', {
          headers,
          credentials: 'same-origin',
        });
        if (res.ok) return;

        // Try refreshing via Supabase refresh token before dropping the session.
        if (res.status === 401 && session.refreshToken) {
          const refRes = await fetch('/api/v1/auth/refresh', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ refresh_token: session.refreshToken }),
          });
          const refJson = (await refRes.json().catch(() => null)) as AuthResponsePayload | null;
          if (refRes.ok && refJson?.ok && refJson.data?.access_token && active) {
            const refreshed: StudioSession = {
              ...session,
              token: refJson.data.access_token,
              refreshToken: refJson.data.refresh_token ?? session.refreshToken,
            };
            saveSession(refreshed);
            setSession(refreshed);
            return;
          }
        }

        if (active) {
          saveSession(null);
          setSession(null);
        }
      } catch {
        // Keep session if backend is temporarily unreachable.
      }
    };
    void validate();
    return () => {
      active = false;
    };
  }, [session]);

  const applyAuthenticated = useCallback((json: AuthResponsePayload): StudioAuthResult => {
    const profile = json.data?.profile;
    const accessToken = json.data?.access_token;
    if (!profile || !accessToken) {
      return { ok: false, error: 'Unable to complete sign-in. Please try again.' };
    }
    if (profile.role === 'admin') {
      try {
        window.localStorage.setItem('fg-admin-jwt', accessToken);
        if (json.data?.refresh_token) {
          window.localStorage.setItem('fg-admin-refresh', json.data.refresh_token);
        }
      } catch {
        // Ignore storage error.
      }
      return { ok: true, role: 'admin' };
    }
    const next: StudioSession = {
      mode: 'api',
      email: profile.email,
      displayName: profile.full_name,
      token: accessToken,
      refreshToken: json.data?.refresh_token ?? undefined,
    };
    saveSession(next);
    setSession(next);
    return { ok: true, role: 'photographer' };
  }, []);

  const signInWithPassword = useCallback(
    async (email: string, password: string): Promise<StudioAuthResult> => {
      try {
        const res = await fetch('/api/v1/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ email: email.trim(), password }),
        });
        const json = (await res.json()) as AuthResponsePayload;
        if (!res.ok || !json.ok || !json.data?.access_token || !json.data.profile) {
          return { ok: false, error: json.error?.message ?? 'Invalid email or password' };
        }
        return applyAuthenticated(json);
      } catch {
        return {
          ok: false,
          error: 'Unable to reach sign-in service. Please try again.',
        };
      }
    },
    [applyAuthenticated],
  );

  const signUpWithPassword = useCallback(
    async (email: string, password: string, fullName: string): Promise<StudioAuthResult> => {
      try {
        const res = await fetch('/api/v1/auth/signup', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: email.trim(), password, full_name: fullName.trim() }),
        });
        const json = (await res.json()) as AuthResponsePayload;
        if (!res.ok || !json.ok) {
          return { ok: false, error: json.error?.message ?? 'Sign up failed' };
        }
        if (json.data?.confirmation_required || !json.data?.access_token) {
          return { ok: true, confirmationRequired: true };
        }
        return applyAuthenticated(json);
      } catch {
        return {
          ok: false,
          error: 'Unable to reach sign-in service. Please try again.',
        };
      }
    },
    [applyAuthenticated],
  );

  const requestPasswordReset = useCallback(async (email: string): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch('/api/v1/auth/forgot-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          redirect_to: `${window.location.origin}/login`,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: { message?: string } };
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error?.message ?? 'Failed to request password reset' };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Unable to reach sign-in service. Please try again.' };
    }
  }, []);

  const signOut = useCallback(() => {
    if (session?.mode === 'api' && session.token) {
      const headers: Record<string, string> = {};
      if (session.token !== 'cookie-session') {
        headers.authorization = `Bearer ${session.token}`;
      }
      void fetch('/api/v1/auth/logout', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
      }).catch(() => null);
    }
    saveSession(null);
    setSession(null);
  }, [session]);

  return {
    session,
    signInWithPassword,
    signUpWithPassword,
    requestPasswordReset,
    signOut,
  };
}
