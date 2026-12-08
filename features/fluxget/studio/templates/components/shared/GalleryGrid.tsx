import React from 'react';
import { Download, Heart } from 'lucide-react';
import type { GalleryPhoto, GalleryPresentation, GridArrangement } from '../../types/gallery';

export interface GalleryGridProps {
  photos: GalleryPhoto[];
  arrangement?: GridArrangement;
  presentation?: GalleryPresentation;
  favoriteIds?: string[];
  onPhotoClick: (photo: GalleryPhoto, index: number) => void;
  onToggleFavorite?: (photoId: string) => void;
  onDownloadPhoto?: (photo: GalleryPhoto) => void;
}

export const GalleryGrid: React.FC<GalleryGridProps> = ({
  photos,
  arrangement = '3-col',
  presentation = 'standard',
  favoriteIds = [],
  onPhotoClick,
  onToggleFavorite,
  onDownloadPhoto,
}) => {
  const colClass =
    arrangement === '2-col'
      ? 'fg-grid--2-col'
      : arrangement === '4-col'
      ? 'fg-grid--4-col'
      : 'fg-grid--3-col';

  return (
    <div className={`fg-grid ${colClass}`}>
      {photos.map((photo, index) => {
        const isFav = favoriteIds.includes(photo.id);
        return (
          <figure
            key={photo.id}
            style={{ margin: 0 }}
            className={`fg-photo-card ${
              presentation === 'framed-mat' ? 'fg-photo-card--framed-mat' : ''
            }`}
            onClick={() => onPhotoClick(photo, index)}
          >
            <div style={{ aspectRatio: '4 / 5', overflow: 'hidden', borderRadius: 'var(--fg-radius)' }}>
              <img
                src={photo.thumbnailUrl ?? photo.url}
                alt={photo.alt}
                loading="lazy"
                className="fg-photo-card__img"
              />
            </div>

            {presentation !== 'clean-edge' && (
              <div className="fg-photo-card__overlay">
                <span style={{ fontSize: 12, fontWeight: 500 }}>{photo.title ?? photo.category}</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  {onToggleFavorite && (
                    <button
                      type="button"
                      className={`fg-icon-btn ${isFav ? 'fg-icon-btn--favorited' : ''}`}
                      aria-label="Favorite photograph"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(photo.id);
                      }}
                    >
                      <Heart size={14} fill={isFav ? 'currentColor' : 'none'} />
                    </button>
                  )}
                  {onDownloadPhoto && (
                    <button
                      type="button"
                      className="fg-icon-btn"
                      aria-label="Download photograph"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDownloadPhoto(photo);
                      }}
                    >
                      <Download size={14} />
                    </button>
                  )}
                </div>
              </div>
            )}

            {presentation === 'caption-below' && (
              <figcaption style={{ padding: '10px 4px 2px', fontSize: 12, color: 'var(--fg-muted)' }}>
                <strong style={{ color: 'var(--fg-text)', fontWeight: 500 }}>{photo.title}</strong>
                {photo.takenAt ? ` · ${photo.takenAt}` : ''}
              </figcaption>
            )}
          </figure>
        );
      })}
    </div>
  );
};
