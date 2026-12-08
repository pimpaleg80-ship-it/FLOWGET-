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
import './PolaroidMemories.css';

export const POLAROID_MEMORIES_THEME: GalleryThemeConfig = {
  backgroundColor: '#EFECE6',
  surfaceColor: '#FFFFFF',
  textColor: '#292522',
  mutedTextColor: '#79716A',
  accentColor: '#C25E3E',
  borderColor: '#DDD6CC',
  typography: 'editorial-serif',
  headerStyle: 'minimal',
  coverStyle: 'framed-archival',
  imageSpacing: 'generous',
  gridArrangement: 'default',
  imageCorners: 'sharp',
  presentation: 'framed-mat',
};

export const PolaroidMemoriesTemplate: React.FC<GalleryTemplateProps> = (props) => {
  const { album, branding, handlers, status = 'loaded', errorMessage, className = '' } = props;
  const { theme, style } = getRootStyle(POLAROID_MEMORIES_THEME, props.theme);
  const state = useGalleryState(props);

  return (
    <div className={`fg-template-root tpl-polaroid-memories ${className}`} style={style}>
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

      {status === 'loading' && <LoadingState label="Developing instant prints…" />}
      {status === 'error' && <ErrorState message={errorMessage} onRetry={handlers?.onRetry} />}
      {status === 'empty' || (status === 'loaded' && state.filteredPhotos.length === 0) ? (
        <EmptyState actionLabel="Show All Prints" onAction={() => state.handleCategoryChange('All')} />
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
          <main className="pm-table">
            {state.filteredPhotos.map((photo, idx) => (
              <figure
                key={photo.id}
                style={{ margin: 0 }}
                className="pm-print"
                onClick={() => { state.setViewerIndex(idx); handlers?.onPhotoSelect?.(photo, idx); }}
              >
                <div style={{ aspectRatio: '1 / 1', overflow: 'hidden', background: '#111' }}>
                  <img src={photo.url} alt={photo.alt} loading="lazy" className="fg-photo-card__img" />
                </div>
                <figcaption className="pm-handwriting">
                  <span>{photo.title}</span>
                  <span style={{ fontSize: '0.95rem', opacity: 0.6 }}>{photo.takenAt}</span>
                </figcaption>
              </figure>
            ))}
          </main>
        )
      )}

      <footer className="fg-footer">Keepsake Prints · {branding.studioName}</footer>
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
