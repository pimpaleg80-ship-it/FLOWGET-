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
import './SoftMinimal.css';

export const SOFT_MINIMAL_THEME: GalleryThemeConfig = {
  backgroundColor: '#F5F2EC',
  surfaceColor: '#FDFBF8',
  textColor: '#2B2825',
  mutedTextColor: '#847D75',
  accentColor: '#8D7B68',
  borderColor: '#E8E2D8',
  typography: 'modern-sans',
  headerStyle: 'centered',
  coverStyle: 'framed-archival',
  imageSpacing: 'generous',
  gridArrangement: '3-col',
  imageCorners: 'soft',
  presentation: 'clean-edge',
};

export const SoftMinimalTemplate: React.FC<GalleryTemplateProps> = (props) => {
  const { album, branding, handlers, status = 'loaded', errorMessage, className = '' } = props;
  const { theme, style } = getRootStyle(SOFT_MINIMAL_THEME, props.theme);
  const state = useGalleryState(props);

  return (
    <div className={`fg-template-root tpl-soft-minimal ${className}`} style={style}>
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
        <div className="sm-container">
          <GalleryGrid
            photos={state.filteredPhotos}
            arrangement={theme.gridArrangement === 'default' ? '3-col' : theme.gridArrangement}
            presentation={theme.presentation}
            favoriteIds={state.favoriteIds}
            onPhotoClick={(p, i) => { state.setViewerIndex(i); handlers?.onPhotoSelect?.(p, i); }}
            onToggleFavorite={state.handleToggleFavorite}
            onDownloadPhoto={handlers?.onDownloadPhoto}
          />
        </div>
      )}

      <footer className="fg-footer">{branding.studioName} · Quiet Archive</footer>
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
