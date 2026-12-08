import type {
  BrandingPositionId,
  CoverTemplateId,
  DesignTier,
  GuestAnimId,
  GuestExperienceDesign,
  GuestFontId,
  GuestGalleryLayoutId,
  GuestThemeId,
  HeaderAlignId,
  ImageRadiusId,
  ImageSpacingId,
} from '../../shared/types/studio.ts';
import type { StudioEntitlement } from '../services/billingService.ts';

export const TIER_RANK: Record<DesignTier, number> = {
  trial: 0,
  mini: 0,
  standard: 1,
  premium: 2,
};

export const TIER_LABEL: Record<DesignTier, string> = {
  trial: 'Free Trial',
  mini: 'Mini',
  standard: 'Standard',
  premium: 'Premium',
};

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

export const IMAGE_SPACINGS: Record<ImageSpacingId, { label: string; gapPx: number }> = {
  compact: { label: 'Compact', gapPx: 6 },
  comfortable: { label: 'Balanced', gapPx: 12 },
  spacious: { label: 'Airy', gapPx: 20 },
};

export const IMAGE_RADII: Record<ImageRadiusId, { label: string; radiusPx: number }> = {
  sharp: { label: 'Sharp', radiusPx: 2 },
  rounded: { label: 'Rounded', radiusPx: 10 },
  soft: { label: 'Soft', radiusPx: 18 },
};

export const HEADER_ALIGNS: Record<HeaderAlignId, string> = {
  center: 'Centered',
  left: 'Left aligned',
};

export function resolveGalleryPresentation(design: GuestExperienceDesign) {
  const spacing = IMAGE_SPACINGS[design.image_spacing ?? 'comfortable'] ?? IMAGE_SPACINGS.comfortable;
  const radius = IMAGE_RADII[design.image_radius ?? 'rounded'] ?? IMAGE_RADII.rounded;
  const headerAlign: HeaderAlignId = design.header_align === 'left' ? 'left' : 'center';
  return {
    gapPx: spacing.gapPx,
    radiusPx: radius.radiusPx,
    headerAlign,
  };
}

export const GUEST_THEMES: Record<
  Exclude<GuestThemeId, 'custom'>,
  { name: string; bg: string; accent: string; text: string; surface: string; need: DesignTier }
> = {
  classic: { name: 'FLUXGET Classic', bg: '#FDEEF2', accent: '#7A0B2E', text: '#4A0A1F', surface: '#FFFFFF', need: 'mini' },
  burgundy: { name: 'Burgundy Elegance', bg: '#7A0B2E', accent: '#FFD60A', text: '#FFF4F7', surface: '#5E0823', need: 'standard' },
  ivory: { name: 'Ivory Romance', bg: '#FBF6EE', accent: '#B5546B', text: '#3B2A2A', surface: '#FFFFFF', need: 'standard' },
  midnight: { name: 'Midnight', bg: '#0F172A', accent: '#E5C07B', text: '#F1F5F9', surface: '#1E293B', need: 'standard' },
  sage: { name: 'Sage & Cream', bg: '#F4F1E6', accent: '#6B8564', text: '#2F3B2D', surface: '#FFFFFF', need: 'standard' },
};

export const COVER_TEMPLATES: Record<CoverTemplateId, { name: string; need: DesignTier }> = {
  classic: { name: 'Classic Cover', need: 'mini' },
  full: { name: 'Full Image', need: 'standard' },
  split: { name: 'Editorial Split', need: 'standard' },
  cinematic: { name: 'Cinematic', need: 'premium' },
  editorial: { name: 'Editorial', need: 'premium' },
  minimal: { name: 'Minimal Luxury', need: 'premium' },
  frames: { name: 'Memory Frames', need: 'premium' },
  signature: { name: 'Signature Cover', need: 'premium' },
};

