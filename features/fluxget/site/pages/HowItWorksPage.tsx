import { Link } from 'react-router-dom';
import { ZoomBand } from '../components/ZoomBand.tsx';
import { HOW_IT_WORKS_STEPS } from '../data/siteData.ts';
import { useListMotionRef } from '../hooks/useSiteMotion.tsx';
import type { StepItem } from '../../shared/types/site.ts';

function StepCard({ step }: { step: StepItem }) {
  const stepRef = useListMotionRef<HTMLDivElement>('steps');
  return (
    <div ref={stepRef} className="fg-step">
      <div className="fg-n">{step.num}</div>
      <div>
        <h3>{step.title}</h3>
        <p>{step.description}</p>
      </div>
    </div>
  );
}

export function HowItWorksPage() {
  return (
    <main className="fg-page">
      <div className="fg-wrap">
        <section>
          <span className="fg-eyebrow">How it works</span>
          <h1>
            Four steps. <em>Zero friction.</em>
          </h1>
          <p className="fg-lead">Scroll to watch the flow come together.</p>
          <div className="fg-steps">
            {HOW_IT_WORKS_STEPS.map((step) => (
              <StepCard key={step.num} step={step} />
            ))}
          </div>
          <ZoomBand style={{ marginTop: '80px' }}>
            <h2>
              That’s it. <em>Really.</em>
            </h2>
            <Link to="/pricing" className="fg-btn pri">
              Pick a plan
            </Link>
          </ZoomBand>
        </section>
      </div>
    </main>
  );
}
