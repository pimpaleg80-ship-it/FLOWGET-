import { pricingFaqs } from '../../data/pricing.ts';
import { Reveal } from './usePricingMotion.tsx';

export function PricingFaq() {
  return (
    <section className="mx-auto max-w-6xl px-5 pb-12 sm:px-6 md:pb-16">
      <Reveal>
        <h2 className="text-center text-3xl font-black tracking-tight text-brand md:text-4xl">
          Frequently asked questions
        </h2>
      </Reveal>
      <div className="mt-8 grid gap-3 sm:gap-4 md:mt-10 md:grid-cols-2">
        {pricingFaqs.map((faq, idx) => (
          <Reveal key={faq.question} delay={Math.floor(idx / 2) * 90 + 90}>
            <details className="fg-faq-item group rounded-2xl border-2 border-brand-line bg-brand-tint p-4 shadow-card transition-colors hover:border-brand/40 hover:bg-brand-soft/60 open:bg-brand-soft/45 sm:p-5">
              <summary className="flex cursor-pointer items-center justify-between gap-4 text-[15px] font-bold text-brand sm:text-base">
                <span>{faq.question}</span>
                <span className="fg-faq-plus flex-none text-2xl leading-none text-brand transition" aria-hidden="true">
                  +
                </span>
              </summary>
              <p className="mt-3 rounded-xl border border-brand-line bg-white p-3.5 text-sm text-brand-deep/85">
                {faq.answer}
              </p>
            </details>
          </Reveal>
        ))}
      </div>
    </section>
  );
}
