import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FaqSection } from '../components/FaqSection.tsx';
import { TiltCard } from '../components/TiltCard.tsx';
import { PRICING_DATA, PRICING_FAQS } from '../data/siteData.ts';
import type { PricingPeriod } from '../../shared/types/site.ts';
import { fetchPublicPlans, type SaasPlan } from '../../studio/services/billingService.ts';

const PERIOD_TABS: ReadonlyArray<{ id: PricingPeriod; label: string }> = [
  { id: 'day', label: 'Day-wise' },
  { id: 'month', label: 'Monthly' },
  { id: 'year', label: 'Yearly' },
];

export function PricingPage() {
  const [period, setPeriod] = useState<PricingPeriod>('month');
  const [livePlans, setLivePlans] = useState<SaasPlan[]>([]);
  const activeTier = PRICING_DATA[period];

  useEffect(() => {
    void fetchPublicPlans().then(setLivePlans).catch(() => null);
  }, []);

  const periodPlans = livePlans.filter((p) => p.billing_period === period);
  const trialPlan = livePlans.find((p) => p.is_trial);

  return (
    <main className="fg-page">
      <div className="fg-wrap">
        <section className="text-center">
          <span className="fg-eyebrow">Pricing</span>
          <h1>
            Simple, <em>honest</em> pricing
          </h1>
          <p className="fg-lead !mx-auto">
            Start with a Free Trial (1 event included), pay via UPI by the day, or subscribe monthly or yearly.
          </p>

          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Link to="/login" className="fg-btn pri">
              Start {trialPlan?.trial_days ?? 14}-Day Free Trial (1 Event Free)
            </Link>
          </div>

          <div className="fg-tabs mt-8" role="tablist" aria-label="Billing interval">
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
            {periodPlans.length > 0
              ? periodPlans.map((plan, idx) => (
                  <TiltCard
                    key={plan.id}
                    reveal
                    startIn
                    className={idx === 0 && periodPlans.length > 1 ? 'fg-plan pop' : 'fg-plan'}
                  >
                    {idx === 0 && periodPlans.length > 1 && <span className="fg-tag">Most popular</span>}
                    <h3>{plan.name}</h3>
                    <div className="fg-price">
                      ₹{plan.price_inr.toLocaleString('en-IN')} <small>/{plan.billing_period}</small>
                    </div>
                    <div className="fg-save">{plan.event_limit} events · {plan.duration_days}d validity</div>
                    <ul>
                      {plan.features.map((feat) => (
                        <li key={feat}>{feat}</li>
                      ))}
                    </ul>
                    <Link
                      to={`/checkout?plan=${encodeURIComponent(plan.slug)}`}
                      className={`${idx === 0 && periodPlans.length > 1 ? 'fg-btn pri' : 'fg-btn'} text-center`}
                    >
                      Pay ₹{plan.price_inr.toLocaleString('en-IN')} with UPI
                    </Link>
                  </TiltCard>
                ))
              : activeTier.plans.map((plan) => (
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
                      to="/checkout"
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
