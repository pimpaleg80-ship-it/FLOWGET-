import { CUBE_SLIDES } from '../data/siteData.ts';
import { useSingleMotionRef } from '../hooks/useSiteMotion.tsx';

const FACES = [
  { cls: 'fg-f1', label: 'UPLOAD' },
  { cls: 'fg-f2', label: 'QR' },
  { cls: 'fg-f3', label: 'SCAN' },
  { cls: 'fg-f4', label: 'GET' },
  { cls: 'fg-f5', label: 'FLUX' },
  { cls: 'fg-f6', label: 'GET' },
] as const;

export function PinnedCube() {
  const pinRef = useSingleMotionRef<HTMLDivElement>('pin');
  const cubeRef = useSingleMotionRef<HTMLDivElement>('cube');
  const titleRef = useSingleMotionRef<HTMLHeadingElement>('pinTitle');
  const leadRef = useSingleMotionRef<HTMLParagraphElement>('pinLead');
  const dotsRef = useSingleMotionRef<HTMLDivElement>('dotsBox');
  const initial = CUBE_SLIDES[0];

  return (
    <div ref={pinRef} className="fg-pin">
      <div className="fg-pin-in">
        <div className="fg-pcopy">
          <span className="fg-eyebrow">Scroll the story</span>
          <h2 ref={titleRef}>{initial.title}</h2>
          <p ref={leadRef} className="fg-lead">
            {initial.lead}
          </p>
          <div ref={dotsRef} className="fg-dots mt-5 flex gap-2">
            {CUBE_SLIDES.map((slide, idx) => (
              <i key={slide.title} className={idx === 0 ? 'on' : ''} />
            ))}
          </div>
        </div>
        <div className="fg-scene2">
          <div ref={cubeRef} className="fg-cube">
            {FACES.map((f, idx) => (
              <div key={`${f.cls}-${idx}`} className={`fg-face ${f.cls}`}>
                {f.label}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
