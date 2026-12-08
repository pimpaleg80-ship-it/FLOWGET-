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
import './VelvetFrames.css';

export const VELVET_FRAMES_THEME: GalleryThemeConfig = {
  backgroundColor: '#1E1A1D',
  surfaceColor: '#282327',
  textColor: '#F5EFEA',
  mutedTextColor: '#B8ABB2',
  accentColor: '#D2A98E',
  borderColor: '#372F35',
  typography: 'editorial-serif',
  headerStyle: 'centered',
  coverStyle: 'framed-archival',
  imageSpacing: 'generous',
  gridArrangement: 'default',
  imageCorners: 'sharp',
  presentation: 'framed-mat',
};

export const VelvetFramesTemplate: React.FC<GalleryTemplateProps> = (props) => {
  const { album, branding, handlers, status = 'loaded', errorMessage, className = '' } = props;
  const { theme, style } = getRootStyle(VELVET_FRAMES_THEME, props.theme);
  const state = useGalleryState(props);

  return (
    <div className={`fg-template-root tpl-velvet-frames ${className}`} style={style}>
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

      {status === 'loading' && <LoadingState label="Mounting archival prints…" />}
      {status === 'error' && <ErrorState message={errorMessage} onRetry={handlers?.onRetry} />}
      {status === 'empty' || (status === 'loaded' && state.filteredPhotos.length === 0) ? (
        <EmptyState actionLabel="View Exhibition" onAction={() => state.handleCategoryChange('All')} />
      ) : null}

      {status === 'loaded' && state.filteredPhotos.length > 0 && (
        theme.gridArrangement !== 'default' ? (
          <GalleryGrid
            photos={state.filteredPhotos}
            arrangement={theme.gridArrangement}
            presentation="framed-mat"
            favoriteIds={state.favoriteIds}
            onPhotoClick={(p, i) => { state.setViewerIndex(i); handlers?.onPhotoSelect?.(p, i); }}
            onToggleFavorite={state.handleToggleFavorite}
            onDownloadPhoto={handlers?.onDownloadPhoto}
          />
        ) : (
          <main className="vf-room">
            {state.filteredPhotos.map((photo, idx) => (
              <figure
                key={photo.id}
                style={{ margin: 0 }}
                className="vf-mat"
                onClick={() => { state.setViewerIndex(idx); handlers?.onPhotoSelect?.(photo, idx); }}
              >
                <div className="vf-inner">
                  <img src={photo.url} alt={photo.alt} loading="lazy" className="fg-photo-card__img" />
                </div>
                <figcaption className="vf-placard">
                  <span>{photo.title}</span>
                  <span>No. {String(idx + 1).padStart(2, '0')}</span>
                </figcaption>
              </figure>
            ))}
          </main>
        )
      )}

      <footer className="fg-footer">Fine Art Print Room · {branding.studioName}</footer>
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
