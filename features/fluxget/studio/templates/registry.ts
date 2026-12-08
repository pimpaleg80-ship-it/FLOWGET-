import type { DesignTier } from '../../shared/types/studio.ts';
import type {
  GalleryCollection,
  GalleryTemplateId,
  GalleryTemplateSelectionId,
  GalleryThemeConfig,
  TemplateRegistryEntry,
} from './types/gallery.ts';
import { EditorialLuxeTemplate, EDITORIAL_LUXE_THEME } from './EditorialLuxe/EditorialLuxeTemplate.tsx';
import { RoyalWeddingTemplate, ROYAL_WEDDING_THEME } from './RoyalWedding/RoyalWeddingTemplate.tsx';
import { ModernLuxuryTemplate, MODERN_LUXURY_THEME } from './ModernLuxury/ModernLuxuryTemplate.tsx';
import { WeddingJournalTemplate, WEDDING_JOURNAL_THEME } from './WeddingJournal/WeddingJournalTemplate.tsx';
import { CinematicNoirTemplate, CINEMATIC_NOIR_THEME } from './CinematicNoir/CinematicNoirTemplate.tsx';
import {
  FullscreenImmersionTemplate,
  FULLSCREEN_IMMERSION_THEME,
} from './FullscreenImmersion/FullscreenImmersionTemplate.tsx';
import { VelvetFramesTemplate, VELVET_FRAMES_THEME } from './VelvetFrames/VelvetFramesTemplate.tsx';
import { ModernMasonryTemplate, MODERN_MASONRY_THEME } from './ModernMasonry/ModernMasonryTemplate.tsx';
import { BentoMomentsTemplate, BENTO_MOMENTS_THEME } from './BentoMoments/BentoMomentsTemplate.tsx';
import { SoftMinimalTemplate, SOFT_MINIMAL_THEME } from './SoftMinimal/SoftMinimalTemplate.tsx';
import { SwissGalleryTemplate, SWISS_GALLERY_THEME } from './SwissGallery/SwissGalleryTemplate.tsx';
import { StorylineTemplate, STORYLINE_THEME } from './Storyline/StorylineTemplate.tsx';
import { CelebrationTemplate, CELEBRATION_THEME } from './Celebration/CelebrationTemplate.tsx';
import { PolaroidMemoriesTemplate, POLAROID_MEMORIES_THEME } from './PolaroidMemories/PolaroidMemoriesTemplate.tsx';
import { InfiniteCanvasTemplate, INFINITE_CANVAS_THEME } from './InfiniteCanvas/InfiniteCanvasTemplate.tsx';

export interface FluxGetTemplateRegistryEntry extends TemplateRegistryEntry {
  tier: DesignTier;
  defaultTheme: GalleryThemeConfig;
}

export const GALLERY_TEMPLATE_TIERS: Record<GalleryTemplateSelectionId, DesignTier> = {
  'classic-default': 'mini',
  // Mini / Trial starter collection
  'soft-minimal': 'mini',
  'modern-masonry': 'mini',
  'swiss-gallery': 'mini',
  celebration: 'mini',
  // Standard collection
  'modern-luxury': 'standard',
  'wedding-journal': 'standard',
  'fullscreen-immersion': 'standard',
  'bento-moments': 'standard',
  storyline: 'standard',
  'polaroid-memories': 'standard',
  // Premium flagship collection
  'editorial-luxe': 'premium',
  'royal-wedding': 'premium',
  'cinematic-noir': 'premium',
  'velvet-frames': 'premium',
  'infinite-canvas': 'premium',
};

export const GALLERY_COLLECTIONS: GalleryCollection[] = [
  'Luxury',
  'Cinematic',
  'Modern',
  'Creative',
];

