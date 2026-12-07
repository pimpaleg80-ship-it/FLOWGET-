import { Link } from 'react-router-dom';
import { buildWhatsAppContactUrl } from '../../../shared/utils/whatsapp.ts';
import { Reveal } from './usePricingMotion.tsx';

export function PricingCta() {
  const whatsappUrl = buildWhatsAppContactUrl('Hi FLUXGET, I would like to activate a monthly plan.');

  return (
    <section className="mx-auto max-w-6xl px-5 pb-16 sm:px-6 md:pb-24">
      <Reveal>
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand to-brand-deep px-6 py-12 text-center text-white sm:rounded-[2rem] sm:px-8 md:py-16">
          <div
            className="fg-float-slow pointer-events-none absolute -left-10 -top-10 h-48 w-48 rounded-full bg-flux-yellow/25 blur-3xl"
            aria-hidden="true"
          />
          <h2 className="relative text-3xl font-black tracking-tight text-white sm:text-4xl md:text-5xl">
            Scan. Get. <span className="text-flux-yellow">Done.</span>
          </h2>
          <p className="relative mx-auto mt-3 max-w-md text-white/75">
            Try FLUXGET free for 14 days. No card needed, 6 images on us.
          </p>
          <div className="relative mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <Link
              to="/login"
              className="fg-shine relative overflow-hidden rounded-full bg-flux-yellow px-7 py-3.5 text-center text-sm font-black text-brand transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-flux-yellow focus-visible:ring-offset-2 focus-visible:ring-offset-brand"
            >
              Start 14-Day Free Trial
            </Link>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-full border-2 border-white/60 px-7 py-3 text-center text-sm font-bold text-white transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand"
            >
              Contact on WhatsApp
            </a>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
