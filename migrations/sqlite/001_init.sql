PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'photographer')),
  password_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON profiles(role);

CREATE TABLE IF NOT EXISTS photographers (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL UNIQUE REFERENCES profiles(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('invited', 'active', 'suspended', 'revoked')),
  storage_mode TEXT NOT NULL DEFAULT 'local' CHECK (storage_mode IN ('local', 'gdrive_personal')),
  invited_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  suspended_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_photographers_status ON photographers(status);

CREATE TABLE IF NOT EXISTS google_drive_connections (
  id TEXT PRIMARY KEY,
  photographer_id TEXT NOT NULL UNIQUE REFERENCES photographers(id) ON DELETE CASCADE,
  google_account_id TEXT,
  google_account_email TEXT,
  encrypted_refresh_token TEXT,
  key_version INTEGER NOT NULL DEFAULT 1,
  scopes TEXT NOT NULL DEFAULT 'https://www.googleapis.com/auth/drive.file',
  root_folder_id TEXT,
  albums_folder_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('connected', 'reconnect_required', 'disconnected')),
  connected_at TEXT,
  last_health_check_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gdrive_status ON google_drive_connections(status);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_date TEXT NOT NULL,
  location TEXT,
  description TEXT,
  cover_file_id TEXT,
  access_mode TEXT NOT NULL DEFAULT 'public' CHECK (access_mode IN ('public', 'pin', 'otp', 'private')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'published', 'archived', 'expired', 'deleting')),
  storage_folder_id TEXT,
  photos_folder_id TEXT,
  videos_folder_id TEXT,
  other_media_folder_id TEXT,
  downloads_enabled INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,
  retention_days INTEGER NOT NULL DEFAULT 365,
  published_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_photographer_status ON events(photographer_id, status);
CREATE INDEX IF NOT EXISTS idx_events_expires_at ON events(expires_at);

CREATE TABLE IF NOT EXISTS event_access_tokens (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  encrypted_token TEXT,
  pin_hash TEXT,
  require_otp INTEGER NOT NULL DEFAULT 0,
  token_version INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,
  revoked_at TEXT,
  created_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tokens_event_active ON event_access_tokens(event_id, revoked_at);

CREATE TABLE IF NOT EXISTS guest_otp_challenges (
  id TEXT PRIMARY KEY,
  access_token_id TEXT NOT NULL REFERENCES event_access_tokens(id) ON DELETE CASCADE,
  contact_hash TEXT NOT NULL,
  otp_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  verified_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_otp_token_expiry ON guest_otp_challenges(access_token_id, expires_at);

CREATE TABLE IF NOT EXISTS photo_assets (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  storage_provider TEXT NOT NULL CHECK (storage_provider IN ('local', 'gdrive', 'r2')),
  storage_object_id TEXT NOT NULL,
  drive_folder_id TEXT,
  preview_object_id TEXT,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT 'image' CHECK (media_type IN ('image', 'video', 'other')),
  byte_size INTEGER NOT NULL,
  sha256_hash TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  video_duration_ms INTEGER,
  drive_thumbnail_link TEXT,
  drive_thumbnail_cached_at TEXT,
  drive_modified_at TEXT,
  captured_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('uploading', 'processing', 'ready', 'failed', 'deleting', 'deleted')),
  deletion_error TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_photos_event_dedupe ON photo_assets(event_id, sha256_hash) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_photos_event_status ON photo_assets(event_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_photos_media_type ON photo_assets(event_id, media_type, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_photos_drive_obj ON photo_assets(storage_object_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS upload_sessions (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  photo_asset_id TEXT REFERENCES photo_assets(id) ON DELETE SET NULL,
  client_upload_id TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT 'image',
  drive_folder_id TEXT,
  expected_bytes INTEGER NOT NULL,
  uploaded_bytes INTEGER NOT NULL DEFAULT 0,
  sha256_hash TEXT,
  resumable_session_uri_enc TEXT,
  temp_storage_key TEXT,
  status TEXT NOT NULL CHECK (status IN ('initiated', 'uploading', 'completed', 'failed', 'expired')),
  error_code TEXT,
  error_message TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(event_id, client_upload_id)
);

CREATE TABLE IF NOT EXISTS oauth_states (
  nonce TEXT PRIMARY KEY,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  return_to TEXT,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expiry ON oauth_states(expires_at);

CREATE INDEX IF NOT EXISTS idx_uploads_status_expiry ON upload_sessions(status, expires_at);

CREATE TABLE IF NOT EXISTS processing_jobs (
  id TEXT PRIMARY KEY,
  event_id TEXT REFERENCES events(id) ON DELETE CASCADE,
  photo_asset_id TEXT REFERENCES photo_assets(id) ON DELETE CASCADE,
  photographer_id TEXT REFERENCES photographers(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL CHECK (job_type IN (
    'extract_metadata', 'generate_preview', 'face_index',
    'zip_export', 'delete_asset', 'delete_event_cleanup', 'purge_face_index'
  )),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  run_after TEXT NOT NULL,
  locked_at TEXT,
  locked_by TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  result_json TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_jobs_poll ON processing_jobs(status, run_after);
CREATE INDEX IF NOT EXISTS idx_jobs_event ON processing_jobs(event_id);

CREATE TABLE IF NOT EXISTS face_search_settings (
  event_id TEXT PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0,
  provider TEXT NOT NULL DEFAULT 'python_local',
  consent_text_version TEXT NOT NULL DEFAULT 'v1',
  purge_requested_at TEXT,
  purged_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS face_index_records (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  photo_asset_id TEXT NOT NULL REFERENCES photo_assets(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  provider_face_id TEXT,
  embedding_json TEXT NOT NULL,
  bbox_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleting', 'deleted')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_face_event_status ON face_index_records(event_id, status);
CREATE INDEX IF NOT EXISTS idx_face_photo ON face_index_records(photo_asset_id);

CREATE TABLE IF NOT EXISTS download_logs (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  photo_asset_id TEXT REFERENCES photo_assets(id) ON DELETE SET NULL,
  access_token_id TEXT NOT NULL REFERENCES event_access_tokens(id) ON DELETE CASCADE,
  download_type TEXT NOT NULL CHECK (download_type IN ('single', 'zip')),
  asset_count INTEGER NOT NULL DEFAULT 1,
  bytes_served INTEGER NOT NULL DEFAULT 0,
  ip_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_downloads_event_date ON download_logs(event_id, created_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_hash TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_actor_time ON audit_logs(actor_profile_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_resource ON audit_logs(resource_type, resource_id);
