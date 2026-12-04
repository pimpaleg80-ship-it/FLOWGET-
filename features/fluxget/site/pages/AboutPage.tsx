import { Link } from 'react-router-dom';
import { TiltCard } from '../components/TiltCard.tsx';
import { ABOUT_CARDS } from '../data/siteData.ts';

export function AboutPage() {
  return (
    <main className="fg-page">
      <div className="fg-wrap">
        <section>
          <div className="fg-two">
            <div>
              <span className="fg-eyebrow">About</span>
              <h1>
                We believe sharing should feel <em>instant.</em>
              </h1>
              <p className="fg-lead">
                FLUXGET was built after one too many events where guests asked, “Can you send me my
                photos?” We turned that question into a single scan.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link to="/pricing" className="fg-btn pri">
                  Get started
                </Link>
                <Link to="/features" className="fg-btn">
                  Explore features
                </Link>
              </div>
            </div>
            <div className="fg-grid3 !m-0 !grid-cols-1">
              {ABOUT_CARDS.map((card) => (
                <TiltCard key={card.title}>
                  <h3>{card.title}</h3>
                  <p>{card.description}</p>
                </TiltCard>
              ))}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
