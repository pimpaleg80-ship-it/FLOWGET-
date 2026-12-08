import React from 'react';
import { Download, Heart, Share2 } from 'lucide-react';
import type { AlbumInfo, HeaderStyle, PhotographerBranding } from '../../types/gallery';

export interface AlbumHeaderProps {
  album: AlbumInfo;
  branding: PhotographerBranding;
  headerStyle?: HeaderStyle;
  favoriteCount?: number;
  showFavoritesOnly?: boolean;
  onToggleFavoritesFilter?: () => void;
  onDownloadAll?: () => void;
  onShare?: () => void;
}

export const AlbumHeader: React.FC<AlbumHeaderProps> = ({
  album,
  branding,
  headerStyle = 'minimal',
  favoriteCount = 0,
  showFavoritesOnly = false,
  onToggleFavoritesFilter,
  onDownloadAll,
  onShare,
}) => {
  return (
    <header className={`fg-header fg-header--${headerStyle}`}>
      <div className="fg-header__brand">
        <span>{branding.studioName}</span>
        {headerStyle === 'split' && (
          <span style={{ opacity: 0.45, fontSize: '12px' }}>· {album.title}</span>
        )}
      </div>

      <div className="fg-header__actions">
        {onToggleFavoritesFilter && (
          <button
            type="button"
            className={`fg-btn ${showFavoritesOnly ? 'fg-btn--primary' : ''}`}
            onClick={onToggleFavoritesFilter}
            aria-label="Filter favorite photographs"
          >
            <Heart size={13} fill={showFavoritesOnly ? 'currentColor' : 'none'} />
            <span>Saved ({favoriteCount})</span>
          </button>
        )}
        {onShare && (
          <button type="button" className="fg-btn" onClick={onShare} aria-label="Share gallery">
            <Share2 size={13} />
            <span>Share</span>
          </button>
        )}
        {onDownloadAll && (
          <button type="button" className="fg-btn fg-btn--primary" onClick={onDownloadAll}>
            <Download size={13} />
            <span>Download</span>
          </button>
        )}
      </div>
    </header>
  );
};
