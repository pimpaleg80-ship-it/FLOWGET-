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
import './EditorialLuxe.css';

export const EDITORIAL_LUXE_THEME: GalleryThemeConfig = {
  backgroundColor: '#FAF7F2',
  surfaceColor: '#FFFFFF',
  textColor: '#181614',
  mutedTextColor: '#726A62',
  accentColor: '#8C6D4F',
  borderColor: '#E6DFD5',
  typography: 'editorial-serif',
  headerStyle: 'minimal',
  coverStyle: 'split-editorial',
  imageSpacing: 'generous',
  gridArrangement: 'default',
  imageCorners: 'sharp',
  presentation: 'caption-below',
};

export const EditorialLuxeTemplate: React.FC<GalleryTemplateProps> = (props) => {
  const { album, branding, handlers, status = 'loaded', errorMessage, className = '' } = props;
  const { theme, style } = getRootStyle(EDITORIAL_LUXE_THEME, props.theme);
  const state = useGalleryState(props);

  const renderPlate = (photo: (typeof state.filteredPhotos)[number], idx: number, aspect: string) => {
    const isFav = state.favoriteIds.includes(photo.id);
    return (
      <figure
        key={photo.id}
        style={{ margin: 0 }}
        className={`fg-photo-card ${theme.presentation === 'framed-mat' ? 'fg-photo-card--framed-mat' : ''}`}
        onClick={() => {
          state.setViewerIndex(idx);
          handlers?.onPhotoSelect?.(photo, idx);
        }}
      >
        <div style={{ aspectRatio: aspect, overflow: 'hidden', borderRadius: 'var(--fg-radius)' }}>
          <img src={photo.url} alt={photo.alt} loading="lazy" className="fg-photo-card__img" />
        </div>
        <div className="fg-photo-card__overlay">
          <span style={{ fontSize: 11, letterSpacing: '0.12em', textTransform: 'uppercase' }}>
            Plate {String(idx + 1).padStart(2, '0')}
          </span>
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
        <figcaption className="el-plate-caption">
          <span>{String(idx + 1).padStart(2, '0')} — {photo.title}</span>
          <span>{photo.takenAt}</span>
        </figcaption>
      </figure>
    );
  };

  return (
    <div className={`fg-template-root tpl-editorial-luxe ${className}`} style={style}>
      <div className="el-masthead">
        <span>Issue No. 01 · {album.eventDate}</span>
        <span>{album.location}</span>
      </div>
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

      {status === 'loading' && <LoadingState label="Typesetting editorial plates…" />}
      {status === 'error' && <ErrorState message={errorMessage} onRetry={handlers?.onRetry} />}
      {status === 'empty' || (status === 'loaded' && state.filteredPhotos.length === 0) ? (
        <EmptyState
          actionLabel="View Full Issue"
          onAction={() => state.handleCategoryChange('All')}
        />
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
          <main className="el-spread">
            {state.filteredPhotos.length >= 2 && (
              <div className="el-feature-row">
                {renderPlate(state.filteredPhotos[0], 0, '16 / 10')}
                {renderPlate(state.filteredPhotos[1], 1, '3 / 4')}
              </div>
            )}
            {album.description && (
              <blockquote className="el-pullquote">“{album.description}”</blockquote>
            )}
            <div className="el-diptych">
              {state.filteredPhotos.slice(2).map((photo, offset) =>
                renderPlate(photo, offset + 2, offset % 3 === 0 ? '4 / 3' : '3 / 4')
              )}
            </div>
          </main>
        )
      )}

      <footer className="fg-footer">
        {branding.studioName} · Curated Guest Edition
      </footer>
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
