import { plans } from '../../data/pricing.ts';
import { PlanCard } from './PlanCard.tsx';
import { Reveal } from './usePricingMotion.tsx';

export function PricingPlans() {
  return (
    <section className="mx-auto max-w-6xl px-5 pb-10 pt-10 sm:px-6 md:pt-12" aria-label="Monthly subscription plans">
      <div className="grid items-stretch gap-8 md:grid-cols-3 md:gap-6">
        {plans.map((plan, idx) => (
          <PlanCard key={plan.id} plan={plan} delayMs={(idx + 1) * 90} />
        ))}
      </div>
      <Reveal>
        <p className="mt-8 px-2 text-center text-sm font-medium text-brand-dark/80 md:mt-10">
          All prices in INR. Cancel anytime. Upgrade or switch plans whenever you need.
        </p>
      </Reveal>
    </section>
  );
}
