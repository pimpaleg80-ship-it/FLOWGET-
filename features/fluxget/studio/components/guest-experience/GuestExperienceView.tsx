import React, { useState } from 'react';
import type { GuestExperienceDesign } from '../../../shared/types/studio.ts';
import {
  GUEST_FONTS,
  onAccentColor,
  resolveGuestThemeVars,
} from '../../data/guestDesign.ts';

export interface GuestPreviewPhoto {
  id: string;
  url: string;
  alt?: string;
}

interface GuestExperienceViewProps {
  design: GuestExperienceDesign;
  albumTitle: string;
  eventDate?: string | null;
  coverImageUrl?: string | null;
  logoImageUrl?: string | null;
  previewPhotos?: GuestPreviewPhoto[];
  mode?: 'cover' | 'gallery' | 'expired';
  animKey?: number;
  onExploreGallery: () => void;
  onBackToCover?: () => void;
}

function formatEventDate(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const isoDate = trimmed.includes('T') ? trimmed : `${trimmed}T00:00:00`;
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  return parsed.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

const ArrowIcon = () => (
  <svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
    <path d="M10.3 4.3a1 1 0 0 1 1.4 0l5 5a1 1 0 0 1 0 1.4l-5 5a1 1 0 0 1-1.4-1.4L13.6 11H4a1 1 0 1 1 0-2h9.6l-3.3-3.3a1 1 0 0 1 0-1.4Z" />
  </svg>
);

export const GuestExperienceView: React.FC<GuestExperienceViewProps> = ({
  design,
  albumTitle,
  eventDate,
  coverImageUrl,
  logoImageUrl,
  previewPhotos = [],
  mode = 'cover',
  animKey = 0,
  onExploreGallery,
  onBackToCover,
}) => {
  const resetToken = `${animKey}:${design.template}:${design.animation}:${mode}`;
  const [skippedToken, setSkippedToken] = useState<string | null>(null);
  const [leavingToken, setLeavingToken] = useState<string | null>(null);
  const skipped = skippedToken === resetToken;
  const leaving = leavingToken === resetToken;

  const theme = resolveGuestThemeVars(design);
  const font = GUEST_FONTS[design.font] ?? GUEST_FONTS.serif;
  const cssVars = {
    '--bg': theme.bg,
    '--accent': theme.accent,
    '--text': theme.text,
    '--surface': theme.surface,
    '--onAccent': onAccentColor(theme.accent),
    '--tf': font.family,
    '--tw': String(font.weight),
    '--ti': font.italic ? 'italic' : 'normal',
  } as React.CSSProperties;

  const title = albumTitle.trim() || 'Untitled album';
  const formattedDate = formatEventDate(eventDate);
  const primaryImg = coverImageUrl || previewPhotos[0]?.url || '';
  const hasBrand = Boolean(logoImageUrl || design.studio_name.trim());
  const hasWelcome = Boolean(
    design.welcome_heading.trim() ||
      design.welcome_subtitle.trim() ||
      design.welcome_description.trim(),
  );

  const handleExplore = () => {
    if (leaving) return;
    setLeavingToken(resetToken);
    window.setTimeout(() => {
      onExploreGallery();
      setLeavingToken(null);
    }, 240);
  };

  const renderBrand = () => {
    if (!hasBrand) return null;
    return (
      <div
        className={`fg-brand pos-${design.branding_position} fg-e`}
        style={{ '--i': 0 } as React.CSSProperties}
      >
        {logoImageUrl ? <img src={logoImageUrl} alt={design.studio_name || 'Studio'} /> : null}
        {design.studio_name.trim() ? <span>{design.studio_name.trim()}</span> : null}
      </div>
    );
  };

  const renderWelcome = (index: number, includeSubtitle = true) => {
    const h = design.welcome_heading.trim();
    const s = includeSubtitle ? design.welcome_subtitle.trim() : '';
    const d = design.welcome_description.trim();
    if (!h && !s && !d) return null;
    return (
      <div className="fg-welcome fg-e" style={{ '--i': index } as React.CSSProperties}>
        {h ? <p className="fg-wh">{h}</p> : null}
        {s ? <p className="fg-ws">{s}</p> : null}
        {d ? <p className="fg-wd">{d}</p> : null}
      </div>
    );
  };

  const renderDate = (index: number) =>
    formattedDate ? (
      <p className="fg-date fg-e" style={{ '--i': index } as React.CSSProperties}>
        {formattedDate}
      </p>
    ) : null;

  const renderCta = (index: number) => (
    <button
      type="button"
      onClick={handleExplore}
      className="fg-cta fg-e"
      style={{ '--i': index } as React.CSSProperties}
    >
      Explore Gallery <ArrowIcon />
    </button>
  );

  const renderSkip = () =>
    design.animation !== 'none' ? (
      <button type="button" onClick={() => setSkippedToken(resetToken)} className="fg-skip">
        Skip intro
      </button>
    ) : null;

  const renderWatermark = () =>
    design.watermark_enabled ? (
      <span className="fg-cwm">{design.studio_name.trim() || 'FLUXGET'}</span>
    ) : null;

  const renderCoverImg = (className?: string) =>
    primaryImg ? (
      <img
        className={className}
        src={primaryImg}
        alt={title}
        onError={(e) => {
          (e.currentTarget as HTMLImageElement).style.display = 'none';
        }}
      />
    ) : null;

  const renderExpired = () => (
    <div className="fg-exp">
      <div className="fg-ic" aria-hidden="true">
        <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <circle cx="12" cy="12" r="3" />
          <path d="M17 8h.01" />
        </svg>
      </div>
      <h2>This gallery has expired</h2>
      <p>
        Access for &ldquo;{title}&rdquo; has ended. Please contact{' '}
        {design.studio_name.trim() || 'your photographer'} to request renewed access.
      </p>
      <p className="fg-powered" style={{ marginTop: 12 }}>
        Powered by FLUXGET
      </p>
    </div>
  );

  const renderGalleryPreview = () => {
    const tiles =
      previewPhotos.length > 0
        ? previewPhotos.slice(0, 12)
        : Array.from({ length: 6 }, (_, idx) => ({
            id: `placeholder-${idx}`,
            url: primaryImg,
            alt: `${title} photo ${idx + 1}`,
          }));
    const wmAttr = design.watermark_enabled
      ? { 'data-wm': design.studio_name.trim() || 'FLUXGET' }
      : {};

    const renderTile = (photo: GuestPreviewPhoto, extraClass = '') => (
      <div key={photo.id} className={`fg-tile ${extraClass}`.trim()} {...wmAttr}>
        {photo.url ? <img src={photo.url} alt={photo.alt || title} loading="lazy" /> : null}
      </div>
    );

    let body: React.ReactNode;
    if (design.gallery_layout === 'masonry') {
      body = <div className="fg-lay-masonry">{tiles.map((t) => renderTile(t))}</div>;
    } else if (design.gallery_layout === 'editorial') {
      const chunks: React.ReactNode[] = [];
      for (let i = 0; i < tiles.length; i += 3) {
        const pair = tiles.slice(i, i + 2);
        const wide = tiles[i + 2];
        if (pair.length > 0) {
          chunks.push(
            <div key={`row-${i}`} className="fg-row">
              {pair.map((t) => renderTile(t))}
            </div>,
          );
        }
        if (wide) {
          chunks.push(renderTile(wide, 'fg-wide'));
        }
      }
      body = <div className="fg-lay-editorial">{chunks}</div>;
    } else if (design.gallery_layout === 'featured') {
      const [hero, ...rest] = tiles;
      body = (
        <div className="fg-lay-featured">
          {hero ? renderTile(hero, 'fg-hero') : null}
          {rest.length > 0 ? (
            <div className="fg-grid3">{rest.map((t) => renderTile(t))}</div>
          ) : null}
        </div>
      );
    } else {
      body = <div className="fg-lay-grid">{tiles.map((t) => renderTile(t))}</div>;
    }

    return (
      <div className="fg-g-view">
        <div className="fg-gal-bar">
          {onBackToCover ? (
            <button type="button" onClick={onBackToCover}>
              &larr; Cover
            </button>
          ) : (
            <span />
          )}
          <span>{design.studio_name.trim() || 'FLUXGET'}</span>
        </div>
        <div className="fg-gal-head">
          <h1 className="fg-title">{title}</h1>
          {formattedDate ? <p>{formattedDate}</p> : null}
          <div className="fg-rule" />
        </div>
        <div className="fg-gal-body">{body}</div>
        <p className="fg-powered">Powered by FLUXGET</p>
      </div>
    );
  };

  const renderCover = () => {
    const isImageCover = design.template === 'full' || design.template === 'cinematic';
    const cvClass = [
      'fg-cv',
      `fg-cv-${design.template}`,
      skipped ? 'skipped' : '',
      leaving ? 'leaving' : '',
    ]
      .filter(Boolean)
      .join(' ');

    const coverResetKey = `${design.template}-${design.animation}-${animKey}`;
    const commonProps = {
      className: cvClass,
      'data-tpl': design.template,
      'data-anim': design.animation,
      ...(isImageCover ? { 'data-img': '1' } : {}),
    };

    switch (design.template) {
      case 'full':
        return (
          <div key={coverResetKey} {...commonProps}>
            {renderSkip()}
            {renderBrand()}
            <div className="fg-bgimg-wrap">{renderCoverImg('fg-bgimg')}</div>
            <div className="fg-shade" />
            <div className="fg-content">
              <p className="fg-eyebrow fg-e" style={{ '--i': 1 } as React.CSSProperties}>
                Welcome to the gallery
              </p>
              <h1 className="fg-title fg-e" style={{ '--i': 2 } as React.CSSProperties}>
                {title}
              </h1>
              {renderDate(3)}
              {renderWelcome(4)}
              {renderCta(5)}
            </div>
            {renderWatermark()}
          </div>
        );

      case 'split':
        return (
          <div key={coverResetKey} {...commonProps}>
            {renderSkip()}
            {renderBrand()}
            <div className="fg-sp-img">
              <div className="fg-ph" style={{ position: 'absolute', inset: 0 }}>
                {renderCoverImg()}
              </div>
            </div>
            <div className="fg-sp-panel">
              <div>
                <p className="fg-eyebrow fg-e" style={{ '--i': 1 } as React.CSSProperties}>
                  The gallery
                </p>
                <h1
                  className="fg-title fg-e"
                  style={{ '--i': 2, marginTop: 8 } as React.CSSProperties}
                >
                  {title}
                </h1>
                {renderDate(3)}
                {renderWelcome(4)}
              </div>
              <div className="fg-sp-row">{renderCta(5)}</div>
              <p className="fg-powered" style={{ padding: 0 }}>
                Powered by FLUXGET
              </p>
            </div>
            {renderWatermark()}
          </div>
        );

      case 'cinematic':
        return (
          <div key={coverResetKey} {...commonProps}>
            {renderSkip()}
            {renderBrand()}
            <div className="fg-bgimg-wrap">{renderCoverImg('fg-bgimg')}</div>
            <div className="fg-shade" />
            <div className="fg-bar-t" />
            <div className="fg-bar-b" />
            <div className="fg-content">
              <span className="fg-line fg-e" style={{ '--i': 0 } as React.CSSProperties} />
              <h1 className="fg-title fg-e" style={{ '--i': 1 } as React.CSSProperties}>
                {title}
              </h1>
              {renderDate(2)}
              {renderWelcome(3)}
              {renderCta(5)}
            </div>
            {renderWatermark()}
          </div>
        );

      case 'editorial':
        return (
          <div key={coverResetKey} {...commonProps}>
            {renderSkip()}
            {renderBrand()}
            <div className="fg-meta fg-e" style={{ '--i': 0 } as React.CSSProperties}>
              <span>{formattedDate || 'Gallery'}</span>
              <span>{design.studio_name.trim() || 'FLUXGET'}</span>
            </div>
            <h1 className="fg-title fg-e" style={{ '--i': 1 } as React.CSSProperties}>
              {title}
            </h1>
            {renderWelcome(2)}
            <div className="fg-ed-img fg-ph fg-e" style={{ '--i': 2 } as React.CSSProperties}>
              {renderCoverImg()}
            </div>
            <div className="fg-ed-foot">{renderCta(4)}</div>
            <p className="fg-powered">Powered by FLUXGET</p>
            {renderWatermark()}
          </div>
        );

      case 'minimal':
        return (
          <div key={coverResetKey} {...commonProps}>
            {renderSkip()}
            {renderBrand()}
            <div className="fg-mn-img fg-e" style={{ '--i': 0 } as React.CSSProperties}>
              <div className="fg-ph" style={{ width: '100%', height: '100%' }}>
                {renderCoverImg()}
              </div>
            </div>
            <span className="fg-rule fg-e" style={{ '--i': 1 } as React.CSSProperties} />
            <h1 className="fg-title fg-e" style={{ '--i': 2 } as React.CSSProperties}>
              {title}
            </h1>
            {renderDate(3)}
            {renderWelcome(4)}
            {renderCta(5)}
            <p className="fg-powered">Powered by FLUXGET</p>
            {renderWatermark()}
          </div>
        );

      case 'frames': {
        const frameOne = previewPhotos[1]?.url || previewPhotos[0]?.url || primaryImg;
        const frameTwo = previewPhotos[2]?.url || previewPhotos[1]?.url || primaryImg;
        return (
          <div key={coverResetKey} {...commonProps}>
            {renderSkip()}
            {renderBrand()}
            <div className="fg-stack">
              <div className="fg-frame fg-ph" style={{ '--k': 0 } as React.CSSProperties}>
                {frameOne ? <img src={frameOne} alt="" /> : null}
              </div>
              <div className="fg-frame fg-ph" style={{ '--k': 1 } as React.CSSProperties}>
                {frameTwo ? <img src={frameTwo} alt="" /> : null}
              </div>
              <div className="fg-frame fg-ph" style={{ '--k': 2 } as React.CSSProperties}>
                {renderCoverImg()}
              </div>
            </div>
            <h1 className="fg-title fg-e" style={{ '--i': 3 } as React.CSSProperties}>
              {title}
            </h1>
            {renderDate(4)}
            {renderWelcome(5)}
            {renderCta(6)}
            <p className="fg-powered">Powered by FLUXGET</p>
            {renderWatermark()}
          </div>
        );
      }

      case 'signature':
        return (
          <div key={coverResetKey} {...commonProps}>
            {renderSkip()}
            {renderBrand()}
            <div className="fg-arch fg-e fg-ph" style={{ '--i': 0 } as React.CSSProperties}>
              <div>{renderCoverImg()}</div>
            </div>
            <h1 className="fg-title fg-e" style={{ '--i': 1 } as React.CSSProperties}>
              {title}
            </h1>
            {design.welcome_subtitle.trim() ? (
              <p className="fg-sub fg-e" style={{ '--i': 2 } as React.CSSProperties}>
                {design.welcome_subtitle.trim()}
              </p>
            ) : (
              renderDate(2)
            )}
            {design.welcome_heading.trim() || design.welcome_description.trim()
              ? renderWelcome(3, false)
              : null}
            {renderCta(4)}
            <p className="fg-powered">Powered by FLUXGET</p>
            {renderWatermark()}
          </div>
        );

      default:
        return (
          <div key={coverResetKey} {...commonProps}>
            {renderSkip()}
            {hasBrand ? (
              renderBrand()
            ) : (
              <div className="fg-wm fg-e" style={{ '--i': 0 } as React.CSSProperties}>
                FLUX<b>GET</b>
              </div>
            )}
            <div className="fg-cl-photo fg-e fg-ph" style={{ '--i': 1 } as React.CSSProperties}>
              {renderCoverImg()}
            </div>
            <div className="fg-cl-text">
              <p className="fg-eyebrow fg-e" style={{ '--i': 2 } as React.CSSProperties}>
                Welcome to the gallery
              </p>
              <h1 className="fg-title fg-e" style={{ '--i': 3 } as React.CSSProperties}>
                {title}
              </h1>
              {renderDate(4)}
              {hasWelcome ? renderWelcome(4) : null}
            </div>
            {renderCta(5)}
            <p className="fg-powered">Powered by FLUXGET</p>
            {renderWatermark()}
          </div>
        );
    }
  };

  return (
    <div className="fg-guest" style={cssVars}>
      {mode === 'expired'
        ? renderExpired()
        : mode === 'gallery'
          ? renderGalleryPreview()
          : renderCover()}
    </div>
  );
};
