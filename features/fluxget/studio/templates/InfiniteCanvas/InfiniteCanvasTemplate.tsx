import React, { useRef, useState } from 'react';
import { Maximize2, Minus, Plus, RotateCcw } from 'lucide-react';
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
import './InfiniteCanvas.css';

export const INFINITE_CANVAS_THEME: GalleryThemeConfig = {
  backgroundColor: '#121316',
  surfaceColor: '#1C1D22',
  textColor: '#F3F4F6',
  mutedTextColor: '#9CA3AF',
  accentColor: '#E5E7EB',
  borderColor: '#2A2C33',
  typography: 'modern-sans',
  headerStyle: 'minimal',
  coverStyle: 'compact',
  imageSpacing: 'balanced',
  gridArrangement: 'default',
  imageCorners: 'soft',
  presentation: 'clean-edge',
};

const CANVAS_LAYOUT = [
  { x: 460, y: 240, w: 460, h: 280 },
  { x: 140, y: 120, w: 260, h: 340 },
  { x: 980, y: 110, w: 280, h: 280 },
  { x: 170, y: 510, w: 250, h: 320 },
  { x: 480, y: 560, w: 420, h: 250 },
  { x: 960, y: 440, w: 320, h: 240 },
  { x: 540, y: 10, w: 310, h: 200 },
  { x: 950, y: 710, w: 220, h: 280 },
  { x: 60, y: 310, w: 240, h: 180 },
];

export const InfiniteCanvasTemplate: React.FC<GalleryTemplateProps> = (props) => {
  const { album, branding, handlers, status = 'loaded', errorMessage, className = '' } = props;
  const { theme, style } = getRootStyle(INFINITE_CANVAS_THEME, props.theme);
  const state = useGalleryState(props);

  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(0.85);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number; moved: boolean }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
    moved: false,
  });

  return (
    <div className={`fg-template-root tpl-infinite-canvas ${className}`} style={style}>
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
        eyebrow={`Spatial Canvas · Drag to Pan · Click Any Frame`}
      />
      <GalleryNavigation
        categories={album.categories}
        activeCategory={state.activeCategory}
        onSelectCategory={state.handleCategoryChange}
        totalPhotos={state.filteredPhotos.length}
      />

      {status === 'loading' && <LoadingState label="Arranging spatial moodboard…" />}
      {status === 'error' && <ErrorState message={errorMessage} onRetry={handlers?.onRetry} />}
      {status === 'empty' || (status === 'loaded' && state.filteredPhotos.length === 0) ? (
        <EmptyState actionLabel="Reset Canvas" onAction={() => state.handleCategoryChange('All')} />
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
          <main
            className="ic-viewport"
            onPointerDown={(e) => {
              dragRef.current = {
                active: true,
                startX: e.clientX,
                startY: e.clientY,
                origX: offset.x,
                origY: offset.y,
                moved: false,
              };
            }}
            onPointerMove={(e) => {
              if (!dragRef.current.active) return;
              const dx = e.clientX - dragRef.current.startX;
              const dy = e.clientY - dragRef.current.startY;
              if (Math.abs(dx) > 5 || Math.abs(dy) > 5) dragRef.current.moved = true;
              setOffset({ x: dragRef.current.origX + dx, y: dragRef.current.origY + dy });
            }}
            onPointerUp={() => { dragRef.current.active = false; }}
            onPointerLeave={() => { dragRef.current.active = false; }}
          >
            <div
              className="ic-stage"
              style={{
                transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px)) scale(${zoom})`,
              }}
            >
              {state.filteredPhotos.map((photo, idx) => {
                const pos = CANVAS_LAYOUT[idx % CANVAS_LAYOUT.length];
                return (
                  <figure
                    key={photo.id}
                    className="ic-node"
                    style={{ margin: 0, left: pos.x, top: pos.y, width: pos.w, height: pos.h }}
                    onClick={() => {
                      if (!dragRef.current.moved) {
                        state.setViewerIndex(idx);
                        handlers?.onPhotoSelect?.(photo, idx);
                      }
                    }}
                  >
                    <img src={photo.url} alt={photo.alt} draggable={false} className="fg-photo-card__img" />
                  </figure>
                );
              })}
            </div>

            <div className="ic-hud">
              <button type="button" className="fg-btn" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))} aria-label="Zoom out">
                <Minus size={13} />
              </button>
              <button type="button" className="fg-btn" onClick={() => setZoom((z) => Math.min(1.5, +(z + 0.15).toFixed(2)))} aria-label="Zoom in">
                <Plus size={13} />
              </button>
              <button type="button" className="fg-btn" onClick={() => { setOffset({ x: 0, y: 0 }); setZoom(0.85); }} aria-label="Reset view">
                <RotateCcw size={13} />
              </button>
              <button type="button" className="fg-btn" onClick={() => state.setViewerIndex(0)} aria-label="Open viewer">
                <Maximize2 size={13} />
              </button>
            </div>
          </main>
        )
      )}

      <footer className="fg-footer">{branding.studioName} · Spatial Canvas Gallery</footer>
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
