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
import './SwissGallery.css';

export const SWISS_GALLERY_THEME: GalleryThemeConfig = {
  backgroundColor: '#FAFAFA',
  surfaceColor: '#F0F0EE',
  textColor: '#111111',
  mutedTextColor: '#666666',
  accentColor: '#D92B2B',
  borderColor: '#1F1F1F',
  typography: 'swiss-grotesk',
  headerStyle: 'split',
  coverStyle: 'compact',
  imageSpacing: 'tight',
  gridArrangement: 'default',
  imageCorners: 'sharp',
  presentation: 'caption-below',
};

export const SwissGalleryTemplate: React.FC<GalleryTemplateProps> = (props) => {
  const { album, branding, handlers, status = 'loaded', errorMessage, className = '' } = props;
  const { theme, style } = getRootStyle(SWISS_GALLERY_THEME, props.theme);
  const state = useGalleryState(props);

  return (
    <div className={`fg-template-root tpl-swiss-gallery ${className}`} style={style}>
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
      <AlbumCover
        album={album}
        coverPhoto={state.coverPhoto}
        coverStyle={theme.coverStyle}
        eyebrow={`ARCHIVE INDEX // ${album.eventDate.toUpperCase()} // ${album.location.toUpperCase()}`}
      />
      <GalleryNavigation
        categories={album.categories}
        activeCategory={state.activeCategory}
        onSelectCategory={state.handleCategoryChange}
        totalPhotos={state.filteredPhotos.length}
      />

      {status === 'loading' && <LoadingState label="Indexing photographic plates…" />}
      {status === 'error' && <ErrorState message={errorMessage} onRetry={handlers?.onRetry} />}
      {status === 'empty' || (status === 'loaded' && state.filteredPhotos.length === 0) ? (
        <EmptyState actionLabel="Reset Index" onAction={() => state.handleCategoryChange('All')} />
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
          <main className="sg-grid">
            {state.filteredPhotos.map((photo, idx) => (
              <figure
                key={photo.id}
                style={{ margin: 0 }}
                className="sg-cell"
                onClick={() => { state.setViewerIndex(idx); handlers?.onPhotoSelect?.(photo, idx); }}
              >
                <div className="sg-index">
                  <span style={{ color: 'var(--fg-accent)', fontWeight: 600 }}>
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <span>{photo.category.toUpperCase()}</span>
                </div>
                <div style={{ aspectRatio: '4 / 3', overflow: 'hidden' }}>
                  <img src={photo.url} alt={photo.alt} loading="lazy" className="fg-photo-card__img" />
                </div>
                <figcaption style={{ marginTop: 12, fontSize: 13, fontWeight: 600 }}>
                  {photo.title}
                  <div style={{ fontSize: 11, fontWeight: 400, color: 'var(--fg-muted)', marginTop: 3 }}>
                    {photo.cameraMeta ?? photo.takenAt}
                  </div>
                </figcaption>
              </figure>
            ))}
          </main>
        )
      )}

      <footer className="fg-footer">SWISS ARCHIVE SYSTEM · {branding.studioName.toUpperCase()}</footer>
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
