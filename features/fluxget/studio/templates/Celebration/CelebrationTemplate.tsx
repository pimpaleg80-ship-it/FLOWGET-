import React from 'react';
import { Heart } from 'lucide-react';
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
import './Celebration.css';

export const CELEBRATION_THEME: GalleryThemeConfig = {
  backgroundColor: '#FFFBF7',
  surfaceColor: '#FFF3EC',
  textColor: '#25171A',
  mutedTextColor: '#7E5E66',
  accentColor: '#9E2A4A',
  borderColor: '#F3DFD6',
  typography: 'classic-heirloom',
  headerStyle: 'minimal',
  coverStyle: 'full-bleed',
  imageSpacing: 'balanced',
  gridArrangement: 'default',
  imageCorners: 'rounded',
  presentation: 'standard',
};

export const CelebrationTemplate: React.FC<GalleryTemplateProps> = (props) => {
  const { album, branding, handlers, status = 'loaded', errorMessage, className = '' } = props;
  const { theme, style } = getRootStyle(CELEBRATION_THEME, props.theme);
  const state = useGalleryState(props);

  return (
    <div className={`fg-template-root tpl-celebration ${className}`} style={style}>
      <div className="cel-banner">
        <span>{album.eventDate}</span>
        <span>·</span>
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

      {status === 'loading' && <LoadingState label="Gathering party highlights…" />}
      {status === 'error' && <ErrorState message={errorMessage} onRetry={handlers?.onRetry} />}
      {status === 'empty' || (status === 'loaded' && state.filteredPhotos.length === 0) ? (
        <EmptyState actionLabel="See All Moments" onAction={() => state.handleCategoryChange('All')} />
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
          <main className="cel-wall">
            {state.filteredPhotos.map((photo, idx) => {
              const isFav = state.favoriteIds.includes(photo.id);
              return (
                <figure
                  key={photo.id}
                  style={{ margin: 0 }}
                  className={`cel-card ${idx === 0 || idx === 4 ? 'cel-card--featured' : ''}`}
                  onClick={() => { state.setViewerIndex(idx); handlers?.onPhotoSelect?.(photo, idx); }}
                >
                  <div style={{ aspectRatio: idx === 0 || idx === 4 ? '16 / 9' : '4 / 3', overflow: 'hidden' }}>
                    <img src={photo.url} alt={photo.alt} loading="lazy" className="fg-photo-card__img" />
                  </div>
                  <figcaption style={{ padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>{photo.title}</div>
                      <div style={{ fontSize: 11, color: 'var(--fg-muted)' }}>{photo.category} · {photo.takenAt}</div>
                    </div>
                    <button
                      type="button"
                      className="fg-btn"
                      onClick={(e) => { e.stopPropagation(); state.handleToggleFavorite(photo.id); }}
                      aria-label="Favorite photo"
                    >
                      <Heart size={13} fill={isFav ? 'var(--fg-accent)' : 'none'} color={isFav ? 'var(--fg-accent)' : 'currentColor'} />
                    </button>
                  </figcaption>
                </figure>
              );
            })}
          </main>
        )
      )}

      <footer className="fg-footer">Cheers to Forever · {branding.studioName}</footer>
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
