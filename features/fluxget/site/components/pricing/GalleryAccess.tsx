import { plans } from '../../data/pricing.ts';
import { Reveal } from './usePricingMotion.tsx';

export function GalleryAccess() {
  return (
    <section className="mx-auto max-w-6xl px-5 pb-12 sm:px-6 md:pb-16">
      <Reveal>
        <div className="overflow-hidden rounded-3xl border-2 border-brand-deep bg-gradient-to-br from-brand to-brand-deep p-6 text-white shadow-lift sm:rounded-[2rem] sm:p-10">
          <div className="text-center">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-extrabold uppercase tracking-widest text-flux-yellow">
              Album retention window
            </span>
            <h2 className="mt-3 text-3xl font-black tracking-tight text-white md:text-4xl">
              How long is a gallery live?
            </h2>
            <p className="mx-auto mt-2 max-w-lg text-sm text-white/80 sm:text-base">
              Every gallery stays online for the window your plan includes.
            </p>
          </div>

          <div className="mt-8 grid divide-y divide-brand-soft/20 rounded-2xl border border-brand-soft/25 bg-brand-deep/40 md:grid-cols-3 md:divide-x md:divide-y-0">
            {plans.map((plan) => (
              <div key={plan.id} className="flex flex-col items-center justify-center px-6 py-6 text-center">
                <span className="text-xs font-extrabold uppercase tracking-[0.2em] text-brand-soft">
                  {plan.name}
                </span>
                <p className="mt-2 text-3xl font-black tracking-tight text-flux-yellow sm:text-4xl">
                  {plan.galleryDays} DAYS
                </p>
                <p className="mt-1.5 text-xs text-white/75">{plan.tagline}</p>
              </div>
            ))}
          </div>

          <p className="mt-6 text-center text-sm text-white/80">
            When gallery access expires, the gallery is removed from FLUXGET. Your original Google Drive photos remain untouched.
          </p>
        </div>
      </Reveal>
    </section>
  );
}
