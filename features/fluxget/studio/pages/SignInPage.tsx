import { useLocation, useNavigate } from 'react-router-dom';
import { FluxgetStudioAuth } from '../../../../src/components/FluxgetStudioAuth.tsx';
import { SiteNav } from '../../site/components/SiteNav.tsx';
import '../../site/site.css';
import { useStudioAuth } from '../hooks/useStudioAuth.ts';

export function SignInPage() {
  const auth = useStudioAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const rawNext = new URLSearchParams(location.search).get('next');
  const safeNext = rawNext && rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : null;

  return (
    <div className="flex min-h-screen flex-col">
      <div className="fg-site relative z-50 !min-h-0">
        <SiteNav />
      </div>

      <FluxgetStudioAuth
        hasExternalNavbar={true}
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
      />
    </div>
  );
}
