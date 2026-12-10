import React, { useEffect, useState } from "react";
import { toFriendlyErrorMessage } from "../../features/fluxget/shared/utils/errorMessage.ts";
import "../styles/fluxget-studio-auth.css";

export type AuthView = "signin" | "create" | "forgot" | "reset" | "ready";

export interface FluxgetStudioAuthProps {
  /** Set true when mounted beneath your existing site navbar (hides internal top brand bar) */
  hasExternalNavbar?: boolean;
  /** Initial tab to display */
  initialView?: "signin" | "create" | "forgot" | "reset";
  /** Initial error message to display (e.g. expired recovery link) */
  initialError?: string | null;
  /** Wire to your existing Sign In handler */
  onSignIn?: (credentials: { email: string; password: string }) => Promise<void> | void;
  /** Wire to your existing Create Account handler */
  onCreateAccount?: (payload: {
    studioName: string;
    email: string;
    password: string;
  }) => Promise<void> | void;
  /** Wire to your existing Forgot Password handler */
  onForgotPassword?: (email: string) => Promise<void> | void;
  /** Wire to your password recovery completion handler; may return account email */
  onResetPassword?: (payload: { newPassword: string }) => Promise<string | void> | void;
  /** Optional custom image base path (defaults to "/images/auth") */
  imageBasePath?: string;
}

const SLIDE_FILES = [
  { file: "dslr-studio.jpg", alt: "Studio DSLR camera", altPan: false },
  { file: "wedding-gala.jpg", alt: "Wedding reception photography", altPan: true },
  { file: "wedding-qr-table.jpg", alt: "Wedding table QR card", altPan: false },
  { file: "editorial-shoot.jpg", alt: "Editorial studio shoot", altPan: true },
] as const;

const SLIDE_DURATION_MS = 7500;

