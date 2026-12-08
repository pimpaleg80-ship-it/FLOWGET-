import type { ComponentType } from 'react';

export type GalleryCollection = 'Luxury' | 'Cinematic' | 'Modern' | 'Creative';

export type GalleryTemplateId =
  | 'editorial-luxe'
  | 'royal-wedding'
  | 'modern-luxury'
  | 'wedding-journal'
  | 'cinematic-noir'
  | 'fullscreen-immersion'
  | 'velvet-frames'
  | 'modern-masonry'
  | 'bento-moments'
  | 'soft-minimal'
  | 'swiss-gallery'
  | 'storyline'
  | 'celebration'
  | 'polaroid-memories'
  | 'infinite-canvas';

export type GalleryTemplateSelectionId = 'classic-default' | GalleryTemplateId;

export type GalleryStatus = 'loaded' | 'loading' | 'empty' | 'error';

export type TypographyPreset =
  | 'editorial-serif'
  | 'modern-sans'
  | 'swiss-grotesk'
  | 'classic-heirloom';

export type HeaderStyle = 'minimal' | 'centered' | 'split' | 'floating';

export type CoverStyle = 'full-bleed' | 'split-editorial' | 'framed-archival' | 'compact';

export type ImageSpacing = 'tight' | 'balanced' | 'generous';

export type GridArrangement = 'default' | '2-col' | '3-col' | '4-col';

export type ImageCorners = 'sharp' | 'subtle' | 'soft' | 'rounded';

export type GalleryPresentation = 'standard' | 'framed-mat' | 'caption-below' | 'clean-edge';

export interface AlbumInfo {
  id: string;
  title: string;
  subtitle?: string;
  eventDate: string;
  location: string;
  coupleOrHost?: string;
  description?: string;
  coverPhotoId: string;
  categories: string[];
  totalCount?: number;
}

export interface GalleryPhoto {
  id: string;
  url: string;
  thumbnailUrl?: string;
  alt: string;
  title?: string;
  caption?: string;
  category: string;
  width: number;
  height: number;
  takenAt?: string;
  chapter?: string;
  cameraMeta?: string;
  featured?: boolean;
  isFavorite?: boolean;
}

export interface PhotographerBranding {
  studioName: string;
  tagline?: string;
  logoText?: string;
  logoUrl?: string;
  websiteUrl?: string;
  instagramHandle?: string;
  showPoweredBy?: boolean;
}

export interface GalleryThemeConfig {
  backgroundColor: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  accentColor: string;
  borderColor: string;
  typography: TypographyPreset;
  headerStyle: HeaderStyle;
  coverStyle: CoverStyle;
  imageSpacing: ImageSpacing;
  gridArrangement: GridArrangement;
  imageCorners: ImageCorners;
  presentation: GalleryPresentation;
}

export interface GalleryInteractionHandlers {
  onPhotoSelect?: (photo: GalleryPhoto, index: number) => void;
  onDownloadPhoto?: (photo: GalleryPhoto) => void;
  onDownloadAll?: () => void;
  onToggleFavorite?: (photoId: string) => void;
  onShareAlbum?: () => void;
  onCategoryChange?: (category: string) => void;
  onRetry?: () => void;
}

export interface GalleryTemplateProps {
  album: AlbumInfo;
  photos: GalleryPhoto[];
  branding: PhotographerBranding;
  theme?: Partial<GalleryThemeConfig>;
  handlers?: GalleryInteractionHandlers;
  status?: GalleryStatus;
  errorMessage?: string;
  activeCategory?: string;
  favoriteIds?: string[];
  className?: string;
  /** When true, photo clicks delegate to handlers.onPhotoSelect without opening built-in PhotoViewer. */
  disableBuiltInViewer?: boolean;
}

export interface TemplateRegistryEntry {
  id: GalleryTemplateId;
  name: string;
  collection: GalleryCollection;
  tagline: string;
  description: string;
  bestFor: string[];
  defaultTheme: GalleryThemeConfig;
  component: ComponentType<GalleryTemplateProps>;
}
