import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FluxgetStudioAuth } from '../../../../src/components/FluxgetStudioAuth.tsx';
import { SiteNav } from '../../site/components/SiteNav.tsx';
import '../../site/site.css';
import { useStudioAuth } from '../hooks/useStudioAuth.ts';

interface RecoveryState {
  accessToken?: string;
  tokenHash?: string;
  error?: string;
}

function parseRecoveryFromUrl(search: string, hash: string): RecoveryState {
  const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const searchParams = new URLSearchParams(search);
  const type = hashParams.get('type') ?? searchParams.get('type');
  const accessToken = hashParams.get('access_token') ?? undefined;
  const tokenHash = searchParams.get('token_hash') ?? hashParams.get('token_hash') ?? undefined;
  const errorCode = hashParams.get('error_code') ?? searchParams.get('error_code');
  const rawError =
    hashParams.get('error_description') ??
    hashParams.get('error') ??
    searchParams.get('error_description') ??
    searchParams.get('error');

  if (type === 'recovery' && (accessToken || tokenHash)) {
    return { accessToken, tokenHash };
  }
  if (errorCode === 'otp_expired') {
    return { error: 'This password reset link has expired. Enter your email to request a new link.' };
  }
  if (type === 'recovery' || (rawError && /access_denied|expired|invalid|token/i.test(rawError))) {
    return { error: 'This password reset link is invalid or has expired. Enter your email to request a new link.' };
  }
  return {};
}

export function SignInPage() {
  const auth = useStudioAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const rawNext = searchParams.get('next');
  const safeNext = rawNext && rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : null;

  const [recovery, setRecovery] = useState<RecoveryState>(() =>
    parseRecoveryFromUrl(location.search, location.hash),
  );

  useEffect(() => {
    const parsed = parseRecoveryFromUrl(location.search, location.hash);
    if (parsed.accessToken || parsed.tokenHash || parsed.error) {
      // Remove one-time tokens/error fragments from URL history without mutating React state.
      window.history.replaceState(null, '', safeNext ? `/login?next=${encodeURIComponent(safeNext)}` : '/login');
    }
  }, [location.search, location.hash, safeNext]);

  const initialView = recovery.accessToken || recovery.tokenHash ? 'reset' : recovery.error ? 'forgot' : 'signin';

  return (
    <div className="flex min-h-screen flex-col">
      <div className="fg-site relative z-50 !min-h-0">
        <SiteNav />
      </div>

      <FluxgetStudioAuth
        hasExternalNavbar={true}
        initialView={initialView}
        initialError={recovery.error ?? null}
        onSignIn={async ({ email, password }) => {
          const res = await auth.signInWithPassword(email, password);
          if (!res.ok) {
            throw new Error(res.error ?? 'Sign in failed');
          }
          navigate(res.role === 'admin' ? '/admin' : (safeNext ?? '/studio'));
        }}
        onCreateAccount={async ({ studioName, email, password }) => {
          const res = await auth.signUpWithPassword(email, password, studioName);
          if (!res.ok) {
            throw new Error(res.error ?? 'Sign up failed');
          }
          if (res.confirmationRequired) {
            throw new Error('Account created! Check your email to confirm your address, then sign in.');
          }
          navigate(safeNext ?? '/studio');
        }}
        onForgotPassword={async (email) => {
          const res = await auth.requestPasswordReset(email);
          if (!res.ok) {
            throw new Error(res.error ?? 'Reset request failed.');
          }
        }}
        onResetPassword={async ({ newPassword }) => {
          const res = await auth.completePasswordReset({
            password: newPassword,
            accessToken: recovery.accessToken,
            tokenHash: recovery.tokenHash,
          });
          if (!res.ok) {
            throw new Error(res.error ?? 'Could not update your password. Please request a new reset link.');
          }
          setRecovery({});
          return res.email;
        }}
      />
    </div>
  );
}
