import { Link } from 'react-router-dom';
import { FaqSection } from '../components/FaqSection.tsx';
import { HeroPhone3D } from '../components/HeroPhone3D.tsx';
import { HorizontalSteps } from '../components/HorizontalSteps.tsx';
import { MarqueeBand } from '../components/MarqueeBand.tsx';
import { PinnedCube } from '../components/PinnedCube.tsx';
import { QrPlacesSection } from '../components/QrPlacesSection.tsx';
import { TiltCard } from '../components/TiltCard.tsx';
import { TimelineSection } from '../components/TimelineSection.tsx';
import { VersusSection } from '../components/VersusSection.tsx';
import { WordFillBand } from '../components/WordFillBand.tsx';
import { ZoomBand } from '../components/ZoomBand.tsx';
import { HOME_FAQS, HOME_WHY_CARDS, USE_CASES } from '../data/siteData.ts';
import { useParallaxMotionRef } from '../hooks/useSiteMotion.tsx';

export function HomePage() {
  const heroCopyRef = useParallaxMotionRef<HTMLDivElement>(0.18);

  return (
    <main className="fg-page">
      <div className="fg-wrap">
        <div className="fg-hero">
          <div ref={heroCopyRef}>
            <span className="fg-eyebrow">Photo &amp; video sharing, reimagined</span>
            <h1>
              Share every memory with <em>one scan.</em>
            </h1>
            <p className="fg-lead">
              Upload to Drive, generate a QR, and let your guests scan to get their photos and videos
              instantly. No apps. No chasing links. No waiting.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/pricing" className="fg-btn pri">
                Start sharing
              </Link>
              <Link to="/how-it-works" className="fg-btn">
                See how it works
              </Link>
            </div>
          </div>
          <HeroPhone3D />
        </div>

        <PinnedCube />
        <MarqueeBand />
        <WordFillBand />
        <HorizontalSteps />

        <section className="pt-[60px]">
          <span className="fg-eyebrow">Why FLUXGET</span>
          <h2>
            Built for events, <em>made for people.</em>
          </h2>
          <div className="fg-grid3">
            {HOME_WHY_CARDS.map((card) => (
              <TiltCard key={card.num}>
                <h3>{card.title}</h3>
                <p>{card.description}</p>
              </TiltCard>
            ))}
          </div>
        </section>

        <QrPlacesSection />

        <section>
          <h2>Made for the days people photograph</h2>
          <p className="fg-lead">Use it for one evening or all year.</p>
          <div className="fg-grid3">
            {USE_CASES.map((item) => (
              <TiltCard key={item.title}>
                <h3>{item.title}</h3>
                <p>{item.description}</p>
              </TiltCard>
            ))}
          </div>
        </section>

        <TimelineSection />
        <VersusSection />

        <section>
          <h2>Questions before you start</h2>
          <FaqSection items={HOME_FAQS} />
        </section>

        <ZoomBand>
          <h2>
            Ready to <em>flux</em> your next event?
          </h2>
          <p className="fg-lead !mx-auto !mb-[22px]">
            Weddings, college fests, trips, shoots. Pay only for the days you need.
          </p>
          <Link to="/pricing" className="fg-btn pri">
            View pricing
          </Link>
        </ZoomBand>
      </div>
    </main>
  );
}
