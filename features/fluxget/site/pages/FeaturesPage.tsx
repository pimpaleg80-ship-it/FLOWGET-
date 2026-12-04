import { TiltCard } from '../components/TiltCard.tsx';
import { FEATURES_LIST } from '../data/siteData.ts';

export function FeaturesPage() {
  return (
    <main className="fg-page">
      <div className="fg-wrap">
        <section>
          <span className="fg-eyebrow">Features</span>
          <h1>
            Everything you need to <em>deliver fast.</em>
          </h1>
          <p className="fg-lead">
            Simple for guests, powerful for photographers, organisers and small businesses.
          </p>
          <div className="fg-grid3">
            {FEATURES_LIST.map((feat) => (
              <TiltCard key={feat.num}>
                <h3>{feat.title}</h3>
                <p>{feat.description}</p>
              </TiltCard>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
