import React from 'react';
import { Download, Heart } from 'lucide-react';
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
import './ModernMasonry.css';

export const MODERN_MASONRY_THEME: GalleryThemeConfig = {
  backgroundColor: '#FFFFFF',
  surfaceColor: '#F5F5F7',
  textColor: '#141416',
  mutedTextColor: '#6B6B74',
  accentColor: '#2563EB',
  borderColor: '#E8E8ED',
  typography: 'modern-sans',
  headerStyle: 'minimal',
  coverStyle: 'compact',
  imageSpacing: 'balanced',
  gridArrangement: 'default',
  imageCorners: 'soft',
  presentation: 'standard',
};

export const ModernMasonryTemplate: React.FC<GalleryTemplateProps> = (props) => {
  const { album, branding, handlers, status = 'loaded', errorMessage, className = '' } = props;
  const { theme, style } = getRootStyle(MODERN_MASONRY_THEME, props.theme);
  const state = useGalleryState(props);

  return (
    <div className={`fg-template-root tpl-modern-masonry ${className}`} style={style}>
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
        <EmptyState actionLabel="Show All" onAction={() => state.handleCategoryChange('All')} />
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
          <main className="mm-columns">
            {state.filteredPhotos.map((photo, idx) => {
              const isFav = state.favoriteIds.includes(photo.id);
              return (
                <figure
                  key={photo.id}
                  style={{ margin: 0 }}
                  className="fg-photo-card mm-item"
                  onClick={() => { state.setViewerIndex(idx); handlers?.onPhotoSelect?.(photo, idx); }}
                >
                  <img
                    src={photo.url}
                    alt={photo.alt}
                    loading="lazy"
                    className="fg-photo-card__img"
                    style={{ height: 'auto' }}
                  />
                  <div className="fg-photo-card__overlay">
                    <span style={{ fontSize: 12 }}>{photo.title}</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className={`fg-icon-btn ${isFav ? 'fg-icon-btn--favorited' : ''}`}
                        onClick={(e) => { e.stopPropagation(); state.handleToggleFavorite(photo.id); }}
                        aria-label="Favorite"
                      >
                        <Heart size={14} fill={isFav ? 'currentColor' : 'none'} />
                      </button>
                      <button
                        type="button"
                        className="fg-icon-btn"
                        onClick={(e) => { e.stopPropagation(); handlers?.onDownloadPhoto?.(photo); }}
                        aria-label="Download"
                      >
                        <Download size={14} />
                      </button>
                    </div>
                  </div>
                </figure>
              );
            })}
          </main>
        )
      )}

      <footer className="fg-footer">{branding.studioName} · Uncropped Masonry Archive</footer>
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
