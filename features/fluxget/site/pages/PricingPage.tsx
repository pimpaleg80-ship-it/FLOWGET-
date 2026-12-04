import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FaqSection } from '../components/FaqSection.tsx';
import { TiltCard } from '../components/TiltCard.tsx';
import { PRICING_DATA, PRICING_FAQS } from '../data/siteData.ts';
import type { PricingPeriod } from '../../shared/types/site.ts';

const PERIOD_TABS: ReadonlyArray<{ id: PricingPeriod; label: string }> = [
  { id: 'day', label: 'Day-wise' },
  { id: 'month', label: 'Monthly' },
  { id: 'year', label: 'Yearly' },
];

export function PricingPage() {
  const [period, setPeriod] = useState<PricingPeriod>('month');
  const activeTier = PRICING_DATA[period];

  return (
    <main className="fg-page">
      <div className="fg-wrap">
        <section className="text-center">
          <span className="fg-eyebrow">Pricing</span>
          <h1>
            Simple, <em>honest</em> pricing
          </h1>
          <p className="fg-lead !mx-auto">
            Pay by the day for a single event, or subscribe monthly or yearly.
          </p>

          <div className="fg-tabs" role="tablist" aria-label="Billing interval">
            {PERIOD_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={period === tab.id}
                className={period === tab.id ? 'on' : ''}
                onClick={() => setPeriod(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="fg-plans text-left">
            {activeTier.plans.map((plan) => (
              <TiltCard
                key={plan.name}
                reveal
                startIn
                className={plan.popular ? 'fg-plan pop' : 'fg-plan'}
              >
                {plan.popular && <span className="fg-tag">Most popular</span>}
                <h3>{plan.name}</h3>
                <div className="fg-price">
                  {plan.price} <small>{activeTier.unit}</small>
                </div>
                <div className="fg-save">{plan.save ?? ''}</div>
                <ul>
                  {plan.features.map((feat) => (
                    <li key={feat}>{feat}</li>
                  ))}
                </ul>
                <Link
                  to="/pricing"
                  className={`${plan.popular ? 'fg-btn pri' : 'fg-btn'} text-center`}
                >
                  Choose {plan.name}
                </Link>
              </TiltCard>
            ))}
          </div>

          <FaqSection items={PRICING_FAQS} className="text-left" />
        </section>
      </div>
    </main>
  );
}
