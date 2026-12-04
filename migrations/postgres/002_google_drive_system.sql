-- Flowget / FLUXGET Phase 1-5 Google Drive Schema Extension (PostgreSQL / Supabase)
-- Strictly metadata-only: no media binaries live in PostgreSQL.

-- 1. Google Drive connection metadata (account ID, FLUXGET/Albums folder ID, connected_at)
ALTER TABLE public.google_drive_connections
  ADD COLUMN IF NOT EXISTS google_account_id TEXT,
  ADD COLUMN IF NOT EXISTS albums_folder_id TEXT,
  ADD COLUMN IF NOT EXISTS connected_at TIMESTAMPTZ;

-- 2. Albums (events): subfolder IDs, cover media, download toggle, and 'active' status support
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS cover_file_id UUID,
  ADD COLUMN IF NOT EXISTS photos_folder_id TEXT,
  ADD COLUMN IF NOT EXISTS videos_folder_id TEXT,
  ADD COLUMN IF NOT EXISTS other_media_folder_id TEXT,
  ADD COLUMN IF NOT EXISTS downloads_enabled BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_status_check;
ALTER TABLE public.events
  ADD CONSTRAINT events_status_check
  CHECK (status IN ('draft', 'active', 'published', 'archived', 'expired', 'deleting'));

-- 3. Media files (photo_assets): support photos + videos + Drive thumbnail metadata cache
ALTER TABLE public.photo_assets
  ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'image',
  ADD COLUMN IF NOT EXISTS drive_folder_id TEXT,
  ADD COLUMN IF NOT EXISTS video_duration_ms BIGINT,
  ADD COLUMN IF NOT EXISTS drive_thumbnail_link TEXT,
  ADD COLUMN IF NOT EXISTS drive_thumbnail_cached_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS drive_modified_at TIMESTAMPTZ;

ALTER TABLE public.photo_assets DROP CONSTRAINT IF EXISTS photo_assets_media_type_check;
ALTER TABLE public.photo_assets
  ADD CONSTRAINT photo_assets_media_type_check
  CHECK (media_type IN ('image', 'video', 'other'));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'events_cover_file_id_fkey'
      AND conrelid = 'public.events'::regclass
  ) THEN
    ALTER TABLE public.events
      ADD CONSTRAINT events_cover_file_id_fkey
      FOREIGN KEY (cover_file_id) REFERENCES public.photo_assets(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_events_cover_file ON public.events(cover_file_id);
CREATE INDEX IF NOT EXISTS idx_photos_media_type ON public.photo_assets(event_id, media_type, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_photos_drive_obj ON public.photo_assets(storage_object_id) WHERE deleted_at IS NULL;

-- 4. Upload sessions: track media_type and target Drive folder ID
ALTER TABLE public.upload_sessions
  ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'image',
  ADD COLUMN IF NOT EXISTS drive_folder_id TEXT;

ALTER TABLE public.upload_sessions
  ALTER COLUMN sha256_hash DROP NOT NULL;

-- 5. Share tokens: owner-only encrypted retrieval + hash lookup (never stores plaintext token)
ALTER TABLE public.event_access_tokens
  ADD COLUMN IF NOT EXISTS encrypted_token TEXT;

-- 6. Serverless-safe single-use OAuth CSRF states (replaces in-memory Set)
CREATE TABLE IF NOT EXISTS public.oauth_states (
  nonce TEXT PRIMARY KEY,
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  return_to TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_photographer ON public.oauth_states(photographer_id);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expiry ON public.oauth_states(expires_at);

ALTER TABLE public.oauth_states ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.oauth_states FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.oauth_states TO service_role;

-- Refresh column-level grants so secret/encrypted columns stay locked away from client roles
REVOKE SELECT ON public.google_drive_connections FROM authenticated;
GRANT SELECT (
  id, photographer_id, google_account_id, google_account_email,
  scopes, root_folder_id, albums_folder_id, status,
  last_health_check_at, last_error, connected_at, created_at, updated_at
) ON public.google_drive_connections TO authenticated;

REVOKE SELECT, INSERT, UPDATE, DELETE ON public.event_access_tokens FROM authenticated;
GRANT SELECT (
  id, event_id, token_hash, token_prefix, pin_hash,
  require_otp, token_version, expires_at, revoked_at, created_by, created_at
), INSERT, UPDATE, DELETE ON public.event_access_tokens TO authenticated;
