import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { SiteNav } from '../../site/components/SiteNav.tsx';
import '../../site/site.css';
import { useStudioAuth } from '../hooks/useStudioAuth.ts';
import '../studio.css';

type AuthPanelMode = 'signin' | 'signup' | 'forgot';

export function SignInPage() {
  const auth = useStudioAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const rawNext = new URLSearchParams(location.search).get('next');
  const safeNext = rawNext && rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : null;

  const [mode, setMode] = useState<AuthPanelMode>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const emailInvalid = emailTouched && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const switchMode = (next: AuthPanelMode) => {
    setMode(next);
    setError(null);
    setInfo(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setEmailTouched(true);
    setError(null);
    setInfo(null);

    if (!email.trim() || emailInvalid) {
      setError('Enter a valid email address.');
      return;
    }

    if (mode === 'forgot') {
      setSubmitting(true);
      const res = await auth.requestPasswordReset(email);
      setSubmitting(false);
      if (!res.ok) {
        setError(res.error ?? 'Reset request failed.');
        return;
      }
      setInfo('If an account exists for that email, a reset link has been sent.');
      return;
    }

    if (mode === 'signup') {
      if (!fullName.trim() || password.length < 8) {
        setError('Enter your name and a password of at least 8 characters.');
        return;
      }
      setSubmitting(true);
      const res = await auth.signUpWithPassword(email, password, fullName);
      setSubmitting(false);
      if (!res.ok) {
        setError(res.error ?? 'Sign up failed');
        return;
      }
      if (res.confirmationRequired) {
        setMode('signin');
        setPassword('');
        setInfo('Account created! Check your email to confirm your address, then sign in.');
        return;
      }
      navigate(safeNext ?? '/studio');
      return;
    }

    if (!password) {
      setError('Enter your email and password.');
      return;
    }
    setSubmitting(true);
    const res = await auth.signInWithPassword(email, password);
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error ?? 'Sign in failed');
      return;
    }
    navigate(res.role === 'admin' ? '/admin' : (safeNext ?? '/studio'));
  };

  return (
    <div className="flex min-h-screen flex-col bg-white">
      <div className="fg-site !min-h-0">
        <SiteNav />
      </div>

      <main className="fg-studio flex flex-1 items-center justify-center bg-white px-5 py-12">
        <section
          aria-label="Account authentication"
          className="w-full max-w-[380px]"
        >
          <div className="mb-7 text-center">
            <h1 className="!m-0 !text-[28px] font-bold tracking-tight" style={{ color: 'var(--maroon)' }}>
              {mode === 'signup'
                ? 'Create account'
                : mode === 'forgot'
                  ? 'Reset password'
                  : 'Sign in'}
            </h1>
            <p className="mt-1.5 mb-0 text-[14px]" style={{ color: 'var(--muted)' }}>
              {mode === 'signup'
                ? 'Start your FLUXGET studio account.'
                : mode === 'forgot'
                  ? 'We will send a reset link to your email.'
                  : 'Access your FLUXGET studio.'}
            </p>
          </div>

          <form className="grid gap-4" onSubmit={(e) => void handleSubmit(e)} noValidate>
                {mode === 'signup' && (
                  <div className="grid gap-1.5">
                    <label htmlFor="signin-name" className="text-[13.5px] font-semibold">
                      Full name / Studio name
                    </label>
                    <input
                      id="signin-name"
                      type="text"
                      autoComplete="name"
                      required
                      className="fg-studio-input"
                      placeholder="Aarav Studio"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                    />
                  </div>
                )}

                <div className="grid gap-1.5">
                  <label htmlFor="signin-email" className="text-[13.5px] font-semibold">
                    Email address
                  </label>
                  <input
                    id="signin-email"
                    type="email"
                    autoComplete="email"
                    required
                    className="fg-studio-input"
                    placeholder="photographer@studio.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onBlur={() => setEmailTouched(true)}
                    aria-invalid={emailInvalid}
                  />
                  {emailInvalid && (
                    <p className="m-0 text-[12.5px]" style={{ color: 'var(--maroon)' }}>
                      Enter a valid email address.
                    </p>
                  )}
                </div>

                {mode !== 'forgot' && (
                  <div className="grid gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="signin-password" className="text-[13.5px] font-semibold">
                        Password
                      </label>
                      {mode === 'signin' && (
                        <button
                          type="button"
                          onClick={() => switchMode('forgot')}
                          className="!border-0 !bg-transparent !p-0 !text-[12.5px] !font-medium underline underline-offset-4"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id="signin-password"
                        type={showPass ? 'text' : 'password'}
                        autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                        required
                        className="fg-studio-input pr-11"
                        placeholder={mode === 'signup' ? 'Minimum 8 characters' : 'Enter your password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        aria-label={showPass ? 'Hide password' : 'Show password'}
                        onClick={() => setShowPass((v) => !v)}
                        className="!absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center !border-0 !bg-transparent !p-0"
                      >
                        {showPass ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                      </button>
                    </div>
                  </div>
                )}

                {info && (
                  <p
                    role="status"
                    className="m-0 rounded-xl px-3 py-2 text-[13px] font-semibold"
                    style={{ background: '#F6F1F2', color: '#790D32' }}
                  >
                    {info}
                  </p>
                )}

                {error && (
                  <p
                    role="alert"
                    className="m-0 rounded-xl border px-3 py-2 text-[13px] font-medium"
                    style={{
                      borderColor: 'var(--pink)',
                      background: 'var(--blush)',
                      color: 'var(--maroon)',
                    }}
                  >
                    {error}
                  </p>
                )}

            <button
              type="submit"
              disabled={submitting}
              className="fg-btn pri flex w-full items-center justify-center gap-2 !py-2.5"
            >
              {submitting
                ? 'Please wait…'
                : mode === 'signup'
                  ? 'Create account'
                  : mode === 'forgot'
                    ? 'Send reset link'
                    : 'Sign in'}
            </button>
          </form>

          <div className="mt-6 text-center text-[13.5px]" style={{ color: 'var(--muted)' }}>
            {mode === 'signin' ? (
              <>
                Don&apos;t have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('signup')}
                  className="!border-0 !bg-transparent !p-0 font-semibold underline underline-offset-4"
                  style={{ color: 'var(--maroon)' }}
                >
                  Create account
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="!border-0 !bg-transparent !p-0 font-semibold underline underline-offset-4"
                  style={{ color: 'var(--maroon)' }}
                >
                  Sign in
                </button>
              </>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
