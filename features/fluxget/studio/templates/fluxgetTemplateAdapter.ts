import type {
  GuestExperienceDesign,
  StudioMediaItem,
} from '../../shared/types/studio.ts';
import { hexLuminance, resolveGuestThemeVars } from '../data/guestDesign.ts';
import { getGalleryTemplateById } from './registry.ts';
import type {
  AlbumInfo,
  GalleryPhoto,
  GalleryThemeConfig,
  PhotographerBranding,
} from './types/gallery.ts';

export interface FluxGetAlbumAdapterInput {
  albumId: string;
  title: string;
  eventDate?: string | null;
  location?: string | null;
  description?: string | null;
  coverImageUrl?: string | null;
  logoImageUrl?: string | null;
  totalCount?: number;
}

export interface PreviewPhotoInput {
  id: string;
  url: string;
  alt: string;
}

function cleanPhotoTitle(filename: string): string {
  return filename
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

export function mediaItemToGalleryPhoto(item: StudioMediaItem, index: number): GalleryPhoto {
  const isVideo = item.media_type === 'video' || item.mime_type.startsWith('video/');
  const title = cleanPhotoTitle(item.original_filename) || `Moment ${index + 1}`;
  return {
    id: item.id,
    url: item.preview_url || item.thumbnail_url || item.content_url || '',
    thumbnailUrl: item.thumbnail_url || item.preview_url || item.content_url || '',
    alt: item.original_filename || title,
    title,
    category: isVideo ? 'Videos' : 'Photos',
    width: item.width && item.width > 0 ? item.width : 1200,
    height: item.height && item.height > 0 ? item.height : 900,
    takenAt: item.created_at ? new Date(item.created_at).toLocaleDateString() : undefined,
    chapter: isVideo ? 'Videos' : 'Highlights',
    featured: index === 0,
  };
}

export function previewPhotosToGalleryPhotos(items: PreviewPhotoInput[]): GalleryPhoto[] {
  return items.map((item, index) => ({
    id: item.id,
    url: item.url,
    thumbnailUrl: item.url,
    alt: item.alt,
    title: cleanPhotoTitle(item.alt) || `Moment ${index + 1}`,
    category: 'Photos',
    width: 1200,
    height: 900,
    chapter: 'Highlights',
    featured: index === 0,
  }));
}

export function buildTemplateThemeOverride(
  design: GuestExperienceDesign,
): Partial<GalleryThemeConfig> {
  const entry = getGalleryTemplateById(design.gallery_template);
  const override: Partial<GalleryThemeConfig> = {};

  // Keep the imported template's signature color palette when using the base FluxGet Classic preset,
  // and layer custom theme colors when the photographer selects a different palette or custom hex values.
  if (design.theme !== 'classic') {
    const vars = resolveGuestThemeVars(design);
    const isLightBg = hexLuminance(vars.bg) > 0.45;
    override.backgroundColor = vars.bg;
    override.surfaceColor = vars.surface;
    override.accentColor = vars.accent;
    override.textColor = vars.text;
    override.mutedTextColor = isLightBg ? '#6E6963' : '#B5B5BD';
    override.borderColor = isLightBg ? 'rgba(23, 22, 21, 0.14)' : 'rgba(255, 255, 255, 0.16)';
  }

  if (design.image_spacing === 'compact') override.imageSpacing = 'tight';
  else if (design.image_spacing === 'spacious') override.imageSpacing = 'generous';
  else if (design.image_spacing === 'comfortable') override.imageSpacing = 'balanced';

  if (design.image_radius === 'sharp') override.imageCorners = 'sharp';
  else if (design.image_radius === 'rounded') override.imageCorners = 'soft';
  else if (design.image_radius === 'soft') override.imageCorners = 'rounded';

  if (design.font === 'sans') override.typography = 'modern-sans';
  else if (design.font === 'classic') override.typography = 'editorial-serif';
  else if (design.font === 'serif') {
    override.typography = entry.defaultTheme.typography;
  }

  return override;
}

export function adaptFluxGetAlbumForTemplate(
  albumInput: FluxGetAlbumAdapterInput,
  design: GuestExperienceDesign,
  items: StudioMediaItem[] | PreviewPhotoInput[],
): {
  album: AlbumInfo;
  photos: GalleryPhoto[];
  branding: PhotographerBranding;
  theme: Partial<GalleryThemeConfig>;
} {
  const photos: GalleryPhoto[] = items.map((item, idx) =>
    'mime_type' in item
      ? mediaItemToGalleryPhoto(item, idx)
      : {
          id: item.id,
          url: item.url,
          thumbnailUrl: item.url,
          alt: item.alt,
          title: cleanPhotoTitle(item.alt) || `Moment ${idx + 1}`,
          category: 'Photos',
          width: 1200,
          height: 900,
          chapter: 'Highlights',
          featured: idx === 0,
        },
  );

  // If coverImageUrl is explicitly provided (uploaded cover asset) and isn't already in the visible page,
  // expose it via a virtual cover entry only for cover matching or pick the matching photo id.
  let coverPhotoId = design.cover_image_reference || photos[0]?.id || '';
  const coverAlreadyMatched = photos.some((p) => p.id === coverPhotoId);
  if (!coverAlreadyMatched && albumInput.coverImageUrl) {
    const matchedByUrl = photos.find(
      (p) => p.url === albumInput.coverImageUrl || p.thumbnailUrl === albumInput.coverImageUrl,
    );
    if (matchedByUrl) {
      coverPhotoId = matchedByUrl.id;
    } else if (photos.length > 0) {
      coverPhotoId = photos[0].id;
    }
  }

  const hasPhotos = photos.some((p) => p.category === 'Photos');
  const hasVideos = photos.some((p) => p.category === 'Videos');
  const categories =
    hasPhotos && hasVideos ? ['All', 'Photos', 'Videos'] : ['All'];

  const album: AlbumInfo = {
    id: albumInput.albumId,
    title: albumInput.title,
    subtitle: design.welcome_subtitle.trim() || design.welcome_heading.trim() || undefined,
    eventDate: albumInput.eventDate?.trim() || '',
    location: albumInput.location?.trim() || '',
    description: design.welcome_description.trim() || albumInput.description?.trim() || undefined,
    coverPhotoId,
    categories,
    totalCount: albumInput.totalCount ?? photos.length,
  };

  const studioName =
    design.studio_name.trim() || albumInput.title || 'FluxGet Gallery';
  const branding: PhotographerBranding = {
    studioName,
    logoUrl: albumInput.logoImageUrl ?? undefined,
    showPoweredBy: true,
  };

  return {
    album,
    photos,
    branding,
    theme: buildTemplateThemeOverride(design),
  };
}
