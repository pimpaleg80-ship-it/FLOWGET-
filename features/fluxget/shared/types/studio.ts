export type AccessMode = 'public' | 'pin' | 'otp' | 'private';

export type EventStatus = 'draft' | 'active' | 'published' | 'archived' | 'expired';

export type MediaCategory = 'image' | 'video' | 'other';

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

export interface UploadProgressItem {
  id: string;
  albumId: string;
  filename: string;
  mimeType: string;
  totalBytes: number;
  uploadedBytes: number;
  progress: number;
  status: 'queued' | 'uploading' | 'done' | 'duplicate' | 'cancelled' | 'error';
  error?: string;
  file?: File;
}
