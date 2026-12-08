import React from 'react';

export interface GalleryNavigationProps {
  categories: string[];
  activeCategory: string;
  onSelectCategory: (category: string) => void;
  totalPhotos: number;
}

export const GalleryNavigation: React.FC<GalleryNavigationProps> = ({
  categories,
  activeCategory,
  onSelectCategory,
  totalPhotos,
}) => {
  return (
    <nav className="fg-nav" aria-label="Gallery chapters">
      <div className="fg-nav__tabs" role="tablist">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            role="tab"
            aria-selected={activeCategory === cat}
            className={`fg-nav__tab ${activeCategory === cat ? 'fg-nav__tab--active' : ''}`}
            onClick={() => onSelectCategory(cat)}
          >
            {cat}
          </button>
        ))}
      </div>
      <div style={{ fontSize: 12, color: 'var(--fg-muted)', fontFamily: 'var(--fg-font-mono)' }}>
        {totalPhotos} {totalPhotos === 1 ? 'photograph' : 'photographs'}
      </div>
    </nav>
  );
};
