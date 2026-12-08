import { MotionConfig } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { Camera, Images, UploadCloud } from 'lucide-react';
import { SiteFooter } from '../../site/components/SiteFooter.tsx';
import { SiteNav } from '../../site/components/SiteNav.tsx';
import '../../site/site.css';
import { CameraGallerySection } from '../components/CameraGallerySection.tsx';
import { CameraHeroDemo } from '../components/CameraHeroDemo.tsx';
import { C2C_COPY } from '../data/c2cContent.ts';

const HIGHLIGHT_ICONS = {
  automatic: UploadCloud,
  instant: Images,
  'multi-camera': Camera,
} as const;

export function CameraToCloudPage() {
  const navigate = useNavigate();

  const goToStudio = () => {
    navigate('/studio');
  };

  const scrollToWorkflow = () => {
    document.getElementById('how-camera-to-cloud-works')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="fg-site min-h-screen">
        <SiteNav />

        <main className="fg-wrap grid w-full max-w-full grid-cols-1 gap-14 py-10 sm:py-14 [&>*]:min-w-0">
          {/* 1. Animated Camera-to-Cloud Hero (Interactive Showcase Demo) */}
          <CameraHeroDemo onSeeHowItWorks={scrollToWorkflow} />

          {/* 2. Three Feature Highlights */}
          <section className="grid gap-4 sm:grid-cols-3" aria-label="Camera-to-Cloud highlights">
            {C2C_COPY.highlights.map((item) => {
              const Icon = HIGHLIGHT_ICONS[item.id];
              return (
                <div key={item.id} className="fg-studio-card grid gap-2.5 bg-white p-5">
                  <div className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--blush)]" style={{ color: 'var(--maroon)' }}>
                    <Icon size={20} aria-hidden="true" />
                  </div>
                  <h2 className="!m-0 text-[16px] font-extrabold" style={{ color: 'var(--maroon)' }}>
                    {item.title}
                  </h2>
                  <p className="m-0 text-[13.5px]" style={{ color: 'var(--muted)' }}>
                    {item.description}
                  </p>
                </div>
              );
            })}
          </section>

          {/* 3. Compatible Camera Models — Informational 22-Card Gallery */}
          <CameraGallerySection />

          {/* 4. How Camera-to-Cloud Works */}
          <section id="how-camera-to-cloud-works" className="grid scroll-mt-20 gap-5">
            <h2 className="!m-0 text-2xl font-extrabold tracking-tight" style={{ color: 'var(--maroon)' }}>
              {C2C_COPY.howItWorks.heading}
            </h2>
            <div className="grid gap-4 sm:grid-cols-3">
              {C2C_COPY.howItWorks.steps.map((s) => (
                <div key={s.title} className="fg-studio-card grid gap-1.5 bg-white p-5">
                  <h3 className="!m-0 text-[15px] font-extrabold" style={{ color: 'var(--maroon)' }}>
                    {s.title}
                  </h3>
                  <p className="m-0 text-[13.5px]" style={{ color: 'var(--muted)' }}>
                    {s.description}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* 5. Coming Soon Call to Action */}
          <section className="fg-band grid justify-items-center gap-3 text-center">
            <span
              className="rounded-full border px-3 py-1 text-[11.5px] font-bold uppercase tracking-wide"
              style={{ borderColor: 'var(--line)', background: '#ffffff', color: 'var(--maroon)' }}
            >
              Coming Soon
            </span>
            <h2 className="!m-0 text-2xl font-extrabold sm:text-3xl" style={{ color: 'var(--maroon)' }}>
              Camera-to-Cloud is launching soon
            </h2>
            <p className="m-0 max-w-lg text-[15px]" style={{ color: 'var(--maroon-d)' }}>
              Direct camera connection is in final testing. In the meantime, upload photos &amp; videos directly to your albums in FLUXGET Studio.
            </p>
            <button
              type="button"
              onClick={goToStudio}
              className="fg-btn pri mt-1 !px-6 !py-3 !text-[15px]"
            >
              Open Studio
            </button>
          </section>
        </main>

        <SiteFooter />
      </div>
    </MotionConfig>
  );
}
