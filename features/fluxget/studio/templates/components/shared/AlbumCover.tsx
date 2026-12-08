import React from 'react';
import { ArrowDown } from 'lucide-react';
import type { AlbumInfo, CoverStyle, GalleryPhoto } from '../../types/gallery';

export interface AlbumCoverProps {
  album: AlbumInfo;
  coverPhoto?: GalleryPhoto;
  coverStyle?: CoverStyle;
  eyebrow?: string;
  onEnterGallery?: () => void;
}

export const AlbumCover: React.FC<AlbumCoverProps> = ({
  album,
  coverPhoto,
  coverStyle = 'full-bleed',
  eyebrow,
  onEnterGallery,
}) => {
  if (coverStyle === 'compact') {
    return (
      <section className="fg-cover fg-cover--compact">
        <div className="fg-cover__meta">
          {eyebrow ?? `${album.eventDate} · ${album.location}`}
        </div>
        <h1 className="fg-cover__title">{album.title}</h1>
        {album.subtitle && <p className="fg-cover__subtitle" style={{ margin: 0 }}>{album.subtitle}</p>}
      </section>
    );
  }

  if (coverStyle === 'framed-archival') {
    return (
      <section className="fg-cover fg-cover--framed-archival">
        {coverPhoto && (
          <div className="fg-cover__frame">
            <img src={coverPhoto.url} alt={coverPhoto.alt} className="fg-cover__media" />
          </div>
        )}
        <div className="fg-cover__meta">
          {eyebrow ?? `${album.eventDate} · ${album.location}`}
        </div>
        <h1 className="fg-cover__title">{album.title}</h1>
        {album.subtitle && <p className="fg-cover__subtitle">{album.subtitle}</p>}
      </section>
    );
  }

  if (coverStyle === 'split-editorial') {
    return (
      <section className="fg-cover fg-cover--split-editorial">
        <div className="fg-cover__content">
          <div className="fg-cover__meta">
            {eyebrow ?? `${album.eventDate} · ${album.location}`}
          </div>
          <h1 className="fg-cover__title">{album.title}</h1>
          {album.subtitle && (
            <p className="fg-cover__subtitle" style={{ margin: '0 0 24px 0' }}>
              {album.subtitle}
            </p>
          )}
          {onEnterGallery && (
            <div>
              <button type="button" className="fg-btn" onClick={onEnterGallery}>
                <span>Explore Collection</span>
                <ArrowDown size={13} />
              </button>
            </div>
          )}
        </div>
        {coverPhoto && (
          <img src={coverPhoto.url} alt={coverPhoto.alt} className="fg-cover__media" />
        )}
      </section>
    );
  }

  return (
    <section className="fg-cover fg-cover--full-bleed">
      {coverPhoto && (
        <img src={coverPhoto.url} alt={coverPhoto.alt} className="fg-cover__media" />
      )}
      <div className="fg-cover__scrim" />
      <div className="fg-cover__content">
        <div className="fg-cover__meta">
          {eyebrow ?? `${album.eventDate} · ${album.location}`}
        </div>
        <h1 className="fg-cover__title">{album.title}</h1>
        {album.subtitle && <p className="fg-cover__subtitle">{album.subtitle}</p>}
        {onEnterGallery && (
          <div style={{ marginTop: 24 }}>
            <button
              type="button"
              className="fg-btn"
              style={{ color: '#fff', borderColor: 'rgba(255,255,255,0.45)' }}
              onClick={onEnterGallery}
            >
              <span>View Gallery</span>
              <ArrowDown size={13} />
            </button>
          </div>
        )}
      </div>
    </section>
  );
};
