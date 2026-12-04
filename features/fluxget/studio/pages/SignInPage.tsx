import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, FolderUp, QrCode, ScanFace, Sparkles } from 'lucide-react';
import { SiteFooter } from '../../site/components/SiteFooter.tsx';
import { SiteNav } from '../../site/components/SiteNav.tsx';
import '../../site/site.css';
import { useStudioAuth } from '../hooks/useStudioAuth.ts';
import '../studio.css';

type AuthPanelMode = 'signin' | 'signup' | 'forgot';

const HIGHLIGHTS = [
  {
    Icon: FolderUp,
    accent: 'var(--maroon)',
    title: 'Upload once in original quality',
    desc: 'Drop whole event folders without resizing or duplicate uploads.',
  },
  {
    Icon: QrCode,
    accent: 'var(--pink)',
    title: 'Print-ready QR in one click',
    desc: 'Share publicly or protect with a 4-digit PIN before publishing.',
  },
  {
    Icon: ScanFace,
    accent: 'var(--yellow)',
    title: 'Optional guest selfie finder',
    desc: 'Guests scan and find their own photos on your terms.',
  },
] as const;

export function SignInPage() {
  const auth = useStudioAuth();
  const navigate = useNavigate();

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
      navigate('/studio');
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
    navigate(res.role === 'admin' ? '/admin' : '/studio');
  };

  const handleDemo = () => {
    auth.signInDemo();
    navigate('/studio');
  };

  return (
    <div className="flex min-h-screen flex-col bg-white">
      <div className="fg-site !min-h-0">
        <SiteNav />
      </div>

      <main className="fg-studio flex flex-1 items-center py-12">
        <div className="fg-wrap w-full">
          <div className="grid w-full items-center gap-12 lg:grid-cols-[1.05fr_0.95fr]">
            <div className="grid gap-6">
              <div>
                <span className="fg-eyebrow">Studio Portal</span>
                <h1>
                  Run every album with <em>one scan.</em>
                </h1>
                <p className="fg-lead">
                  Sign in or create your photographer account via Supabase Auth, or launch Demo Studio with sample events ready to try.
                </p>
              </div>

              <div className="grid gap-3.5">
                {HIGHLIGHTS.map(({ Icon, accent, title, desc }) => (
                  <div key={title} className="fg-studio-card flex items-start gap-4 p-4">
                    <span
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-full"
                      style={{
                        background: accent === 'var(--yellow)' ? 'var(--yellow)' : 'var(--blush)',
                        color: 'var(--maroon)',
                      }}
                    >
                      <Icon size={18} aria-hidden="true" />
                    </span>
                    <div>
                      <div className="text-[16px] font-semibold" style={{ color: 'var(--maroon)' }}>
                        {title}
                      </div>
                      <p className="m-0 text-[14px]" style={{ color: 'var(--muted)' }}>
                        {desc}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <section
              aria-label="Account authentication"
              className="fg-studio-card !rounded-[28px] p-6 sm:p-8"
              style={{ boxShadow: '0 24px 60px -30px rgba(74, 6, 27, 0.2)' }}
            >
              <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="!m-0 text-[24px] font-bold">
                    {mode === 'signup'
                      ? 'Create studio account'
                      : mode === 'forgot'
                        ? 'Reset password'
                        : 'Welcome back'}
                  </h2>
                  <p className="mt-1 mb-0 text-[14px]" style={{ color: 'var(--muted)' }}>
                    Create albums, upload photos, and share QR passes.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {auth.authMode === 'supabase' && (
                    <span className="fg-studio-chip">Supabase Auth</span>
                  )}
                  <span className="fg-studio-chip live">Demo ready</span>
                </div>
              </div>

              <button
                type="button"
                className="fg-btn pri flex w-full items-center justify-center gap-2 !py-3"
                onClick={handleDemo}
              >
                <Sparkles size={16} aria-hidden="true" />
                Open Demo Studio (1-Click)
                <ArrowRight size={15} aria-hidden="true" />
              </button>
              <p className="mt-2.5 text-center text-[12.5px]" style={{ color: 'var(--muted)' }}>
                Loads sample events and browser uploads immediately — no account needed.
              </p>

              <div
                className="my-5 flex items-center gap-3 text-[12px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--muted)' }}
              >
                <span className="h-px flex-1" style={{ background: 'var(--line)' }} />
                or use account
                <span className="h-px flex-1" style={{ background: 'var(--line)' }} />
              </div>

              {mode !== 'forgot' && (
                <div
                  className="mb-4 inline-flex w-full rounded-full p-1"
                  style={{ background: 'var(--blush)' }}
                  role="tablist"
                  aria-label="Authentication mode"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'signin'}
                    className={`fg-btn flex-1 !border-0 !py-2 !text-[13px] ${mode === 'signin' ? 'pri' : '!bg-transparent'}`}
                    onClick={() => switchMode('signin')}
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'signup'}
                    className={`fg-btn flex-1 !border-0 !py-2 !text-[13px] ${mode === 'signup' ? 'pri' : '!bg-transparent'}`}
                    onClick={() => switchMode('signup')}
                  >
                    Create account
                  </button>
                </div>
              )}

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
                    style={{ background: 'var(--yellow)', color: 'var(--maroon-d)' }}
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
                  className="fg-btn flex w-full items-center justify-center gap-2 !py-2.5"
                >
                  {submitting
                    ? 'Please wait…'
                    : mode === 'signup'
                      ? 'Create account'
                      : mode === 'forgot'
                        ? 'Send reset link'
                        : 'Sign in'}
                </button>

                {mode === 'forgot' && (
                  <button
                    type="button"
                    onClick={() => switchMode('signin')}
                    className="!border-0 !bg-transparent !py-1 !text-[13px] underline underline-offset-4"
                  >
                    Back to sign in
                  </button>
                )}
              </form>

              <div
                className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-[13px]"
                style={{ borderColor: 'var(--line)', color: 'var(--muted)' }}
              >
                <span>Platform admin?</span>
                <Link
                  to="/admin"
                  className="font-semibold underline underline-offset-4 hover:opacity-80"
                  style={{ color: 'var(--maroon)' }}
                >
                  Open Admin Console
                </Link>
              </div>
            </section>
          </div>
        </div>
      </main>

      <div className="fg-site !min-h-0">
        <SiteFooter />
      </div>
    </div>
  );
}
