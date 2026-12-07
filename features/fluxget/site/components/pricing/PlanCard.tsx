import type { PointerEvent } from 'react';
import { Link } from 'react-router-dom';
import { Clock } from 'lucide-react';
import type { Plan } from '../../data/pricing.ts';
import { Reveal, useCountUp, useInView } from './usePricingMotion.tsx';

interface PlanCardProps {
  plan: Plan;
  delayMs: number;
}

export function PlanCard({ plan, delayMs }: PlanCardProps) {
  const { ref: listRef, inView: listInView } = useInView<HTMLUListElement>(0.15);
  const displayPrice = useCountUp(plan.priceInr, listInView);

  const handlePointerMove = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`);
  };

  if (plan.highlighted) {
    return (
      <Reveal delay={delayMs} className="order-first flex md:order-none">
        <article
          onPointerMove={handlePointerMove}
          className="fg-plan-card fg-spot fg-spot-dark relative mt-4 flex w-full flex-col rounded-3xl border-2 border-brand-deep bg-gradient-to-b from-brand to-brand-deep p-6 text-white shadow-lift sm:p-8 md:-mt-4 md:mb-[-16px]"
        >
          <div className="absolute inset-x-0 -top-4 flex justify-center">
            <span className="fg-float fg-pulse rounded-full bg-flux-yellow px-4 py-1.5 text-[11px] font-black uppercase tracking-widest text-brand-deep shadow-lg">
              ★ Most popular
            </span>
          </div>
          <div
            className="fg-float-slow pointer-events-none absolute -right-16 -top-16 h-52 w-52 rounded-full bg-white/10 blur-2xl"
            aria-hidden="true"
          />
          <h3 className="text-sm font-extrabold uppercase tracking-[0.2em] text-flux-yellow">{plan.name}</h3>
          <p className="mt-1 text-sm text-white/80">{plan.tagline}</p>
          <div className="mt-6 flex items-end gap-2">
            <span className="text-5xl font-black tracking-tight text-white sm:text-6xl">₹{displayPrice}</span>
            <span className="pb-2 text-flux-yellow/90 font-semibold">/ month</span>
          </div>
          <span className="mt-4 inline-flex w-fit items-center gap-1.5 rounded-lg bg-white/15 px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wider text-white ring-1 ring-white/25">
            <Clock className="h-3.5 w-3.5 text-flux-yellow" aria-hidden="true" />
            {plan.galleryDays} days gallery access
          </span>
          <ul
            ref={listRef}
            className={`fg-stagger ${listInView ? 'in' : ''} mb-8 mt-7 space-y-3 border-t border-white/20 pt-7 text-sm text-white`}
          >
            {plan.features.map((feat, idx) => (
              <li key={feat} className="flex gap-3" style={{ '--i': idx } as React.CSSProperties}>
                <i className="fg-chk-y" aria-hidden="true" />
                <span>{feat}</span>
              </li>
            ))}
          </ul>
          <Link
            to={`/checkout?plan=${encodeURIComponent(plan.slug)}`}
            className="fg-shine relative mt-auto block overflow-hidden rounded-full bg-flux-yellow px-6 py-3.5 text-center text-sm font-black text-brand-deep transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-flux-yellow focus-visible:ring-offset-2 focus-visible:ring-offset-brand"
          >
            {plan.cta}
          </Link>
        </article>
      </Reveal>
    );
  }

  const isPremium = plan.id === 'premium';

  return (
    <Reveal delay={delayMs} className="flex">
      <article
        onPointerMove={handlePointerMove}
        className={`fg-plan-card fg-spot relative flex w-full flex-col rounded-3xl p-6 shadow-card transition hover:shadow-[0_24px_48px_-20px_rgba(122,11,46,.35)] sm:p-8 ${
          isPremium
            ? 'border-2 border-brand/35 border-t-[6px] border-t-brand bg-[#FFF9FB]'
            : 'border-2 border-brand-line bg-brand-tint'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold uppercase tracking-[0.2em] text-brand">{plan.name}</h3>
          {isPremium ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-flux-yellow px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-brand-deep">
              Studio Pro
            </span>
          ) : null}
        </div>
        <p className="mt-1 text-sm text-brand-dark/75">{plan.tagline}</p>
        <div className="mt-6 flex items-end gap-2">
          <span className="text-5xl font-black tracking-tight text-brand sm:text-6xl">₹{displayPrice}</span>
          <span className="pb-2 text-brand-dark/70">/ month</span>
        </div>
        <span
          className={`mt-4 inline-flex w-fit items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wider text-brand ${
            isPremium ? 'border border-brand-line bg-brand-tint' : 'border border-brand-line bg-white'
          }`}
        >
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          {plan.galleryDays} days gallery access
        </span>
        <ul
          ref={listRef}
          className={`fg-stagger ${listInView ? 'in' : ''} mb-8 mt-7 space-y-3 border-t border-brand-line pt-7 text-sm text-brand-deep`}
        >
          {plan.features.map((feat, idx) => (
            <li
              key={feat}
              className={`flex gap-3 ${isPremium ? 'rounded-xl bg-brand-tint/60 px-2.5 py-1.5' : ''}`}
              style={{ '--i': idx } as React.CSSProperties}
            >
              <i className="fg-chk" aria-hidden="true" />
              <span>{feat}</span>
            </li>
          ))}
        </ul>
        <Link
          to={`/checkout?plan=${encodeURIComponent(plan.slug)}`}
          className={`mt-auto block rounded-full px-6 py-3 text-center text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${
            isPremium
              ? 'bg-brand text-white hover:bg-brand-dark'
              : 'border-2 border-brand bg-white text-brand hover:bg-brand hover:text-white'
          }`}
        >
          {plan.cta}
        </Link>
      </article>
    </Reveal>
  );
}
