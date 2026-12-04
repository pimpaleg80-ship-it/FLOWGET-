import { useState, type FormEvent, type ReactNode } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import type { AdminAuthState } from '../hooks/useAdminAuth.ts';

interface AdminGuardProps {
  auth: AdminAuthState;
  children: ReactNode;
}

export function AdminGuard({ auth, children }: AdminGuardProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  if (auth.status === 'checking') {
    return (
      <div className="grid min-h-screen place-items-center px-4">
        <div className="fx-pane p-6 text-center">
          <p className="fx-m text-[13.5px]">Checking admin session…</p>
        </div>
      </div>
    );
  }

  if (auth.status === 'authenticated' || auth.status === 'demo_bypass') {
    return <>{children}</>;
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void auth.login(email.trim(), password);
  };

  return (
    <div className="grid min-h-screen place-items-center px-4">
      <div className="fx-pane fx-rise w-full max-w-md p-6">
        <div className="mb-4 flex items-center gap-3">
          <span
            className="grid h-10 w-10 place-items-center rounded-[13px]"
            style={{ background: 'var(--pill)', color: 'var(--onpill)' }}
          >
            <ShieldCheck size={20} aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-[18px] font-bold">FluxGet Admin Sign-In</h1>
            <p className="fx-f text-[12.5px]">Requires an admin account via backend auth.</p>
          </div>
        </div>

        <form className="grid gap-3" onSubmit={handleSubmit}>
          <label className="grid gap-1.5">
            <span className="fx-m text-[12.5px] font-semibold">Admin Email</span>
            <input
              type="email"
              required
              className="fx-in"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@photoai.local"
            />
          </label>
          <label className="grid gap-1.5">
            <span className="fx-m text-[12.5px] font-semibold">Password</span>
            <input
              type="password"
              required
              className="fx-in"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </label>

          {auth.error && (
            <p className="fx-shake text-[12.5px] font-semibold" style={{ color: 'var(--down)' }}>
              {auth.error}
            </p>
          )}

          <button type="submit" className="fx-btn fx-ink mt-1" disabled={auth.submitting}>
            <KeyRound size={15} aria-hidden="true" />
            {auth.submitting ? 'Signing in…' : 'Sign in as Admin'}
          </button>
        </form>

        <div className="mt-4 border-t border-[var(--line)] pt-4">
          <button type="button" className="fx-btn w-full" onClick={auth.enterDemoBypass}>
            Preview UI without login (insecure guard placeholder)
          </button>
        </div>
      </div>
    </div>
  );
}
