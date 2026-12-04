import type { CSSProperties } from 'react';
import { useSingleMotionRef } from '../hooks/useSiteMotion.tsx';
import { QrMatrix } from './QrMatrix.tsx';

interface TileSpec {
  label: string;
  imageSrc: string;
  isHighlight?: boolean;
  style: CSSProperties;
}

const TILES: readonly TileSpec[] = [
  {
    label: 'IMG',
    imageSrc: '/images/hero-cards/card-img-wedding.png',
    style: { '--x': '-142px', '--y': '-162px', '--z': '70px' } as CSSProperties,
  },
  {
    label: 'MP4',
    imageSrc: '/images/hero-cards/card-mp4-birthday.png',
    style: { '--x': '140px', '--y': '-118px', '--z': '-60px', animationDelay: '-1s' } as CSSProperties,
  },
  {
    label: 'RAW',
    imageSrc: '/images/hero-cards/card-raw-couple.png',
    isHighlight: true,
    style: { '--x': '-162px', '--y': '86px', '--z': '-40px', animationDelay: '-2s' } as CSSProperties,
  },
  {
    label: 'HD',
    imageSrc: '/images/hero-cards/card-hd-celebration.png',
    style: { '--x': '140px', '--y': '126px', '--z': '90px', animationDelay: '-3s' } as CSSProperties,
  },
  {
    label: '4K',
    imageSrc: '/images/hero-cards/card-4k-party.png',
    style: {
      '--x': '0px',
      '--y': '-262px',
      '--z': '-90px',
      animationDelay: '-4s',
      width: '70px',
      height: '70px',
    } as CSSProperties,
  },
];

export function HeroPhone3D() {
  const stageRef = useSingleMotionRef<HTMLDivElement>('stage');

  return (
    <div className="fg-scene">
      <div ref={stageRef} className="fg-stage">
        <div className="fg-phone">
          <div className="fg-phone-depth" aria-hidden="true" />
          <div className="fg-phone-rim" aria-hidden="true">
            <span className="fg-hw-btn fg-hw-action" />
            <span className="fg-hw-btn fg-hw-vol-up" />
            <span className="fg-hw-btn fg-hw-vol-down" />
            <span className="fg-hw-btn fg-hw-power" />
            <span className="fg-hw-btn fg-hw-cam" />
          </div>
          <div className="fg-phone-bezel">
            <div className="fg-phone-screen">
              <div className="fg-island" aria-hidden="true">
                <span className="fg-island-cam" />
              </div>
              <div className="fg-screen-body">
                <div className="fg-qr">
                  <QrMatrix />
                </div>
                <small>SCAN · GET · DONE</small>
              </div>
              <div className="fg-home-bar" aria-hidden="true" />
            </div>
          </div>
        </div>
        {TILES.map((tile) => (
          <div key={tile.label} className="fg-tile" style={tile.style}>
            <img
              src={tile.imageSrc}
              alt=""
              className="h-full w-full object-cover object-center"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2"
              style={{ background: 'linear-gradient(to top, rgba(0, 0, 0, 0.65), transparent)' }}
            />
            <span
              className={`pointer-events-none absolute bottom-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold leading-none backdrop-blur-sm ${
                tile.label === 'MP4' ? 'left-1/2 -translate-x-1/2' : 'left-1.5'
              } ${
                tile.isHighlight ? 'bg-[#FFD419] text-[#75072A]' : 'bg-[#75072A]/85 text-white'
              }`}
            >
              {tile.label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