export const FluxgetStudioAuth: React.FC<FluxgetStudioAuthProps> = ({
  hasExternalNavbar = true,
  initialView = "signin",
  initialError = null,
  onSignIn,
  onCreateAccount,
  onForgotPassword,
  onResetPassword,
  imageBasePath = "/images/auth",
}) => {
  const [view, setView] = useState<AuthView>(initialView);
  const [currentSlide, setCurrentSlide] = useState<number>(0);
  const [parallax, setParallax] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Form state
  const [signInEmail, setSignInEmail] = useState("");
  const [signInPassword, setSignInPassword] = useState("");
  const [showSignInPw, setShowSignInPw] = useState(false);

  const [studioName, setStudioName] = useState("");
  const [createEmail, setCreateEmail] = useState("");
  const [createPassword, setCreatePassword] = useState("");
  const [showCreatePw, setShowCreatePw] = useState(false);

  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirm, setResetConfirm] = useState("");
  const [showResetPw, setShowResetPw] = useState(false);
  const [signinNotice, setSigninNotice] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(initialError);
  const [submitting, setSubmitting] = useState(false);
  const [sessionUser, setSessionUser] = useState<{ name: string; email: string } | null>(null);

  useEffect(() => {
    if (initialView === "reset" || initialView === "forgot") {
      setView(initialView);
    }
    if (initialError) {
      setError(initialError);
    }
  }, [initialView, initialError]);

  // Auto-cycle full-screen photography
  useEffect(() => {
    const timer = window.setInterval(() => {
      setCurrentSlide((prev) => (prev + 1) % SLIDE_FILES.length);
    }, SLIDE_DURATION_MS);
    return () => window.clearInterval(timer);
  }, [currentSlide]);

  // Subtle pointer parallax on desktop
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (window.innerWidth < 1024) return;
      const x = (e.clientX / window.innerWidth - 0.5) * -10;
      const y = (e.clientY / window.innerHeight - 0.5) * -7;
      setParallax({ x, y });
    };
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    return () => window.removeEventListener("pointermove", handlePointerMove);
  }, []);

  const switchView = (next: AuthView) => {
    setError(null);
    setForgotMessage(null);
    setSigninNotice(null);
    setView(next);
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = signInEmail.trim();
    if (!email || !email.includes("@")) {
      setError("Enter a valid email address.");
      return;
    }
    if (signInPassword.length < 4) {
      setError("Enter your password.");
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      if (onSignIn) {
        await onSignIn({ email, password: signInPassword });
      } else {
        throw new Error("Sign-in is currently unavailable.");
      }
    } catch (err) {
      setError(toFriendlyErrorMessage(err, "Unable to sign in. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = studioName.trim();
    const email = createEmail.trim();
    if (!name) {
      setError("Enter your studio name.");
      return;
    }
    if (!email || !email.includes("@")) {
      setError("Enter a valid email address.");
      return;
    }
    if (createPassword.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      if (onCreateAccount) {
        await onCreateAccount({ studioName: name, email, password: createPassword });
      } else {
        throw new Error("Account creation is currently unavailable.");
      }
    } catch (err) {
      setError(toFriendlyErrorMessage(err, "Unable to create account. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = forgotEmail.trim();
    if (!email || !email.includes("@")) {
      setError("Enter a valid email address.");
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      if (onForgotPassword) {
        await onForgotPassword(email);
      }
      setForgotMessage(`Reset link sent to ${email}.`);
    } catch (err) {
      setError(toFriendlyErrorMessage(err, "Unable to send reset link. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetPassword.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (resetPassword !== resetConfirm) {
      setError("Passwords do not match.");
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      if (!onResetPassword) {
        throw new Error("Password reset is currently unavailable.");
      }
      const recoveredEmail = await onResetPassword({ newPassword: resetPassword });
      setResetPassword("");
      setResetConfirm("");
      if (typeof recoveredEmail === "string" && recoveredEmail) {
        setSignInEmail(recoveredEmail);
      }
      setView("signin");
      setSigninNotice("Your password has been updated. Sign in with your new password.");
    } catch (err) {
      setError(toFriendlyErrorMessage(err, "Could not update your password. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#0E0408] text-white selection:bg-[#FACC15] selection:text-[#78002E]">
      {/* Full-bleed animated photography backdrop */}
      <div className="flux-auth-stage" aria-hidden="true">
        <div
          className="flux-auth-parallax"
          style={{ transform: `translate3d(${parallax.x.toFixed(1)}px, ${parallax.y.toFixed(1)}px, 0)` }}
        >
          {SLIDE_FILES.map((slide, idx) => (
            <img
              key={slide.file}
              src={`${imageBasePath}/${slide.file}`}
              alt=""
              className={`flux-auth-photo ${slide.altPan ? "alt" : ""} ${
                idx === currentSlide ? "active" : ""
              }`}
            />
          ))}
        </div>
        <div className="absolute inset-0 bg-gradient-to-r from-[#120408]/40 via-transparent to-[#120408]/55" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0E0307]/75 via-transparent to-[#0E0307]/30" />
      </div>

      {/* Subtle cinema film grain */}
      <div className="flux-film-grain" aria-hidden="true" />

      {/* Foreground content (respects existing upper navbar height when hasExternalNavbar is true) */}
      <div
        className={`relative z-10 flex min-h-screen w-full flex-col justify-between px-6 sm:px-11 lg:px-16 pb-7 sm:pb-10 ${
          hasExternalNavbar ? "pt-24 sm:pt-28" : "pt-7 sm:pt-10"
        }`}
      >
        {/* Optional internal brand header (hidden when keeping your existing site navbar) */}
        {!hasExternalNavbar && (
          <header className="flex w-full items-center justify-between">
            <button
              type="button"
              onClick={() => switchView("signin")}
              className="group inline-flex items-center gap-1.5 focus:outline-none"
            >
              <span className="font-display text-[22px] font-extrabold tracking-tight text-white drop-shadow-sm">
                FLUX
              </span>
              <span className="font-display rounded-[6px] bg-[#FACC15] px-2.5 py-0.5 text-[14px] font-extrabold tracking-tight text-[#78002E] shadow-sm transition group-hover:brightness-105">
                GET
              </span>
            </button>
          </header>
        )}

        {/* Main Split: Open Editorial Left · Precision Frosted Bezel Auth Right */}
        <main className="flex w-full flex-1 flex-col items-center justify-between gap-10 py-6 lg:flex-row lg:items-end xl:items-center">
          {/* Editorial Headline + Quiet Progress Dots */}
          <div className="hidden max-w-lg flex-col justify-end space-y-5 self-end pb-3 lg:flex">
            <p className="font-display text-[34px] font-medium leading-[1.1] tracking-[-0.025em] text-white/95 drop-shadow-sm xl:text-[42px]">
              Share every{" "}
              <span className="font-serif text-[40px] font-normal italic tracking-normal text-white xl:text-[50px]">
                memory
              </span>
              <br />
              with one scan.
            </p>

            <div className="flex items-center gap-2.5" role="tablist" aria-label="Studio photography">
              {SLIDE_FILES.map((slide, idx) => (
                <button
                  key={`${slide.file}-${idx === currentSlide ? "active" : "idle"}`}
                  type="button"
                  onClick={() => setCurrentSlide(idx)}
                  aria-label={slide.alt}
                  className={`flux-slide-dot ${idx === currentSlide ? "active w-9" : "w-2.5"}`}
                >
                  <span className="flux-slide-dot-fill" />
                </button>
              ))}
            </div>
          </div>

          {/* Liquid-Glass Bezel Auth Card */}
          <section className="mx-auto w-full max-w-[412px] lg:mx-0">
            <div className="flux-bezel-shell">
              <div className="flux-bezel-frame">
                <div className="flux-bezel-core p-7 text-[#78002E] sm:p-9">
                  {(view === "signin" || view === "create") && (
                    <div className="flux-segment-track mb-7" data-active={view}>
                      <div className="flux-segment-thumb" aria-hidden="true" />
                      <button
                        type="button"
                        onClick={() => switchView("signin")}
                        className={`relative z-10 py-2 text-xs font-semibold tracking-wide transition-colors ${
                          view === "signin"
                            ? "text-white"
                            : "text-[#78002E]/65 hover:text-[#78002E]"
                        }`}
                      >
                        Sign in
                      </button>
                      <button
                        type="button"
                        onClick={() => switchView("create")}
                        className={`relative z-10 py-2 text-xs font-semibold tracking-wide transition-colors ${
                          view === "create"
                            ? "text-white"
                            : "text-[#78002E]/65 hover:text-[#78002E]"
                        }`}
                      >
                        Create account
                      </button>
                    </div>
                  )}

                  {/* SIGN IN */}
                  {view === "signin" && (
                    <div className="flux-panel-fade space-y-6">
                      <div className="space-y-1">
                        <h1 className="font-display text-[24px] font-bold tracking-[-0.02em] text-[#78002E]">
                          Welcome back
                        </h1>
                        <p className="text-[13px] text-[#78002E]/55">
                          Sign in to your studio account.
                        </p>
                      </div>

                      <form onSubmit={handleSignInSubmit} className="space-y-4" noValidate>
                        <div className="space-y-1.5">
                          <label htmlFor="flux-signin-email" className="block text-[12px] font-medium text-[#78002E]/75">
                            Email
                          </label>
                          <div className="flux-field-shell rounded-[14px] px-4 py-3">
                            <input
                              id="flux-signin-email"
                              type="email"
                              autoComplete="email"
                              required
                              value={signInEmail}
                              onChange={(e) => setSignInEmail(e.target.value)}
                              placeholder="you@studio.com"
                              className="w-full bg-transparent text-[14px] text-[#78002E] placeholder:text-[#78002E]/30 focus:outline-none"
                            />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <label htmlFor="flux-signin-password" className="block text-[12px] font-medium text-[#78002E]/75">
                              Password
                            </label>
                            <button
                              type="button"
                              onClick={() => switchView("forgot")}
                              className="text-[12px] text-[#78002E]/55 transition-colors hover:text-[#78002E]"
                            >
                              Forgot?
                            </button>
                          </div>
                          <div className="flux-field-shell flex items-center gap-2 rounded-[14px] px-4 py-3">
                            <input
                              id="flux-signin-password"
                              type={showSignInPw ? "text" : "password"}
                              autoComplete="current-password"
                              required
                              value={signInPassword}
                              onChange={(e) => setSignInPassword(e.target.value)}
                              placeholder="••••••••"
                              className="w-full bg-transparent text-[14px] text-[#78002E] placeholder:text-[#78002E]/30 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => setShowSignInPw((s) => !s)}
                              className="text-[11px] font-medium text-[#78002E]/45 transition-colors hover:text-[#78002E]"
                            >
                              {showSignInPw ? "Hide" : "Show"}
                            </button>
                          </div>
                        </div>

                        {error && (
                          <p className="rounded-xl bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-rose-600">
                            {error}
                          </p>
                        )}
                        {signinNotice && (
                          <p className="rounded-xl bg-[#FACC15]/25 px-3.5 py-2.5 text-xs text-[#78002E]">
                            {signinNotice}
                          </p>
                        )}

                        <div className="pt-1">
                          <button
                            type="submit"
                            disabled={submitting}
                            className="flux-cta-primary font-display w-full rounded-full py-3.5 text-[14px] font-semibold tracking-wide text-white disabled:opacity-60"
                          >
                            {submitting ? "Signing in..." : "Sign in"}
                          </button>
                        </div>
                      </form>
                    </div>
                  )}

                  {/* CREATE ACCOUNT */}
                  {view === "create" && (
                    <div className="flux-panel-fade space-y-5">
                      <div className="space-y-1">
                        <h1 className="font-display text-[24px] font-bold tracking-[-0.02em] text-[#78002E]">
                          Create account
                        </h1>
                        <p className="text-[13px] text-[#78002E]/55">
                          Start delivering galleries in seconds.
                        </p>
                      </div>

                      <form onSubmit={handleCreateSubmit} className="space-y-3.5" noValidate>
                        <div className="space-y-1.5">
                          <label htmlFor="flux-create-name" className="block text-[12px] font-medium text-[#78002E]/75">
                            Studio name
                          </label>
                          <div className="flux-field-shell rounded-[14px] px-4 py-3">
                            <input
                              id="flux-create-name"
                              type="text"
                              required
                              value={studioName}
                              onChange={(e) => setStudioName(e.target.value)}
                              placeholder="Atelier Studio"
                              className="w-full bg-transparent text-[14px] text-[#78002E] placeholder:text-[#78002E]/30 focus:outline-none"
                            />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label htmlFor="flux-create-email" className="block text-[12px] font-medium text-[#78002E]/75">
                            Email
                          </label>
                          <div className="flux-field-shell rounded-[14px] px-4 py-3">
                            <input
                              id="flux-create-email"
                              type="email"
                              autoComplete="email"
                              required
                              value={createEmail}
                              onChange={(e) => setCreateEmail(e.target.value)}
                              placeholder="you@studio.com"
                              className="w-full bg-transparent text-[14px] text-[#78002E] placeholder:text-[#78002E]/30 focus:outline-none"
                            />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label htmlFor="flux-create-password" className="block text-[12px] font-medium text-[#78002E]/75">
                            Password
                          </label>
                          <div className="flux-field-shell flex items-center gap-2 rounded-[14px] px-4 py-3">
                            <input
                              id="flux-create-password"
                              type={showCreatePw ? "text" : "password"}
                              autoComplete="new-password"
                              required
                              value={createPassword}
                              onChange={(e) => setCreatePassword(e.target.value)}
                              placeholder="Minimum 8 characters"
                              className="w-full bg-transparent text-[14px] text-[#78002E] placeholder:text-[#78002E]/30 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => setShowCreatePw((s) => !s)}
                              className="text-[11px] font-medium text-[#78002E]/45 transition-colors hover:text-[#78002E]"
                            >
                              {showCreatePw ? "Hide" : "Show"}
                            </button>
                          </div>
                        </div>

                        {error && (
                          <p className="rounded-xl bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-rose-600">
                            {error}
                          </p>
                        )}
                        {signinNotice && (
                          <p className="rounded-xl bg-[#FACC15]/25 px-3.5 py-2.5 text-xs text-[#78002E]">
                            {signinNotice}
                          </p>
                        )}

                        <div className="pt-1">
                          <button
                            type="submit"
                            disabled={submitting}
                            className="flux-cta-primary font-display w-full rounded-full py-3.5 text-[14px] font-semibold tracking-wide text-white disabled:opacity-60"
                          >
                            {submitting ? "Creating account..." : "Create account"}
                          </button>
                        </div>
                      </form>
                    </div>
                  )}

                  {/* FORGOT PASSWORD */}
                  {view === "forgot" && (
                    <div className="flux-panel-fade space-y-5">
                      <button
                        type="button"
                        onClick={() => switchView("signin")}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#78002E]/55 transition-colors hover:text-[#78002E]"
                      >
                        ← Back to sign in
                      </button>

                      <div className="space-y-1">
                        <h1 className="font-display text-[24px] font-bold tracking-[-0.02em] text-[#78002E]">
                          Reset password
                        </h1>
                        <p className="text-[13px] text-[#78002E]/55">
                          We&apos;ll email you a secure reset link.
                        </p>
                      </div>

                      <form onSubmit={handleForgotSubmit} className="space-y-4" noValidate>
                        <div className="space-y-1.5">
                          <label htmlFor="flux-forgot-email" className="block text-[12px] font-medium text-[#78002E]/75">
                            Email
                          </label>
                          <div className="flux-field-shell rounded-[14px] px-4 py-3">
                            <input
                              id="flux-forgot-email"
                              type="email"
                              required
                              value={forgotEmail}
                              onChange={(e) => setForgotEmail(e.target.value)}
                              placeholder="you@studio.com"
                              className="w-full bg-transparent text-[14px] text-[#78002E] placeholder:text-[#78002E]/30 focus:outline-none"
                            />
                          </div>
                        </div>

                        {error && (
                          <p className="rounded-xl bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-rose-600">
                            {error}
                          </p>
                        )}
                        {signinNotice && (
                          <p className="rounded-xl bg-[#FACC15]/25 px-3.5 py-2.5 text-xs text-[#78002E]">
                            {signinNotice}
                          </p>
                        )}
                        {forgotMessage && (
                          <p className="rounded-xl bg-[#FACC15]/25 px-3.5 py-2.5 text-xs text-[#78002E]">
                            {forgotMessage}
                          </p>
                        )}

                        <button
                          type="submit"
                          disabled={submitting}
                          className="flux-cta-primary font-display w-full rounded-full py-3.5 text-[14px] font-semibold tracking-wide text-white disabled:opacity-60"
                        >
                          {submitting ? "Sending..." : "Send reset link"}
                        </button>
                      </form>
                    </div>
                  )}

                  {/* SET NEW PASSWORD (FROM RECOVERY LINK) */}
                  {view === "reset" && (
                    <div className="flux-panel-fade space-y-5">
                      <button
                        type="button"
                        onClick={() => switchView("signin")}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#78002E]/55 transition-colors hover:text-[#78002E]"
                      >
                        ← Back to sign in
                      </button>

                      <div className="space-y-1">
                        <h1 className="font-display text-[24px] font-bold tracking-[-0.02em] text-[#78002E]">
                          Set new password
                        </h1>
                        <p className="text-[13px] text-[#78002E]/55">
                          Choose a new password for your studio account.
                        </p>
                      </div>

                      <form onSubmit={handleResetSubmit} className="space-y-4" noValidate>
                        <div className="space-y-1.5">
                          <label htmlFor="flux-reset-password" className="block text-[12px] font-medium text-[#78002E]/75">
                            New password
                          </label>
                          <div className="flux-field-shell flex items-center gap-2 rounded-[14px] px-4 py-3">
                            <input
                              id="flux-reset-password"
                              type={showResetPw ? "text" : "password"}
                              autoComplete="new-password"
                              minLength={8}
                              required
                              value={resetPassword}
                              onChange={(e) => setResetPassword(e.target.value)}
                              placeholder="Min. 8 characters"
                              className="w-full bg-transparent text-[14px] text-[#78002E] placeholder:text-[#78002E]/30 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => setShowResetPw((s) => !s)}
                              className="text-[11px] font-medium text-[#78002E]/45 transition-colors hover:text-[#78002E]"
                            >
                              {showResetPw ? "Hide" : "Show"}
                            </button>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label htmlFor="flux-reset-confirm" className="block text-[12px] font-medium text-[#78002E]/75">
                            Confirm password
                          </label>
                          <div className="flux-field-shell rounded-[14px] px-4 py-3">
                            <input
                              id="flux-reset-confirm"
                              type={showResetPw ? "text" : "password"}
                              autoComplete="new-password"
                              minLength={8}
                              required
                              value={resetConfirm}
                              onChange={(e) => setResetConfirm(e.target.value)}
                              placeholder="Re-enter password"
                              className="w-full bg-transparent text-[14px] text-[#78002E] placeholder:text-[#78002E]/30 focus:outline-none"
                            />
                          </div>
                        </div>

                        {error && (
                          <p className="rounded-xl bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-rose-600">
                            {error}
                          </p>
                        )}

                        <button
                          type="submit"
                          disabled={submitting}
                          className="flux-cta-primary font-display w-full rounded-full py-3.5 text-[14px] font-semibold tracking-wide text-white disabled:opacity-60"
                        >
                          {submitting ? "Updating password..." : "Update password"}
                        </button>
                      </form>
                    </div>
                  )}

                  {/* SIGNED IN FALLBACK STATE */}
                  {view === "ready" && sessionUser && (
                    <div className="flux-panel-fade space-y-6 py-3 text-center">
                      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[#78002E]/10 bg-[#FFF1F2] text-[#78002E]">
                        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M20 6 9 17l-5-5" />
                        </svg>
                      </div>
                      <div className="space-y-1">
                        <h1 className="font-display text-xl font-bold tracking-tight text-[#78002E]">
                          Welcome, {sessionUser.name}
                        </h1>
                        <p className="text-xs text-[#78002E]/55">{sessionUser.email}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSessionUser(null);
                          switchView("signin");
                        }}
                        className="w-full rounded-full border border-[#78002E]/15 py-3 text-xs font-semibold text-[#78002E] transition-colors hover:bg-[#FFF1F2]"
                      >
                        Sign out
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>
        </main>

        {/* Quiet Footer */}
        <footer className="flex w-full items-center justify-between text-[11px] tracking-wide text-white/45">
          <span>© 2026 FLUXGET</span>
          <span className="hidden sm:inline">Scan. Get. Done.</span>
        </footer>
      </div>
    </div>
  );
};

export default FluxgetStudioAuth;
