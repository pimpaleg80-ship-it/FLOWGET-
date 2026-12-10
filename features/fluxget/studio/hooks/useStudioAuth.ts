import { useCallback, useEffect, useState } from 'react';
import { toFriendlyErrorMessage } from '../../shared/utils/errorMessage.ts';
import { csrfHeaders } from '../../shared/utils/csrf.ts';
import type { StudioSession } from '../../shared/types/studio.ts';

const STUDIO_UI_SESSION_KEY = 'fg-studio-session';

interface StoredUiMeta {
  mode: 'api';
  email: string;
  displayName: string;
}

function readStoredSession(): StudioSession | null {
  try {
    const raw = window.localStorage.getItem(STUDIO_UI_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredUiMeta & { token?: string; refreshToken?: string }>;
    if (parsed.mode === 'api' && parsed.email) {
      // Rewrite without legacy raw tokens if an older browser cache stored them.
      if (parsed.token || parsed.refreshToken) {
        saveSessionMeta({
          mode: 'api',
          email: parsed.email,
          displayName: parsed.displayName ?? parsed.email,
        });
      }
      return {
        mode: 'api',
        email: parsed.email,
        displayName: parsed.displayName ?? parsed.email,
        token: 'cookie-session',
      };
    }
    return null;
  } catch {
    return null;
  }
}

function saveSessionMeta(session: Pick<StudioSession, 'email' | 'displayName'> & { mode: 'api' } | null): void {
  try {
    if (session) {
      const meta: StoredUiMeta = {
        mode: 'api',
        email: session.email,
        displayName: session.displayName,
      };
      window.localStorage.setItem(STUDIO_UI_SESSION_KEY, JSON.stringify(meta));
    } else {
      window.localStorage.removeItem(STUDIO_UI_SESSION_KEY);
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
    let active = true;
    const validateOrHydrate = async () => {
      // Skip the API call when there's no stored session to validate.
      // Prevents 401/400 console noise on public pages for unauthenticated visitors.
      const stored = readStoredSession();
      if (!stored) {
        if (active && session) {
          saveSessionMeta(null);
          setSession(null);
        }
        return;
      }
      try {
        let res = await fetch('/api/v1/auth/me', { credentials: 'include' });
        if (res.status === 401) {
          const refRes = await fetch('/api/v1/auth/refresh', {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...csrfHeaders() },
            credentials: 'include',
            body: JSON.stringify({}),
          });
          if (refRes.ok) {
            res = await fetch('/api/v1/auth/me', { credentials: 'include' });
          }
        }
        if (!res.ok) {
          if (active && session) {
            saveSessionMeta(null);
            setSession(null);
          }
          return;
        }
        const json = (await res.json()) as {
          ok?: boolean;
          data?: { profile?: { email: string; full_name: string; role: 'admin' | 'photographer' } };
        };
        const p = json?.data?.profile;
        if (active && json?.ok && p?.email && p.role !== 'admin') {
          const restored: StudioSession = {
            mode: 'api',
            email: p.email,
            displayName: p.full_name || p.email,
            token: 'cookie-session',
          };
          saveSessionMeta(restored);
          setSession(restored);
        }
      } catch {
        // Keep UI metadata if backend is temporarily unreachable.
      }
    };
    void validateOrHydrate();
    return () => {
      active = false;
    };
    // Run once on mount; login/logout update state explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyAuthenticated = useCallback((json: AuthResponsePayload): StudioAuthResult => {
    const profile = json.data?.profile;
    if (!profile) {
      return { ok: false, error: 'Unable to complete sign-in. Please try again.' };
    }
    if (profile.role === 'admin') {
      return { ok: true, role: 'admin' };
    }
    const next: StudioSession = {
      mode: 'api',
      email: profile.email,
      displayName: profile.full_name,
      token: 'cookie-session',
    };
    saveSessionMeta(next);
    setSession(next);
    return { ok: true, role: 'photographer' };
  }, []);

  const signInWithPassword = useCallback(
    async (email: string, password: string): Promise<StudioAuthResult> => {
      try {
        const res = await fetch('/api/v1/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ email: email.trim(), password }),
        });
        const json = (await res.json()) as AuthResponsePayload;
        if (!res.ok || !json.ok || !json.data?.profile) {
          return { ok: false, error: toFriendlyErrorMessage(json.error?.message, 'Invalid email or password.') };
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
          credentials: 'include',
          body: JSON.stringify({ email: email.trim(), password, full_name: fullName.trim() }),
        });
        const json = (await res.json()) as AuthResponsePayload;
        if (!res.ok || !json.ok) {
          return { ok: false, error: toFriendlyErrorMessage(json.error?.message, 'Could not create your account. Please try again.') };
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
        credentials: 'include',
        body: JSON.stringify({
          email: email.trim(),
          redirect_to: `${window.location.origin}/login`,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: { message?: string } };
      if (!res.ok || !json.ok) {
        return { ok: false, error: toFriendlyErrorMessage(json.error?.message, 'Could not send reset email. Please try again.') };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Unable to reach sign-in service. Please try again.' };
    }
  }, []);

  const completePasswordReset = useCallback(
    async (input: {
      password: string;
      accessToken?: string;
      tokenHash?: string;
    }): Promise<{ ok: boolean; email?: string; error?: string }> => {
      try {
        const res = await fetch('/api/v1/auth/reset-password', {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...csrfHeaders() },
          credentials: 'include',
          body: JSON.stringify({
            password: input.password,
            ...(input.accessToken ? { access_token: input.accessToken } : {}),
            ...(input.tokenHash ? { token_hash: input.tokenHash } : {}),
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          data?: { email?: string | null };
          error?: { message?: string };
        };
        if (!res.ok || !json.ok) {
          return {
            ok: false,
            error: toFriendlyErrorMessage(json.error?.message, 'Could not update your password. Please try again.'),
          };
        }
        saveSessionMeta(null);
        setSession(null);
        return { ok: true, email: json.data?.email ?? undefined };
      } catch {
        return { ok: false, error: 'Unable to reach sign-in service. Please try again.' };
      }
    },
    [],
  );

  const signOut = useCallback(async () => {
    try {
      await fetch('/api/v1/auth/logout', {
        method: 'POST',
        credentials: 'include',
      });
    } catch {
      // Ignore network errors while clearing local session state
    } finally {
      saveSessionMeta(null);
      setSession(null);
    }
  }, []);

  return {
    session,
    signInWithPassword,
    signUpWithPassword,
    requestPasswordReset,
    completePasswordReset,
    signOut,
  };
}
