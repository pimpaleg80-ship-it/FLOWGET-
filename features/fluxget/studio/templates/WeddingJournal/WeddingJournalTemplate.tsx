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
import { getRootStyle, groupByChapter } from '../templateHelpers';
import './WeddingJournal.css';

export const WEDDING_JOURNAL_THEME: GalleryThemeConfig = {
  backgroundColor: '#FBF9F5',
  surfaceColor: '#FFFFFF',
  textColor: '#231F1D',
  mutedTextColor: '#756C65',
  accentColor: '#7C5D43',
  borderColor: '#E5DDD3',
  typography: 'editorial-serif',
  headerStyle: 'split',
  coverStyle: 'framed-archival',
  imageSpacing: 'balanced',
  gridArrangement: 'default',
  imageCorners: 'subtle',
  presentation: 'caption-below',
};

export const WeddingJournalTemplate: React.FC<GalleryTemplateProps> = (props) => {
  const { album, branding, handlers, status = 'loaded', errorMessage, className = '' } = props;
  const { theme, style } = getRootStyle(WEDDING_JOURNAL_THEME, props.theme);
  const state = useGalleryState(props);
  const chapters = groupByChapter(state.filteredPhotos);

  return (
    <div className={`fg-template-root tpl-wedding-journal ${className}`} style={style}>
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

      {status === 'loading' && <LoadingState label="Opening journal chapters…" />}
      {status === 'error' && <ErrorState message={errorMessage} onRetry={handlers?.onRetry} />}
      {status === 'empty' || (status === 'loaded' && state.filteredPhotos.length === 0) ? (
        <EmptyState actionLabel="Read All Chapters" onAction={() => state.handleCategoryChange('All')} />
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
          <main className="wj-body">
            {chapters.map(({ chapter, items }) => (
              <section key={chapter}>
                <div className="wj-chapter-head">
                  <div style={{ fontFamily: 'var(--fg-font-mono)', fontSize: 11, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--fg-accent)' }}>
                    {items[0]?.takenAt ?? 'Journal Entry'}
                  </div>
                  <div>
                    <h2 style={{ fontFamily: 'var(--fg-font-display)', fontSize: '1.85rem', margin: '0 0 8px', fontWeight: 500 }}>
                      {chapter}
                    </h2>
                    <p style={{ margin: 0, fontSize: 14, color: 'var(--fg-muted)', lineHeight: 1.65 }}>
                      {items[0]?.caption}
                    </p>
                  </div>
                </div>
                <div className="wj-chapter-grid">
                  {items.map((photo) => {
                    const globalIndex = state.filteredPhotos.findIndex((p) => p.id === photo.id);
                    return (
                      <figure
                        key={photo.id}
                        style={{ margin: 0 }}
                        className="fg-photo-card"
                        onClick={() => { state.setViewerIndex(globalIndex); handlers?.onPhotoSelect?.(photo, globalIndex); }}
                      >
                        <div style={{ aspectRatio: photo.width > photo.height ? '16 / 10' : '4 / 5', overflow: 'hidden' }}>
                          <img src={photo.url} alt={photo.alt} loading="lazy" className="fg-photo-card__img" />
                        </div>
                        <figcaption style={{ padding: '10px 4px', fontSize: 13, color: 'var(--fg-muted)' }}>
                          {photo.title}
                        </figcaption>
                      </figure>
                    );
                  })}
                </div>
              </section>
            ))}
          </main>
        )
      )}

      <footer className="fg-footer">Written in Light · {branding.studioName}</footer>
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
