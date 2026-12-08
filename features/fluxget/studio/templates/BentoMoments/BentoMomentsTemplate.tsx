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
import './BentoMoments.css';

export const BENTO_MOMENTS_THEME: GalleryThemeConfig = {
  backgroundColor: '#F6F6F4',
  surfaceColor: '#FFFFFF',
  textColor: '#161616',
  mutedTextColor: '#6D6D6D',
  accentColor: '#18181B',
  borderColor: '#E5E5E0',
  typography: 'modern-sans',
  headerStyle: 'minimal',
  coverStyle: 'compact',
  imageSpacing: 'tight',
  gridArrangement: 'default',
  imageCorners: 'rounded',
  presentation: 'standard',
};

const BENTO_SPANS = ['bm-cell--hero', 'bm-cell--tall', '', '', 'bm-cell--wide', 'bm-cell--wide', '', '', 'bm-cell--wide'];

export const BentoMomentsTemplate: React.FC<GalleryTemplateProps> = (props) => {
  const { album, branding, handlers, status = 'loaded', errorMessage, className = '' } = props;
  const { theme, style } = getRootStyle(BENTO_MOMENTS_THEME, props.theme);
  const state = useGalleryState(props);

  return (
    <div className={`fg-template-root tpl-bento-moments ${className}`} style={style}>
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

      {status === 'loading' && <LoadingState />}
      {status === 'error' && <ErrorState message={errorMessage} onRetry={handlers?.onRetry} />}
      {status === 'empty' || (status === 'loaded' && state.filteredPhotos.length === 0) ? (
        <EmptyState actionLabel="Reset View" onAction={() => state.handleCategoryChange('All')} />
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
          <main className="bm-grid">
            {state.filteredPhotos.map((photo, idx) => (
              <figure
                key={photo.id}
                style={{ margin: 0 }}
                className={`fg-photo-card ${BENTO_SPANS[idx % BENTO_SPANS.length]}`}
                onClick={() => { state.setViewerIndex(idx); handlers?.onPhotoSelect?.(photo, idx); }}
              >
                <img src={photo.url} alt={photo.alt} loading="lazy" className="fg-photo-card__img" />
                <div className="fg-photo-card__overlay">
                  <span style={{ fontSize: 12, fontWeight: 500 }}>{photo.title}</span>
                  <span style={{ fontSize: 11, opacity: 0.78 }}>{photo.takenAt}</span>
                </div>
              </figure>
            ))}
            <div className="bm-info-tile">
              <span style={{ fontSize: 11, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--fg-muted)' }}>
                Event Details
              </span>
              <div>
                <div style={{ fontFamily: 'var(--fg-font-display)', fontSize: '1.35rem', fontWeight: 600 }}>
                  {album.location}
                </div>
                <div style={{ fontSize: 13, color: 'var(--fg-muted)', marginTop: 4 }}>{album.eventDate}</div>
              </div>
            </div>
          </main>
        )
      )}

      <footer className="fg-footer">{branding.studioName} · Curated Bento Collection</footer>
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
