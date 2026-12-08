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
import './RoyalWedding.css';

export const ROYAL_WEDDING_THEME: GalleryThemeConfig = {
  backgroundColor: '#121513',
  surfaceColor: '#1A1E1B',
  textColor: '#F4EFE6',
  mutedTextColor: '#B5AA99',
  accentColor: '#C8A46B',
  borderColor: '#2E332E',
  typography: 'classic-heirloom',
  headerStyle: 'centered',
  coverStyle: 'framed-archival',
  imageSpacing: 'generous',
  gridArrangement: 'default',
  imageCorners: 'sharp',
  presentation: 'framed-mat',
};

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

export const RoyalWeddingTemplate: React.FC<GalleryTemplateProps> = (props) => {
  const { album, branding, handlers, status = 'loaded', errorMessage, className = '' } = props;
  const { theme, style } = getRootStyle(ROYAL_WEDDING_THEME, props.theme);
  const state = useGalleryState(props);

  return (
    <div className={`fg-template-root tpl-royal-wedding ${className}`} style={style}>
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
      <div style={{ paddingTop: 28, textAlign: 'center' }}>
        <div className="rw-crest">{branding.logoText ?? 'RW'}</div>
      </div>
      <AlbumCover
        album={album}
        coverPhoto={state.coverPhoto}
        coverStyle={theme.coverStyle}
        eyebrow={`Heirloom Archive · ${album.eventDate}`}
      />
      <GalleryNavigation
        categories={album.categories}
        activeCategory={state.activeCategory}
        onSelectCategory={state.handleCategoryChange}
        totalPhotos={state.filteredPhotos.length}
      />

      {status === 'loading' && <LoadingState label="Preparing archival plates…" />}
      {status === 'error' && <ErrorState message={errorMessage} onRetry={handlers?.onRetry} />}
      {status === 'empty' || (status === 'loaded' && state.filteredPhotos.length === 0) ? (
        <EmptyState actionLabel="Return to Archive" onAction={() => state.handleCategoryChange('All')} />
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
          <main className="rw-gallery">
            {state.filteredPhotos.map((photo, idx) => (
              <figure
                key={photo.id}
                style={{ margin: 0 }}
                className={`fg-photo-card rw-frame ${idx % 3 === 0 ? 'rw-frame--wide' : ''}`}
                onClick={() => { state.setViewerIndex(idx); handlers?.onPhotoSelect?.(photo, idx); }}
              >
                <div style={{ aspectRatio: idx % 3 === 0 ? '16 / 9' : '4 / 5', overflow: 'hidden' }}>
                  <img src={photo.url} alt={photo.alt} loading="lazy" className="fg-photo-card__img" />
                </div>
                <figcaption
                  style={{
                    paddingTop: 14,
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 12,
                    color: 'var(--fg-muted)',
                    letterSpacing: '0.12em',
                    textTransform: 'uppercase',
                  }}
                >
                  <span style={{ color: 'var(--fg-accent)' }}>Plate {ROMAN[idx] ?? idx + 1}</span>
                  <span>{photo.title}</span>
                </figcaption>
              </figure>
            ))}
          </main>
        )
      )}

      <footer className="fg-footer">
        {album.coupleOrHost ?? album.title} · Preserved by {branding.studioName}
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