export const GUEST_ANIMS: Record<GuestAnimId, { name: string; desc: string; need: DesignTier }> = {
  none: { name: 'Static cover', desc: 'No motion. Opens instantly.', need: 'mini' },
  fade: { name: 'Soft Fade Reveal', desc: 'Image and title fade in gently.', need: 'standard' },
  slide: { name: 'Elegant Slide Reveal', desc: 'Image and text glide into place.', need: 'standard' },
  cinematic: { name: 'Cinematic Reveal', desc: 'Slow image reveal with subtle movement.', need: 'premium' },
  frames: { name: 'Memory Frames', desc: 'Photo frames appear one after another.', need: 'premium' },
  editorial: { name: 'Elegant Editorial', desc: 'Typography first, minimal motion.', need: 'premium' },
};

export const GUEST_FONTS: Record<
  GuestFontId,
  { name: string; family: string; weight: number; italic: boolean; need: DesignTier }
> = {
  serif: { name: 'Serif', family: "'Playfair Display', Georgia, serif", weight: 600, italic: false, need: 'mini' },
  classic: { name: 'Classic Italic', family: "'Cormorant Garamond', Georgia, serif", weight: 600, italic: true, need: 'standard' },
  sans: { name: 'Modern Sans', family: 'Inter, system-ui, sans-serif', weight: 800, italic: false, need: 'standard' },
};

export const GUEST_LAYOUTS: Record<GuestGalleryLayoutId, { name: string; desc: string; need: DesignTier }> = {
  grid: { name: 'Clean Grid', desc: 'Even, tidy rows.', need: 'mini' },
  masonry: { name: 'Masonry', desc: 'Natural photo proportions.', need: 'premium' },
  editorial: { name: 'Editorial', desc: 'Wide frames and pairs.', need: 'premium' },
  featured: { name: 'Featured Photo', desc: 'One hero, then a grid.', need: 'premium' },
};

export const BRANDING_POSITIONS: Record<BrandingPositionId, string> = {
  tl: 'Top left',
  tc: 'Top center',
  bc: 'Bottom center',
};

export function resolveUserDesignTier(entitlement: StudioEntitlement | null): DesignTier {
  const sub = entitlement?.subscription;
  const plan = entitlement?.plan;
  if (!sub || !plan || sub.status === 'EXPIRED' || sub.status === 'CANCELLED' || sub.status === 'SUSPENDED') {
    return 'trial';
  }
  if (sub.is_trial || plan.is_trial || plan.slug === 'free-trial' || entitlement?.plan_key === 'free_trial') return 'trial';
  if (entitlement?.plan_key === 'mini' || plan.slug === 'mini-monthly') return 'mini';
  if (entitlement?.plan_key === 'standard' || plan.slug === 'standard-monthly') return 'standard';
  if (entitlement?.plan_key === 'premium' || plan.slug === 'premium-monthly' || plan.slug === 'pro-monthly') return 'premium';
  return 'standard';
}

export function canUseTier(current: DesignTier, need: DesignTier): boolean {
  return TIER_RANK[current] >= TIER_RANK[need];
}

export function hexLuminance(hex: string): number {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length !== 6) return 0.5;
  const vals = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * vals[0] + 0.7152 * vals[1] + 0.0722 * vals[2];
}

export function contrastRatio(a: string, b: string): number {
  const x = hexLuminance(a);
  const y = hexLuminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export function onAccentColor(hex: string): string {
  return hexLuminance(hex) > 0.5 ? '#1b1b1b' : '#ffffff';
}

export function resolveGuestThemeVars(design: GuestExperienceDesign) {
  if (design.theme === 'custom') {
    return {
      bg: design.background_color,
      accent: design.accent_color,
      text: design.text_color,
      surface: hexLuminance(design.background_color) > 0.5 ? '#ffffff' : 'rgba(0,0,0,0.2)',
    };
  }
  const preset = GUEST_THEMES[design.theme] ?? GUEST_THEMES.classic;
  return {
    bg: preset.bg,
    accent: preset.accent,
    text: preset.text,
    surface: preset.surface,
  };
}
