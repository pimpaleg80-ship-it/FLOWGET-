import { HORIZONTAL_STEPS } from '../data/siteData.ts';
import { useListMotionRef, useSingleMotionRef } from '../hooks/useSiteMotion.tsx';
import type { StepItem } from '../../shared/types/site.ts';

function HorizontalStepCard({ step }: { step: StepItem }) {
  const cardRef = useListMotionRef<HTMLDivElement>('hpCards');
  return (
    <div ref={cardRef} className="fg-hp group" data-n={step.num}>
      {step.image && (
        <img
          src={step.image}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 h-full w-full object-cover object-center transition-transform duration-500 ease-out group-hover:scale-[1.04]"
        />
      )}
      {step.overlay && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10"
          style={{ backgroundImage: step.overlay }}
        />
      )}
      <div className="relative z-20">
        {step.eyebrow && <span className="fg-eyebrow">{step.eyebrow}</span>}
        <h2>{step.title}</h2>
        <p>{step.description}</p>
      </div>
    </div>
  );
}

export function HorizontalSteps() {
  const hsRef = useSingleMotionRef<HTMLDivElement>('hs');
  const trackRef = useSingleMotionRef<HTMLDivElement>('hsTrack');

  return (
    <div ref={hsRef} className="fg-hs">
      <div className="fg-hs-in">
        <div ref={trackRef} className="fg-hs-track">
          {HORIZONTAL_STEPS.map((step) => (
            <HorizontalStepCard key={step.num} step={step} />
          ))}
        </div>
      </div>
    </div>
  );
}
