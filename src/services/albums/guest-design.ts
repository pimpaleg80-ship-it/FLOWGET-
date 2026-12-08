import { z } from 'zod';
import type { PlanDto } from '../billing/plans.service.ts';

export type DesignTier = 'trial' | 'mini' | 'standard' | 'premium';

export type CoverTemplateId =
  | 'classic'
  | 'full'
  | 'split'
  | 'cinematic'
  | 'editorial'
  | 'minimal'
  | 'frames'
  | 'signature';

export type GuestThemeId = 'classic' | 'burgundy' | 'ivory' | 'midnight' | 'sage' | 'custom';
export type GuestAnimId = 'none' | 'fade' | 'slide' | 'cinematic' | 'frames' | 'editorial';
export type GuestFontId = 'serif' | 'classic' | 'sans';
export type GuestGalleryLayoutId = 'grid' | 'masonry' | 'editorial' | 'featured';
export type BrandingPositionId = 'tl' | 'tc' | 'bc';
export type ImageSpacingId = 'compact' | 'comfortable' | 'spacious';
export type ImageRadiusId = 'sharp' | 'rounded' | 'soft';
export type HeaderAlignId = 'center' | 'left';
export type GalleryTemplateSelectionId =
  | 'classic-default'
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

export const GALLERY_TEMPLATE_IDS = [
  'classic-default',
  'editorial-luxe',
  'royal-wedding',
  'modern-luxury',
  'wedding-journal',
  'cinematic-noir',
  'fullscreen-immersion',
  'velvet-frames',
  'modern-masonry',
  'bento-moments',
  'soft-minimal',
  'swiss-gallery',
  'storyline',
  'celebration',
  'polaroid-memories',
  'infinite-canvas',
] as const;

export interface GuestExperienceDesign {
  template: CoverTemplateId;
  theme: GuestThemeId;
  background_color: string;
  accent_color: string;
  text_color: string;
  animation: GuestAnimId;
  font: GuestFontId;
  gallery_layout: GuestGalleryLayoutId;
  cover_image_reference: string | null;
  welcome_heading: string;
  welcome_subtitle: string;
  welcome_description: string;
  photographer_logo_reference: string | null;
  studio_name: string;
  branding_position: BrandingPositionId;
  watermark_enabled: boolean;
  image_spacing?: ImageSpacingId;
  image_radius?: ImageRadiusId;
  header_align?: HeaderAlignId;
  gallery_template?: GalleryTemplateSelectionId;
  updated_at?: string;
}

export const DEFAULT_GUEST_DESIGN: GuestExperienceDesign = {
  template: 'classic',
  theme: 'classic',
  background_color: '#FDEEF2',
  accent_color: '#7A0B2E',
  text_color: '#4A0A1F',
  animation: 'none',
  font: 'serif',
  gallery_layout: 'grid',
  cover_image_reference: null,
  welcome_heading: '',
  welcome_subtitle: '',
  welcome_description: '',
  photographer_logo_reference: null,
  studio_name: '',
  branding_position: 'tc',
  watermark_enabled: false,
  image_spacing: 'comfortable',
  image_radius: 'rounded',
  header_align: 'center',
  gallery_template: 'classic-default',
};

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export const guestDesignSchema = z.object({
  template: z.enum(['classic', 'full', 'split', 'cinematic', 'editorial', 'minimal', 'frames', 'signature']),
  theme: z.enum(['classic', 'burgundy', 'ivory', 'midnight', 'sage', 'custom']),
  background_color: z.string().regex(HEX_RE),
  accent_color: z.string().regex(HEX_RE),
  text_color: z.string().regex(HEX_RE),
  animation: z.enum(['none', 'fade', 'slide', 'cinematic', 'frames', 'editorial']),
  font: z.enum(['serif', 'classic', 'sans']),
  gallery_layout: z.enum(['grid', 'masonry', 'editorial', 'featured']),
  cover_image_reference: z.string().max(500).nullable(),
  welcome_heading: z.string().max(60),
  welcome_subtitle: z.string().max(80),
  welcome_description: z.string().max(140),
  photographer_logo_reference: z.string().max(500).nullable(),
  studio_name: z.string().max(40),
  branding_position: z.enum(['tl', 'tc', 'bc']),
  watermark_enabled: z.boolean(),
  image_spacing: z.enum(['compact', 'comfortable', 'spacious']).optional().default('comfortable'),
  image_radius: z.enum(['sharp', 'rounded', 'soft']).optional().default('rounded'),
  header_align: z.enum(['center', 'left']).optional().default('center'),
  gallery_template: z.enum(GALLERY_TEMPLATE_IDS).optional().default('classic-default'),
});

const TIER_RANK: Record<DesignTier, number> = {
  trial: 0,
  mini: 0,
  standard: 1,
  premium: 2,
};

