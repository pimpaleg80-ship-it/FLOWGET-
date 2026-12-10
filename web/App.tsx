import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { AdminShell } from '../features/fluxget/admin/components/AdminShell.tsx';
import { SiteLayout } from '../features/fluxget/site/components/SiteLayout.tsx';
import { AboutPage } from '../features/fluxget/site/pages/AboutPage.tsx';
import { FeaturesPage } from '../features/fluxget/site/pages/FeaturesPage.tsx';
import { HomePage } from '../features/fluxget/site/pages/HomePage.tsx';
import { HowItWorksPage } from '../features/fluxget/site/pages/HowItWorksPage.tsx';
import { PrivacyPage, TermsPage } from '../features/fluxget/site/pages/LegalPage.tsx';
import { PricingPage } from '../features/fluxget/site/pages/PricingPage.tsx';
import { PublicAlbumPage } from '../features/fluxget/studio/pages/PublicAlbumPage.tsx';
import { CheckoutPage } from '../features/fluxget/studio/pages/CheckoutPage.tsx';
import { CameraToCloudPage } from '../features/fluxget/camera-to-cloud/pages/CameraToCloudPage.tsx';
import { SignInPage } from '../features/fluxget/studio/pages/SignInPage.tsx';
import { StudioPage } from '../features/fluxget/studio/pages/StudioPage.tsx';

const LEGACY_HASH_ROUTES: Record<string, string> = {
  '#home': '/',
  '#features': '/features',
  '#how': '/how-it-works',
  '#pricing': '/pricing',
  '#about': '/about',
  '#privacy': '/privacy',
  '#terms': '/terms',
};

const CHATBOT_ALLOWED_PATHS = new Set([
  '/',
  '/features',
  '/how-it-works',
  '/pricing',
  '/about',
  '/privacy',
  '/terms',
  '/camera-to-cloud',
]);

function LegacyWebsiteRedirect() {
  const { hash } = useLocation();
  return <Navigate to={LEGACY_HASH_ROUTES[hash] ?? '/'} replace />;
}

function RouteSync() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    // Bounce Supabase password-recovery callbacks (even if Site URL falls back to `/`) onto /login.
    const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
    const searchParams = new URLSearchParams(search);
    const isRecoveryRedirect =
      hashParams.get('type') === 'recovery' ||
      searchParams.get('type') === 'recovery' ||
      hashParams.get('error_code') === 'otp_expired' ||
      searchParams.get('error_code') === 'otp_expired' ||
      hashParams.get('error') === 'access_denied' ||
      searchParams.get('error') === 'access_denied';
    if (isRecoveryRedirect && pathname !== '/login') {
      navigate(`/login${search}${hash}`, { replace: true });
      return;
    }

    const mapped = LEGACY_HASH_ROUTES[hash];
    if (mapped && (pathname === '/' || pathname === '/fluxget-website.html')) {
      navigate(mapped, { replace: true });
      return;
    }

    if (pathname.startsWith('/admin')) {
      document.title = 'FluxGet Admin';
    } else if (pathname.startsWith('/studio/cameras')) {
      document.title = 'Camera Setup – FLUXGET Studio';
    } else if (pathname.startsWith('/camera-to-cloud')) {
      document.title = 'Camera-to-Cloud – FLUXGET';
    } else if (pathname.startsWith('/studio')) {
      document.title = 'Studio – FLUXGET';
    } else if (pathname.startsWith('/album') || pathname.startsWith('/g/')) {
      document.title = 'Album Gallery – FLUXGET';
    } else if (pathname === '/login' || pathname === '/signin') {
      document.title = 'Sign in – FLUXGET';
    } else if (pathname === '/privacy') {
      document.title = 'Privacy Policy – FLUXGET';
    } else if (pathname === '/terms') {
      document.title = 'Terms and Conditions – FLUXGET';
    } else {
      document.title = 'FLUXGET – Share photos with one scan';
    }

    const normalizedPath = pathname.replace(/\/+$/, '') || '/';
    const showChatbot = CHATBOT_ALLOWED_PATHS.has(normalizedPath);
    const widgetRoot = document.getElementById('fluxio-chatbot-root');
    if (widgetRoot) {
      widgetRoot.style.display = showChatbot ? '' : 'none';
    }
    if (showChatbot && !document.querySelector('script[data-fluxget-chatbot="1"]')) {
      const rawUrl = (import.meta.env.VITE_CHATBOT_API_URL as string | undefined)?.trim();
      const chatbotApiUrl = (rawUrl || '/chatbot-api').replace(/\/+$/, '');
      const s = document.createElement('script');
      s.src = `${chatbotApiUrl}/static/widget.js`;
      s.dataset.fluxgetChatbot = '1';
      s.dataset.apiUrl = chatbotApiUrl;
      s.dataset.whatsapp = (import.meta.env.VITE_WHATSAPP_NUMBER as string | undefined) || '919322616210';
      s.defer = true;
      document.body.appendChild(s);
    }
  }, [pathname, search, hash, navigate]);

  return null;
}

export function App() {
  return (
    <BrowserRouter>
      <RouteSync />
      <Routes>
        <Route element={<SiteLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/features" element={<FeaturesPage />} />
          <Route path="/how-it-works" element={<HowItWorksPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
        </Route>
        <Route path="/how" element={<Navigate to="/how-it-works" replace />} />
        <Route path="/fluxget-website.html" element={<LegacyWebsiteRedirect />} />
        <Route path="/login" element={<SignInPage />} />
        <Route path="/signin" element={<Navigate to="/login" replace />} />
        <Route path="/studio" element={<StudioPage />} />
        <Route path="/studio/cameras" element={<Navigate to="/camera-to-cloud" replace />} />
        <Route path="/camera-to-cloud" element={<CameraToCloudPage />} />
        <Route path="/checkout" element={<CheckoutPage />} />
        <Route path="/checkout/:paymentId" element={<CheckoutPage />} />
        <Route path="/album/:shareToken" element={<PublicAlbumPage />} />
        <Route path="/g/:shareToken" element={<PublicAlbumPage />} />
        <Route path="/admin" element={<AdminShell />} />
        <Route path="/admin/*" element={<AdminShell />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app') && <Analytics />}
    </BrowserRouter>
  );
}