export const GALLERY_TEMPLATE_REGISTRY: FluxGetTemplateRegistryEntry[] = [
  {
    id: 'editorial-luxe',
    name: 'Editorial Luxe',
    collection: 'Luxury',
    tier: GALLERY_TEMPLATE_TIERS['editorial-luxe'],
    tagline: 'Fine-art magazine spreads & serif typography',
    description:
      'High-fashion publication pacing combining full-bleed plates, asymmetrical diptychs, and refined editorial captions.',
    bestFor: ['Destination Weddings', 'Vogue-Style Editorials', 'Bridal Couture'],
    defaultTheme: EDITORIAL_LUXE_THEME,
    component: EditorialLuxeTemplate,
  },
  {
    id: 'royal-wedding',
    name: 'Royal Wedding',
    collection: 'Luxury',
    tier: GALLERY_TEMPLATE_TIERS['royal-wedding'],
    tagline: 'Heirloom forest charcoal & champagne gold',
    description:
      'Regal ceremony gallery featuring monogram crest details, fine hairline gold borders, and Roman plate numbering.',
    bestFor: ['Palace Weddings', 'Black-Tie Galas', 'Heritage Venues'],
    defaultTheme: ROYAL_WEDDING_THEME,
    component: RoyalWeddingTemplate,
  },
  {
    id: 'modern-luxury',
    name: 'Modern Luxury',
    collection: 'Luxury',
    tier: GALLERY_TEMPLATE_TIERS['modern-luxury'],
    tagline: 'Museum exhibition wall with generous negative space',
    description:
      'Minimalist museum-grade gallery balancing monumental statement frames with paired intimate portraits.',
    bestFor: ['Architectural Venues', 'Editorial Portraits', 'Artful Celebrations'],
    defaultTheme: MODERN_LUXURY_THEME,
    component: ModernLuxuryTemplate,
  },
  {
    id: 'wedding-journal',
    name: 'Wedding Journal',
    collection: 'Luxury',
    tier: GALLERY_TEMPLATE_TIERS['wedding-journal'],
    tagline: 'Storybook chapters with warm heirloom prose',
    description:
      'Chaptered photobook experience organizing every ceremony moment alongside curated narrative notes.',
    bestFor: ['Multi-Day Weddings', 'Intimate Elopements', 'Family Stories'],
    defaultTheme: WEDDING_JOURNAL_THEME,
    component: WeddingJournalTemplate,
  },
  {
    id: 'cinematic-noir',
    name: 'Cinematic Noir',
    collection: 'Cinematic',
    tier: GALLERY_TEMPLATE_TIERS['cinematic-noir'],
    tagline: 'Widescreen 21:9 dark theater stills',
    description:
      'Atmospheric midnight screening room built for dramatic contrast, low-light reception scenes, and film stills.',
    bestFor: ['Evening Receptions', 'Concerts & Galas', 'Editorial Cinema'],
    defaultTheme: CINEMATIC_NOIR_THEME,
    component: CinematicNoirTemplate,
  },
  {
    id: 'fullscreen-immersion',
    name: 'Fullscreen Immersion',
    collection: 'Cinematic',
    tier: GALLERY_TEMPLATE_TIERS['fullscreen-immersion'],
    tagline: 'Edge-to-edge full-viewport visual rhythm',
    description:
      'Distraction-free viewport panels letting dramatic wide frames command 100% of the screen.',
    bestFor: ['Landscape Elopements', 'Travel & Documentary', 'Bold Hero Sets'],
    defaultTheme: FULLSCREEN_IMMERSION_THEME,
    component: FullscreenImmersionTemplate,
  },
  {
    id: 'velvet-frames',
    name: 'Velvet Frames',
    collection: 'Cinematic',
    tier: GALLERY_TEMPLATE_TIERS['velvet-frames'],
    tagline: 'Dark gallery mats with museum placards',
    description:
      'Deep obsidian rooms framing every photograph in crisp archival passe-partout mats with brass-toned lighting.',
    bestFor: ['Fine Art Portraits', 'Studio Sessions', 'Evening Black-Tie'],
    defaultTheme: VELVET_FRAMES_THEME,
    component: VelvetFramesTemplate,
  },
  {
    id: 'modern-masonry',
    name: 'Modern Masonry',
    collection: 'Modern',
    tier: GALLERY_TEMPLATE_TIERS['modern-masonry'],
    tagline: 'Natural portrait & landscape aspect waterfall',
    description:
      'Effortless multi-column masonry preserving original portrait and landscape crops without rigid cropping.',
    bestFor: ['Weddings & Events', 'Documentary Coverage', 'Mixed Orientations'],
    defaultTheme: MODERN_MASONRY_THEME,
    component: ModernMasonryTemplate,
  },
  {
    id: 'bento-moments',
    name: 'Bento Moments',
    collection: 'Modern',
    tier: GALLERY_TEMPLATE_TIERS['bento-moments'],
    tagline: 'Modular Bento grid with event info tile',
    description:
      'Creative Bento-style photo arrangement pairing hero, portrait, and panoramic cells with crisp event metadata tiles.',
    bestFor: ['Brand Launches', 'Modern Weddings', 'Curated Highlights'],
    defaultTheme: BENTO_MOMENTS_THEME,
    component: BentoMomentsTemplate,
  },
  {
    id: 'soft-minimal',
    name: 'Soft Minimal',
    collection: 'Modern',
    tier: GALLERY_TEMPLATE_TIERS['soft-minimal'],
    tagline: 'Warm stone neutral calm',
    description:
      'Clean, spacious warm-neutral gallery with generous gutters, soft corners, and effortless mobile readability.',
    bestFor: ['Lifestyle & Family', 'Intimate Gatherings', 'Daylight Studios'],
    defaultTheme: SOFT_MINIMAL_THEME,
    component: SoftMinimalTemplate,
  },
  {
    id: 'swiss-gallery',
    name: 'Swiss Gallery',
    collection: 'Modern',
    tier: GALLERY_TEMPLATE_TIERS['swiss-gallery'],
    tagline: 'Structured grid & typographic precision',
    description:
      'International Typographic Style with 1px architectural grid lines, numbered index plates, and sharp grotesque hierarchy.',
    bestFor: ['Design Conferences', 'Architecture', 'Contemporary Art'],
    defaultTheme: SWISS_GALLERY_THEME,
    component: SwissGalleryTemplate,
  },
  {
    id: 'storyline',
    name: 'Storyline',
    collection: 'Creative',
    tier: GALLERY_TEMPLATE_TIERS['storyline'],
    tagline: 'Chronological hour-by-hour event flow',
    description:
      'Vertical timeline presentation tracing the celebration from morning details to the final sparkler send-off.',
    bestFor: ['Full-Day Weddings', 'Festivals', 'Milestone Retreats'],
    defaultTheme: STORYLINE_THEME,
    component: StorylineTemplate,
  },
  {
    id: 'celebration',
    name: 'Celebration',
    collection: 'Creative',
    tier: GALLERY_TEMPLATE_TIERS['celebration'],
    tagline: 'Warm festive party & milestone wall',
    description:
      'Joyful, refined celebration gallery with champagne-blush warmth, featured hero moments, and guest favorite hearts.',
    bestFor: ['Birthdays & Anniversaries', 'Cocktail Parties', 'Sangeet & Receptions'],
    defaultTheme: CELEBRATION_THEME,
    component: CelebrationTemplate,
  },
  {
    id: 'polaroid-memories',
    name: 'Polaroid Memories',
    collection: 'Creative',
    tier: GALLERY_TEMPLATE_TIERS['polaroid-memories'],
    tagline: 'Tactile instant prints & handwritten notes',
    description:
      'Nostalgic keepsake desk arrangement with white instant-film borders, subtle organic angles, and handwritten titles.',
    bestFor: ['Afterparties', 'Private Dinners', 'Guest Candid Walls'],
    defaultTheme: POLAROID_MEMORIES_THEME,
    component: PolaroidMemoriesTemplate,
  },
  {
    id: 'infinite-canvas',
    name: 'Infinite Canvas',
    collection: 'Creative',
    tier: GALLERY_TEMPLATE_TIERS['infinite-canvas'],
    tagline: 'Interactive pan-and-zoom spatial board',
    description:
      'Modern immersive image-first spatial canvas where guests drag, zoom, and explore photographs like a curated studio wall.',
    bestFor: ['Creative Agencies', 'Editorial Lookbooks', 'Interactive Showcases'],
    defaultTheme: INFINITE_CANVAS_THEME,
    component: InfiniteCanvasTemplate,
  },
];

export function isGalleryTemplateId(value: string | null | undefined): value is GalleryTemplateId {
  return GALLERY_TEMPLATE_REGISTRY.some((entry) => entry.id === value);
}

export function getGalleryTemplateById(
  id: string | null | undefined,
): FluxGetTemplateRegistryEntry {
  return (
    GALLERY_TEMPLATE_REGISTRY.find((entry) => entry.id === id) ??
    GALLERY_TEMPLATE_REGISTRY[0]
  );
}
