import React from 'react';
import type { GalleryTemplateProps, GalleryThemeConfig } from '../types/gallery';
import {
  AlbumCover,
  AlbumHeader,
  EmptyState,
  ErrorState,
  GalleryGrid,
  GalleryNavigation,
  LoadingState,
  PhotoViewer,
  useGalleryState,
} from '../components/shared';
import { getRootStyle } from '../templateHelpers';
import './Storyline.css';

export const STORYLINE_THEME: GalleryThemeConfig = {
  backgroundColor: '#FAF8F6',
  surfaceColor: '#FFFFFF',
  textColor: '#1B1918',
  mutedTextColor: '#756F6A',
  accentColor: '#9F5841',
  borderColor: '#E5DDD6',
  typography: 'editorial-serif',
  headerStyle: 'minimal',
  coverStyle: 'split-editorial',
  imageSpacing: 'generous',
  gridArrangement: 'default',
  imageCorners: 'subtle',
  presentation: 'caption-below',
};

export const StorylineTemplate: React.FC<GalleryTemplateProps> = (props) => {
  const { album, branding, handlers, status = 'loaded', errorMessage, className = '' } = props;
  const { theme, style } = getRootStyle(STORYLINE_THEME, props.theme);
  const state = useGalleryState(props);

  return (
    <div className={`fg-template-root tpl-storyline ${className}`} style={style}>
      <AlbumHeader
        album={album}
        branding={branding}
        headerStyle={theme.headerStyle}
        favoriteCount={state.favoriteIds.length}
        showFavoritesOnly={state.showFavoritesOnly}
        onToggleFavoritesFilter={() => state.setShowFavoritesOnly((v) => !v)}
        onDownloadAll={handlers?.onDownloadAll}
        onShare={handlers?.onShareAlbum}
      />
      <AlbumCover album={album} coverPhoto={state.coverPhoto} coverStyle={theme.coverStyle} />
      <GalleryNavigation
        categories={album.categories}
        activeCategory={state.activeCategory}
        onSelectCategory={state.handleCategoryChange}
        totalPhotos={state.filteredPhotos.length}
      />

      {status === 'loading' && <LoadingState label="Arranging chronological story…" />}
      {status === 'error' && <ErrorState message={errorMessage} onRetry={handlers?.onRetry} />}
      {status === 'empty' || (status === 'loaded' && state.filteredPhotos.length === 0) ? (
        <EmptyState actionLabel="Show Full Timeline" onAction={() => state.handleCategoryChange('All')} />
      ) : null}

      {status === 'loaded' && state.filteredPhotos.length > 0 && (
        theme.gridArrangement !== 'default' ? (
          <GalleryGrid
            photos={state.filteredPhotos}
            arrangement={theme.gridArrangement}
            presentation={theme.presentation}
            favoriteIds={state.favoriteIds}
            onPhotoClick={(p, i) => { state.setViewerIndex(i); handlers?.onPhotoSelect?.(p, i); }}
            onToggleFavorite={state.handleToggleFavorite}
            onDownloadPhoto={handlers?.onDownloadPhoto}
          />
        ) : (
          <main className="sl-timeline">
            {state.filteredPhotos.map((photo, idx) => (
              <article key={photo.id} className="sl-entry">
                <div className="sl-time">{photo.takenAt ?? `0${idx + 1}:00`}</div>
                <div>
                  <div style={{ fontSize: 11, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--fg-muted)', marginBottom: 6 }}>
                    {photo.chapter ?? photo.category}
                  </div>
                  <figure
                    style={{ margin: 0 }}
                    className="fg-photo-card"
                    onClick={() => { state.setViewerIndex(idx); handlers?.onPhotoSelect?.(photo, idx); }}
                  >
                    <img src={photo.url} alt={photo.alt} loading="lazy" className="fg-photo-card__img" style={{ height: 'auto' }} />
                  </figure>
                  <h3 style={{ fontFamily: 'var(--fg-font-display)', fontSize: '1.35rem', margin: '12px 0 4px', fontWeight: 500 }}>
                    {photo.title}
                  </h3>
                  {photo.caption && <p style={{ margin: 0, fontSize: 14, color: 'var(--fg-muted)' }}>{photo.caption}</p>}
                </div>
              </article>
            ))}
          </main>
        )
      )}

      <footer className="fg-footer">Every Hour Remembered · {branding.studioName}</footer>
      <PhotoViewer
        photos={state.filteredPhotos}
        currentIndex={state.viewerIndex}
        favoriteIds={state.favoriteIds}
        onClose={() => state.setViewerIndex(null)}
        onNavigate={state.setViewerIndex}
        onToggleFavorite={state.handleToggleFavorite}
        onDownload={handlers?.onDownloadPhoto}
      />
    </div>
  );
};
