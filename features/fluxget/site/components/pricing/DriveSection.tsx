import { HardDrive } from 'lucide-react';
import { driveSteps } from '../../data/pricing.ts';
import { Reveal, useInView } from './usePricingMotion.tsx';

export function DriveSection() {
  const { ref, inView } = useInView<HTMLOListElement>(0.15);

  return (
    <section className="mx-auto max-w-6xl px-5 py-12 sm:px-6 md:py-16">
      <Reveal>
        <div className="relative overflow-hidden rounded-3xl border-2 border-brand-line bg-brand-soft p-6 sm:rounded-[2rem] sm:p-8 md:p-14">
          <div
            className="fg-float-slow pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-flux-yellow/45 blur-3xl"
            aria-hidden="true"
          />
          <div className="relative grid items-center gap-10 md:grid-cols-2">
            <div>
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-full bg-white text-brand shadow-card ring-1 ring-brand-line">
                  <HardDrive className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1 text-xs font-extrabold uppercase tracking-widest text-brand">
                  <span className="h-2 w-2 rounded-full bg-flux-yellow ring-1 ring-brand" aria-hidden="true" />
                  Zero lock-in
                </span>
              </div>
              <h2 className="mt-4 text-3xl font-black tracking-tight text-brand sm:text-4xl md:text-5xl">
                Your photos.
                <br />
                Your Google Drive.
              </h2>
              <p className="mt-4 max-w-md text-brand-deep/85">
                FLUXGET galleries connect to your Google Drive. Your original photos remain stored in your account, and your Google Drive storage quota applies.
              </p>
              <ul className="mt-6 space-y-2 text-sm font-semibold text-brand">
                <li className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-flux-yellow ring-1 ring-brand" aria-hidden="true" />
                  We never hold your originals hostage
                </li>
                <li className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-flux-yellow ring-1 ring-brand" aria-hidden="true" />
                  Pay for the gallery, not for gigabytes
                </li>
              </ul>
            </div>

            <div className="rounded-3xl border-2 border-brand-line bg-white p-6 shadow-card">
              <ol ref={ref} className="relative space-y-5">
                <span
                  aria-hidden="true"
                  className={`fg-draw ${inView ? 'in' : ''} absolute left-[19px] top-6 h-[calc(100%-3rem)] w-0.5 bg-gradient-to-b from-brand to-flux-yellow`}
                />
                {driveSteps.map((s) => (
                  <Reveal key={s.step} delay={s.step * 180}>
                    <li className="relative flex items-center gap-4">
                      <span
                        className={`z-10 grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-black ${
                          s.accent ? 'bg-flux-yellow text-brand-deep' : 'bg-brand text-white'
                        }`}
                      >
                        {s.step}
                      </span>
                      <div>
                        <p className="font-bold text-brand">{s.title}</p>
                        <p className="text-sm text-brand-dark/75">{s.description}</p>
                      </div>
                    </li>
                  </Reveal>
                ))}
              </ol>
            </div>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