const TEMPLATE_NEED: Record<CoverTemplateId, DesignTier> = {
  classic: 'mini',
  full: 'standard',
  split: 'standard',
  cinematic: 'premium',
  editorial: 'premium',
  minimal: 'premium',
  frames: 'premium',
  signature: 'premium',
};

const THEME_NEED: Record<GuestThemeId, DesignTier> = {
  classic: 'mini',
  burgundy: 'standard',
  ivory: 'standard',
  midnight: 'standard',
  sage: 'standard',
  custom: 'premium',
};

const ANIM_NEED: Record<GuestAnimId, DesignTier> = {
  none: 'mini',
  fade: 'standard',
  slide: 'standard',
  cinematic: 'premium',
  frames: 'premium',
  editorial: 'premium',
};

const FONT_NEED: Record<GuestFontId, DesignTier> = {
  serif: 'mini',
  classic: 'standard',
  sans: 'standard',
};

const LAYOUT_NEED: Record<GuestGalleryLayoutId, DesignTier> = {
  grid: 'mini',
  masonry: 'premium',
  editorial: 'premium',
  featured: 'premium',
};

export const GALLERY_TEMPLATE_NEED: Record<GalleryTemplateSelectionId, DesignTier> = {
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

export function getPlanDesignTier(plan: Pick<PlanDto, 'slug' | 'is_trial'> | null): DesignTier {
  if (!plan || plan.is_trial || plan.slug === 'free-trial') return 'trial';
  if (plan.slug === 'mini-monthly') return 'mini';
  if (plan.slug === 'standard-monthly') return 'standard';
  if (plan.slug === 'premium-monthly' || plan.slug === 'pro-monthly') return 'premium';
  return 'standard';
}

export function parseGuestDesignJson(raw: string | null | undefined): GuestExperienceDesign {
  if (!raw) return { ...DEFAULT_GUEST_DESIGN };
  try {
    const parsed = JSON.parse(raw) as Partial<GuestExperienceDesign>;
    return {
      ...DEFAULT_GUEST_DESIGN,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_GUEST_DESIGN };
  }
}

export function validateGuestDesignForTier(
  incoming: GuestExperienceDesign,
  tier: DesignTier,
  existing: GuestExperienceDesign | null,
): { ok: true; design: GuestExperienceDesign } | { ok: false; message: string } {
  const rank = TIER_RANK[tier];
  const prev = existing ?? DEFAULT_GUEST_DESIGN;

  // Reject any newly selected feature above the verified subscription tier.
  // If a customer downgraded, preserve unchanged previously-saved fields without allowing new locked edits.
  if (TIER_RANK[TEMPLATE_NEED[incoming.template]] > rank && incoming.template !== prev.template) {
    return { ok: false, message: 'Selected cover template requires a higher plan.' };
  }
  if (TIER_RANK[THEME_NEED[incoming.theme]] > rank && incoming.theme !== prev.theme) {
    return { ok: false, message: 'Selected color theme requires a higher plan.' };
  }
  if (TIER_RANK[ANIM_NEED[incoming.animation]] > rank && incoming.animation !== prev.animation) {
    return { ok: false, message: 'Selected animation requires a higher plan.' };
  }
  if (TIER_RANK[FONT_NEED[incoming.font]] > rank && incoming.font !== prev.font) {
    return { ok: false, message: 'Selected typography requires a higher plan.' };
  }
  if (TIER_RANK[LAYOUT_NEED[incoming.gallery_layout]] > rank && incoming.gallery_layout !== prev.gallery_layout) {
    return { ok: false, message: 'Selected gallery layout requires Premium.' };
  }
  const incomingTemplate = incoming.gallery_template ?? 'classic-default';
  const prevTemplate = prev.gallery_template ?? 'classic-default';
  if (TIER_RANK[GALLERY_TEMPLATE_NEED[incomingTemplate]] > rank && incomingTemplate !== prevTemplate) {
    return { ok: false, message: 'Selected gallery template requires a higher plan.' };
  }

  if (rank < TIER_RANK.standard) {
    const changedWelcome =
      incoming.welcome_heading !== prev.welcome_heading ||
      incoming.welcome_subtitle !== prev.welcome_subtitle ||
      incoming.welcome_description !== prev.welcome_description;
    if (changedWelcome) {
      return { ok: false, message: 'Custom welcome messages require Standard or higher.' };
    }
  }

  if (rank < TIER_RANK.premium) {
    const changedBranding =
      incoming.photographer_logo_reference !== prev.photographer_logo_reference ||
      incoming.studio_name !== prev.studio_name ||
      incoming.watermark_enabled !== prev.watermark_enabled;
    if (changedBranding) {
      return { ok: false, message: 'Photographer branding and watermarks require Premium.' };
    }
  }

  return {
    ok: true,
    design: {
      ...incoming,
      updated_at: new Date().toISOString(),
    },
  };
}
