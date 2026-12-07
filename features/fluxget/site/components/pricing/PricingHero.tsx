import { Link } from 'react-router-dom';
import { ArrowRight, Check, MessageCircle } from 'lucide-react';
import { trustPoints } from '../../data/pricing.ts';
import { buildWhatsAppContactUrl } from '../../../shared/utils/whatsapp.ts';
import { Reveal } from './usePricingMotion.tsx';

export function PricingHero() {
  const whatsappUrl = buildWhatsAppContactUrl('Hi FLUXGET, I have a question about monthly plans.');

  return (
    <section className="relative overflow-hidden border-b border-brand-line bg-brand-tint">
      <div className="fg-grid-bg absolute inset-0 opacity-60" aria-hidden="true" />
      <div
        className="pointer-events-none absolute -top-32 left-1/2 h-[420px] w-[820px] -translate-x-1/2 rounded-full bg-brand-soft/80 blur-3xl"
        aria-hidden="true"
      />
      <div className="relative mx-auto max-w-4xl px-5 pb-12 pt-14 text-center sm:px-6 sm:pt-20 md:pb-16 md:pt-28">
        <Reveal>
          <span className="inline-flex items-center gap-2 rounded-full border border-brand-line bg-white px-4 py-1.5 text-xs font-bold uppercase tracking-widest text-brand shadow-card">
            <span className="h-2 w-2 rounded-full bg-flux-yellow ring-2 ring-brand" aria-hidden="true" />
            Monthly plans
          </span>
        </Reveal>

        <Reveal delay={90}>
          <h1 className="mt-6 text-[2.6rem] font-black leading-[1.05] tracking-tight text-brand sm:text-6xl md:text-7xl">
            Simple, honest{' '}
            <span className="relative inline-block">
              pricing.
              <span className="absolute -bottom-1 left-0 -z-10 h-3 w-full rounded bg-flux-yellow/80" aria-hidden="true" />
            </span>
          </h1>
        </Reveal>

        <Reveal delay={180}>
          <p className="mx-auto mt-5 max-w-2xl text-base font-medium text-brand sm:mt-6 sm:text-lg md:text-xl">
            Unlimited events. Your own Google Drive. One affordable monthly plan.
          </p>
        </Reveal>

        <Reveal delay={270}>
          <p className="mx-auto mt-3 max-w-xl text-sm text-brand-dark/80 sm:text-base">
            Create as many event galleries as you need. Each gallery stays accessible according to your selected plan.
          </p>
        </Reveal>

        <Reveal delay={360}>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[13px] font-semibold text-brand sm:mt-7 sm:text-sm">
            {trustPoints.map((point) => (
              <span key={point} className="flex items-center gap-1.5">
                <Check className="h-4 w-4" aria-hidden="true" />
                {point}
              </span>
            ))}
          </div>
        </Reveal>

        <Reveal delay={450}>
          <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:mt-9 sm:flex-row sm:items-center">
            <Link
              to="/login"
              className="group inline-flex flex-wrap items-center justify-center gap-2 rounded-full bg-brand px-6 py-3.5 text-sm font-bold text-white shadow-lift transition hover:-translate-y-0.5 hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 sm:px-7"
            >
              Start 14-Day Free Trial
              <span className="fg-pulse rounded-full bg-flux-yellow px-2 py-0.5 text-[11px] font-extrabold text-brand">
                6 images free
              </span>
              <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden="true" />
            </Link>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-full border-2 border-brand bg-white px-6 py-3 text-sm font-bold text-brand transition hover:bg-brand-soft/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 sm:px-7"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              Contact on WhatsApp
            </a>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
