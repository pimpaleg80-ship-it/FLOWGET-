export type AccessMode = 'public' | 'pin' | 'otp' | 'private';

export type EventStatus = 'draft' | 'active' | 'published' | 'archived' | 'expired';

export type MediaCategory = 'image' | 'video' | 'other';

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
export type BrandingPositionId = 'tl' | 'tc' | 'bc';
export type ImageSpacingId = 'compact' | 'comfortable' | 'spacious';
export type ImageRadiusId = 'sharp' | 'rounded' | 'soft';
export type HeaderAlignId = 'center' | 'left';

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

export interface StudioSession {
  mode: 'api';
  email: string;
  displayName: string;
  token?: string;
  refreshToken?: string;
}

export interface StudioEvent {
  id: string;
  name: string;
  title?: string;
  event_type: string;
  event_date: string;
  location: string;
  description: string;
  cover_file_id?: string | null;
  cover_thumbnail_url?: string | null;
  drive_folder_id?: string | null;
  access_mode: AccessMode;
  downloads_enabled: boolean;
  upload_enabled?: boolean;
  expires_at?: string | null;
  event_ends_at?: string | null;
  event_expiry_at?: string | null;
  drive_retention_action?: 'keep' | 'trash';
  cleanup_status?: string;
  status: EventStatus;
  image_count: number;
  video_count: number;
  photo_count: number;
  total_bytes: number;
  face_search_enabled: boolean;
  share_status?: 'active' | 'expired' | 'revoked' | 'none';
  qr_url: string | null;
  qr_prefix: string | null;
  qr_expires_at?: string | null;
  guest_design?: GuestExperienceDesign;
}

export interface StudioMediaItem {
  id: string;
  file_id?: string;
  original_filename: string;
  mime_type: string;
  media_type: MediaCategory;
  byte_size: number;
  width: number | null;
  height: number | null;
  video_duration_ms: number | null;
  status: string;
  created_at?: string;
  modified_at?: string;
  preview_url: string;
  large_preview_url?: string;
  thumbnail_url: string;
  content_url: string;
  download_url: string;
}

export type StudioPhoto = StudioMediaItem;

export interface StudioDriveStatus {
  configured: boolean;
  mode: 'local' | 'gdrive';
  status: 'connected' | 'reconnect_required' | 'disconnected' | 'not_configured';
  email?: string | null;
  google_account_id?: string | null;
  root_folder_id?: string | null;
  albums_folder_id?: string | null;
  connected_at?: string | null;
  last_health_check_at?: string | null;
  error?: string | null;
  picker?: {
    enabled: boolean;
    api_key: string | null;
    app_id: string | null;
  };
}

export interface CreateEventInput {
  name: string;
  event_type: string;
  event_date: string;
  location?: string;
  description?: string;
  access_mode: AccessMode;
  downloads_enabled?: boolean;
  upload_enabled?: boolean;
  expires_at?: string;
  event_ends_at?: string | null;
  drive_retention_action?: 'keep' | 'trash';
  existing_drive_folder_id?: string;
  guest_design?: GuestExperienceDesign;
}

export interface UpdateEventInput {
  name?: string;
  event_type?: string;
  event_date?: string;
  location?: string | null;
  description?: string | null;
  cover_file_id?: string | null;
  access_mode?: AccessMode;
  downloads_enabled?: boolean;
  upload_enabled?: boolean;
  expires_at?: string | null;
  event_ends_at?: string | null;
  drive_retention_action?: 'keep' | 'trash';
  status?: EventStatus;
}

export interface MediaQueryOptions {
  page?: number;
  limit?: number;
  q?: string;
  type?: 'all' | 'image' | 'video';
  sort?: 'newest' | 'oldest' | 'filename';
}

export interface PaginatedMediaResponse {
  items: StudioMediaItem[];
  total: number;
  page: number;
  limit: number;
  has_more: boolean;
}

export const MAX_UPLOAD_FILES_PER_BATCH = 200;

export function getUploadBatchLimitError(count: number): string | null {
  if (count <= MAX_UPLOAD_FILES_PER_BATCH) return null;
  return `Maximum ${MAX_UPLOAD_FILES_PER_BATCH} photos allowed per upload (${count} selected). Please upload up to ${MAX_UPLOAD_FILES_PER_BATCH} at a time.`;
}

export interface UploadProgressItem {
  id: string;
  albumId: string;
  filename: string;
  mimeType: string;
  totalBytes: number;
  uploadedBytes: number;
  progress: number;
  status: 'queued' | 'uploading' | 'processing' | 'paused' | 'done' | 'duplicate' | 'cancelled' | 'error';
  photoAssetId?: string;
  sessionId?: string;
  error?: string;
  file?: File;
}
