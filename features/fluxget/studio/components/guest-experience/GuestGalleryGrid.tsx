import type React from 'react';
import { Check, Download, Film, Image as ImageIcon, Play, Square } from 'lucide-react';
import type { GuestExperienceDesign } from '../../../shared/types/studio.ts';
import { resolveGalleryPresentation } from '../../data/guestDesign.ts';

export interface GalleryTileItem {
  id: string;
  url: string | null;
  fallbackUrl?: string | null;
  alt: string;
  isVideo?: boolean;
  durationLabel?: string;
  isSelected?: boolean;
  downloadUrl?: string;
}

interface GuestGalleryGridProps {
  design: GuestExperienceDesign;
  albumTitle: string;
  items: GalleryTileItem[];
  interactive?: boolean;
  downloadsEnabled?: boolean;
  onOpenItem?: (index: number) => void;
  onToggleSelect?: (id: string) => void;
}

export function GuestGalleryGrid({
  design,
  albumTitle,
  items,
  interactive = false,
  downloadsEnabled = false,
  onOpenItem,
  onToggleSelect,
}: GuestGalleryGridProps) {
  const { gapPx, radiusPx } = resolveGalleryPresentation(design);
  const wmLabel = design.watermark_enabled ? design.studio_name.trim() || 'FLUXGET' : null;
  const wmAttr = wmLabel ? { 'data-wm': wmLabel } : {};

  const renderTile = (item: GalleryTileItem, index: number, extraClass = '') => (
    <article
      key={item.id}
      className={`fg-tile group ${extraClass}`.trim()}
      {...wmAttr}
      style={{
        borderRadius: `${radiusPx}px`,
        outline: item.isSelected ? '2.5px solid var(--accent)' : 'none',
        outlineOffset: item.isSelected ? '1px' : undefined,
      }}
    >
      <div
        role={interactive ? 'button' : undefined}
        tabIndex={interactive ? 0 : undefined}
        onClick={interactive ? () => onOpenItem?.(index) : undefined}
        onKeyDown={
          interactive
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpenItem?.(index);
                }
              }
            : undefined
        }
        className={`relative h-full w-full ${interactive ? 'cursor-pointer' : ''}`}
      >
        {item.url ? (
          <img
            src={item.url}
            alt={item.alt || albumTitle}
            loading="lazy"
            className={interactive ? 'transition-transform duration-300 group-hover:scale-[1.03]' : undefined}
            onError={(e) => {
              if (e.currentTarget.dataset.retried !== '1' && item.fallbackUrl && !item.isVideo) {
                e.currentTarget.dataset.retried = '1';
                e.currentTarget.src = item.fallbackUrl;
              }
            }}
          />
        ) : (
          <div className="grid aspect-[4/3] h-full w-full place-items-center" style={{ opacity: 0.55 }}>
            {item.isVideo ? <Film size={24} aria-hidden="true" /> : <ImageIcon size={24} aria-hidden="true" />}
          </div>
        )}
      </div>

      {interactive && item.isVideo && item.durationLabel && (
        <span className="pointer-events-none absolute bottom-2 left-2 z-10 inline-flex items-center gap-1 rounded-full bg-black/75 px-2.5 py-0.5 text-[11px] font-semibold text-white">
          <Play size={10} fill="currentColor" aria-hidden="true" />
          {item.durationLabel}
        </span>
      )}

      {interactive && downloadsEnabled && onToggleSelect && (
        <button
          type="button"
          aria-label={item.isSelected ? `Deselect ${item.alt}` : `Select ${item.alt}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect(item.id);
          }}
          className="absolute left-2 top-2 z-10 !grid h-9 w-9 place-items-center !rounded-full !border !p-0 shadow-sm transition-transform active:scale-95 sm:h-8 sm:w-8"
          style={{
            background: item.isSelected ? 'var(--accent)' : 'rgba(255,255,255,0.9)',
            borderColor: item.isSelected ? 'var(--accent)' : 'rgba(0,0,0,0.12)',
            color: item.isSelected ? 'var(--onAccent)' : 'var(--accent)',
          }}
        >
          {item.isSelected ? <Check size={13} aria-hidden="true" /> : <Square size={12} aria-hidden="true" />}
        </button>
      )}

      {interactive && downloadsEnabled && item.downloadUrl && (
        <a
          href={item.downloadUrl}
          download={item.alt}
          aria-label={`Download ${item.alt}`}
          onClick={(e) => e.stopPropagation()}
          className="absolute right-2 top-2 z-10 grid h-9 w-9 place-items-center rounded-full bg-black/45 text-white opacity-95 backdrop-blur-xs transition-colors hover:bg-black/70 sm:h-8 sm:w-8 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
        >
          <Download size={14} aria-hidden="true" />
        </a>
      )}
    </article>
  );

  const cssVars = {
    '--fg-gap': `${gapPx}px`,
    '--fg-radius': `${radiusPx}px`,
  } as React.CSSProperties;

  if (design.gallery_layout === 'masonry') {
    return (
      <div className="fg-lay-masonry" data-layout="masonry" style={cssVars}>
        {items.map((item, idx) => renderTile(item, idx))}
      </div>
    );
  }

  if (design.gallery_layout === 'editorial') {
    const rows: React.ReactNode[] = [];
    for (let i = 0; i < items.length; i += 3) {
      const pair = items.slice(i, i + 2);
      const wide = items[i + 2];
      if (pair.length > 0) {
        rows.push(
          <div key={`ed-row-${i}`} className="fg-row">
            {pair.map((item, offset) => renderTile(item, i + offset))}
          </div>,
        );
      }
      if (wide) {
        rows.push(renderTile(wide, i + 2, 'fg-wide'));
      }
    }
    return (
      <div className="fg-lay-editorial" data-layout="editorial" style={cssVars}>
        {rows}
      </div>
    );
  }

  if (design.gallery_layout === 'featured') {
    const [hero, ...rest] = items;
    return (
      <div className="fg-lay-featured" data-layout="featured" style={cssVars}>
        {hero ? renderTile(hero, 0, 'fg-hero') : null}
        {rest.length > 0 ? (
          <div className="fg-grid3">{rest.map((item, idx) => renderTile(item, idx + 1))}</div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="fg-lay-grid" data-layout="grid" style={cssVars}>
      {items.map((item, idx) => renderTile(item, idx))}
    </div>
  );
}
