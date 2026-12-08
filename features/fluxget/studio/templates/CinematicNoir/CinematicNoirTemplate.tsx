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
import './CinematicNoir.css';

export const CINEMATIC_NOIR_THEME: GalleryThemeConfig = {
  backgroundColor: '#0A0A0C',
  surfaceColor: '#131317',
  textColor: '#F3F2EF',
  mutedTextColor: '#8E8E95',
  accentColor: '#D4A86A',
  borderColor: '#232329',
  typography: 'modern-sans',
  headerStyle: 'floating',
  coverStyle: 'full-bleed',
  imageSpacing: 'balanced',
  gridArrangement: 'default',
  imageCorners: 'sharp',
  presentation: 'standard',
};

export const CinematicNoirTemplate: React.FC<GalleryTemplateProps> = (props) => {
  const { album, branding, handlers, status = 'loaded', errorMessage, className = '' } = props;
  const { theme, style } = getRootStyle(CINEMATIC_NOIR_THEME, props.theme);
  const state = useGalleryState(props);

  return (
    <div className={`fg-template-root tpl-cinematic-noir ${className}`} style={{ ...style, position: 'relative' }}>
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
        eyebrow={`Director's Cut · ${album.location}`}
      />
      <GalleryNavigation
        categories={album.categories}
        activeCategory={state.activeCategory}
        onSelectCategory={state.handleCategoryChange}
        totalPhotos={state.filteredPhotos.length}
      />

      {status === 'loading' && <LoadingState label="Loading 4K cinema stills…" />}
      {status === 'error' && <ErrorState message={errorMessage} onRetry={handlers?.onRetry} />}
      {status === 'empty' || (status === 'loaded' && state.filteredPhotos.length === 0) ? (
        <EmptyState actionLabel="Show Full Reel" onAction={() => state.handleCategoryChange('All')} />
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
          <main className="cn-reel">
            {state.filteredPhotos.map((photo, idx) => (
              <figure
                key={photo.id}
                style={{ margin: 0 }}
                className={`fg-photo-card ${idx % 3 === 0 ? 'cn-still--scope' : ''}`}
                onClick={() => { state.setViewerIndex(idx); handlers?.onPhotoSelect?.(photo, idx); }}
              >
                <div style={{ aspectRatio: idx % 3 === 0 ? '21 / 9' : '16 / 10', overflow: 'hidden' }}>
                  <img src={photo.url} alt={photo.alt} loading="lazy" className="fg-photo-card__img" />
                </div>
                <figcaption className="cn-meta-bar">
                  <span>SCENE {String(idx + 1).padStart(2, '0')} · {photo.title}</span>
                  <span>{photo.cameraMeta ?? photo.takenAt}</span>
                </figcaption>
              </figure>
            ))}
          </main>
        )
      )}

      <footer className="fg-footer">A {branding.studioName} Visual Film Archive</footer>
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
