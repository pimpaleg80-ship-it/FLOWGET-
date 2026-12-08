import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Heart, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { GalleryPhoto } from '../../types/gallery';

export interface PhotoViewerProps {
  photos: GalleryPhoto[];
  currentIndex: number | null;
  favoriteIds?: string[];
  onClose: () => void;
  onNavigate: (newIndex: number) => void;
  onToggleFavorite?: (photoId: string) => void;
  onDownload?: (photo: GalleryPhoto) => void;
}

export const PhotoViewer: React.FC<PhotoViewerProps> = ({
  photos,
  currentIndex,
  favoriteIds = [],
  onClose,
  onNavigate,
  onToggleFavorite,
  onDownload,
}) => {
  const [zoomedIndex, setZoomedIndex] = useState<number | null>(null);
  const touchStartX = useRef<number | null>(null);
  const zoomed = zoomedIndex === currentIndex;

  useEffect(() => {
    if (currentIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') onNavigate((currentIndex + 1) % photos.length);
      if (e.key === 'ArrowLeft') onNavigate((currentIndex - 1 + photos.length) % photos.length);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentIndex, photos.length, onClose, onNavigate]);

  if (currentIndex === null || !photos[currentIndex]) return null;
  const photo = photos[currentIndex];
  const isFav = favoriteIds.includes(photo.id);

  return (
    <div
      className="fg-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={photo.title ?? 'Fullscreen photo viewer'}
      onTouchStart={(e) => {
        touchStartX.current = e.touches[0].clientX;
      }}
      onTouchEnd={(e) => {
        if (touchStartX.current === null) return;
        const delta = e.changedTouches[0].clientX - touchStartX.current;
        if (Math.abs(delta) > 45) {
          if (delta < 0) onNavigate((currentIndex + 1) % photos.length);
          else onNavigate((currentIndex - 1 + photos.length) % photos.length);
        }
        touchStartX.current = null;
      }}
    >
      <div className="fg-lightbox__bar">
        <div style={{ fontSize: 12, letterSpacing: '0.12em', textTransform: 'uppercase', opacity: 0.78 }}>
          {String(currentIndex + 1).padStart(2, '0')} / {String(photos.length).padStart(2, '0')}
          {photo.category ? ` · ${photo.category}` : ''}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="fg-icon-btn"
            onClick={() => setZoomedIndex((z) => (z === currentIndex ? null : currentIndex))}
            aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
          >
            {zoomed ? <ZoomOut size={16} /> : <ZoomIn size={16} />}
          </button>
          {onToggleFavorite && (
            <button
              type="button"
              className={`fg-icon-btn ${isFav ? 'fg-icon-btn--favorited' : ''}`}
              onClick={() => onToggleFavorite(photo.id)}
              aria-label="Toggle favorite"
            >
              <Heart size={16} fill={isFav ? 'currentColor' : 'none'} />
            </button>
          )}
          {onDownload && (
            <button
              type="button"
              className="fg-icon-btn"
              onClick={() => onDownload(photo)}
              aria-label="Download original"
            >
              <Download size={16} />
            </button>
          )}
          <button type="button" className="fg-icon-btn" onClick={onClose} aria-label="Close viewer">
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="fg-lightbox__stage">
        <button
          type="button"
          className="fg-lightbox__nav fg-lightbox__nav--prev"
          onClick={() => onNavigate((currentIndex - 1 + photos.length) % photos.length)}
          aria-label="Previous photograph"
        >
          <ChevronLeft size={20} />
        </button>

        <img
          src={photo.url}
          alt={photo.alt}
          className={`fg-lightbox__img ${zoomed ? 'fg-lightbox__img--zoomed' : ''}`}
          onClick={() => setZoomedIndex((z) => (z === currentIndex ? null : currentIndex))}
        />

        <button
          type="button"
          className="fg-lightbox__nav fg-lightbox__nav--next"
          onClick={() => onNavigate((currentIndex + 1) % photos.length)}
          aria-label="Next photograph"
        >
          <ChevronRight size={20} />
        </button>
      </div>

      <div className="fg-lightbox__footer">
        <div>
          <strong style={{ color: '#fff', fontWeight: 500 }}>{photo.title ?? photo.alt}</strong>
          {photo.caption && <span style={{ marginLeft: 10, opacity: 0.72 }}>{photo.caption}</span>}
        </div>
        {photo.cameraMeta && (
          <span style={{ fontFamily: 'var(--fg-font-mono)', fontSize: 11, opacity: 0.65 }}>
            {photo.cameraMeta}
          </span>
        )}
      </div>
    </div>
  );
};
