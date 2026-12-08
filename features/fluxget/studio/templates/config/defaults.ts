import { onAccentColor } from '../../data/guestDesign.ts';
import type {
  GalleryThemeConfig,
  ImageCorners,
  ImageSpacing,
  TypographyPreset,
} from '../types/gallery';

export const BASE_THEME_DEFAULTS: GalleryThemeConfig = {
  backgroundColor: '#FAF8F5',
  surfaceColor: '#FFFFFF',
  textColor: '#171615',
  mutedTextColor: '#6E6963',
  accentColor: '#9B7B56',
  borderColor: '#E7E1D8',
  typography: 'editorial-serif',
  headerStyle: 'minimal',
  coverStyle: 'full-bleed',
  imageSpacing: 'balanced',
  gridArrangement: 'default',
  imageCorners: 'sharp',
  presentation: 'standard',
};

export const TYPOGRAPHY_TOKENS: Record<
  TypographyPreset,
  { display: string; body: string; mono: string }
> = {
  'editorial-serif': {
    display: "'Cormorant Garamond', Georgia, serif",
    body: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
    mono: "'DM Mono', ui-monospace, monospace",
  },
  'modern-sans': {
    display: "'Plus Jakarta Sans', 'Inter', sans-serif",
    body: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
    mono: "'DM Mono', ui-monospace, monospace",
  },
  'swiss-grotesk': {
    display: "'Inter', Helvetica, Arial, sans-serif",
    body: "'Inter', Helvetica, Arial, sans-serif",
    mono: "'DM Mono', ui-monospace, monospace",
  },
  'classic-heirloom': {
    display: "'Playfair Display', Georgia, serif",
    body: "'Plus Jakarta Sans', 'Inter', sans-serif",
    mono: "'DM Mono', ui-monospace, monospace",
  },
};

export const SPACING_PX: Record<ImageSpacing, string> = {
  tight: '8px',
  balanced: '20px',
  generous: '36px',
};

export const CORNER_RADIUS: Record<ImageCorners, string> = {
  sharp: '0px',
  subtle: '4px',
  soft: '12px',
  rounded: '20px',
};

export function mergeTheme(
  templateDefault: GalleryThemeConfig,
  override?: Partial<GalleryThemeConfig>
): GalleryThemeConfig {
  return {
    ...templateDefault,
    ...(override ?? {}),
  };
}

export function themeToCssVars(theme: GalleryThemeConfig): Record<string, string> {
  const fonts = TYPOGRAPHY_TOKENS[theme.typography];
  return {
    '--fg-bg': theme.backgroundColor,
    '--fg-surface': theme.surfaceColor,
    '--fg-text': theme.textColor,
    '--fg-muted': theme.mutedTextColor,
    '--fg-accent': theme.accentColor,
    '--fg-on-accent': onAccentColor(theme.accentColor),
    '--fg-border': theme.borderColor,
    '--fg-font-display': fonts.display,
    '--fg-font-body': fonts.body,
    '--fg-font-mono': fonts.mono,
    '--fg-gap': SPACING_PX[theme.imageSpacing],
    '--fg-radius': CORNER_RADIUS[theme.imageCorners],
  };
}
