-- Flowget / PhotoAI PostgreSQL + Supabase Auth & RLS Schema
-- Follows supabase & supabase-postgres-best-practices:
--   * Idempotent DDL + DROP POLICY/TRIGGER IF EXISTS for direct re-runs
--   * Private schema for SECURITY DEFINER helpers (no public RPC exposure)
--   * TO authenticated + (SELECT auth.uid()) caching in RLS policies
--   * Explicit WITH CHECK on write policies + indexes on all FK columns
--   * Safe auth.users -> public.profiles sync trigger (never trusts user_metadata for role)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'photographer')),
  password_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);

CREATE TABLE IF NOT EXISTS public.photographers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('invited', 'active', 'suspended', 'revoked')),
  storage_mode TEXT NOT NULL DEFAULT 'gdrive_personal' CHECK (storage_mode IN ('local', 'gdrive_personal')),
  invited_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  suspended_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_photographers_status ON public.photographers(status);
CREATE INDEX IF NOT EXISTS idx_photographers_invited_by ON public.photographers(invited_by);

CREATE TABLE IF NOT EXISTS public.google_drive_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  photographer_id UUID NOT NULL UNIQUE REFERENCES public.photographers(id) ON DELETE CASCADE,
  google_account_email TEXT,
  encrypted_refresh_token TEXT,
  key_version INTEGER NOT NULL DEFAULT 1,
  scopes TEXT NOT NULL DEFAULT 'https://www.googleapis.com/auth/drive.file',
  root_folder_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('connected', 'reconnect_required', 'disconnected')),
  last_health_check_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_gdrive_status ON public.google_drive_connections(status);

CREATE TABLE IF NOT EXISTS public.events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_date DATE NOT NULL,
  location TEXT,
  description TEXT,
  access_mode TEXT NOT NULL DEFAULT 'public' CHECK (access_mode IN ('public', 'pin', 'otp', 'private')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived', 'expired', 'deleting')),
  storage_folder_id TEXT,
  expires_at TIMESTAMPTZ,
  retention_days INTEGER NOT NULL DEFAULT 365,
  published_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_events_photographer_status ON public.events(photographer_id, status);
CREATE INDEX IF NOT EXISTS idx_events_expires_at ON public.events(expires_at);

CREATE TABLE IF NOT EXISTS public.event_access_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  pin_hash TEXT,
  require_otp BOOLEAN NOT NULL DEFAULT FALSE,
  token_version INTEGER NOT NULL DEFAULT 1,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tokens_event_active ON public.event_access_tokens(event_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_tokens_created_by ON public.event_access_tokens(created_by);

CREATE TABLE IF NOT EXISTS public.guest_otp_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  access_token_id UUID NOT NULL REFERENCES public.event_access_tokens(id) ON DELETE CASCADE,
  contact_hash TEXT NOT NULL,
  otp_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_otp_token_expiry ON public.guest_otp_challenges(access_token_id, expires_at);

CREATE TABLE IF NOT EXISTS public.photo_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  storage_provider TEXT NOT NULL CHECK (storage_provider IN ('local', 'gdrive', 'r2')),
  storage_object_id TEXT NOT NULL,
  preview_object_id TEXT,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size BIGINT NOT NULL,
  sha256_hash TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  captured_at TIMESTAMPTZ,
  status TEXT NOT NULL CHECK (status IN ('uploading', 'processing', 'ready', 'failed', 'deleting', 'deleted')),
  deletion_error TEXT,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_photos_event_dedupe ON public.photo_assets(event_id, sha256_hash) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_photos_event_status ON public.photo_assets(event_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_photos_photographer ON public.photo_assets(photographer_id);

CREATE TABLE IF NOT EXISTS public.upload_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  photo_asset_id UUID REFERENCES public.photo_assets(id) ON DELETE SET NULL,
  client_upload_id TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  expected_bytes BIGINT NOT NULL,
  uploaded_bytes BIGINT NOT NULL DEFAULT 0,
  sha256_hash TEXT NOT NULL,
  resumable_session_uri_enc TEXT,
  temp_storage_key TEXT,
  status TEXT NOT NULL CHECK (status IN ('initiated', 'uploading', 'completed', 'failed', 'expired')),
  error_code TEXT,
  error_message TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(event_id, client_upload_id)
);
CREATE INDEX IF NOT EXISTS idx_uploads_status_expiry ON public.upload_sessions(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_uploads_photographer ON public.upload_sessions(photographer_id);
CREATE INDEX IF NOT EXISTS idx_uploads_photo_asset ON public.upload_sessions(photo_asset_id);

CREATE TABLE IF NOT EXISTS public.processing_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID REFERENCES public.events(id) ON DELETE CASCADE,
  photo_asset_id UUID REFERENCES public.photo_assets(id) ON DELETE CASCADE,
  photographer_id UUID REFERENCES public.photographers(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL CHECK (job_type IN (
    'extract_metadata', 'generate_preview', 'face_index',
    'zip_export', 'delete_asset', 'delete_event_cleanup', 'purge_face_index'
  )),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  run_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  locked_by TEXT,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  result_json JSONB,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_jobs_poll ON public.processing_jobs(status, run_after);
CREATE INDEX IF NOT EXISTS idx_jobs_event ON public.processing_jobs(event_id);
CREATE INDEX IF NOT EXISTS idx_jobs_photo_asset ON public.processing_jobs(photo_asset_id);
CREATE INDEX IF NOT EXISTS idx_jobs_photographer ON public.processing_jobs(photographer_id);

CREATE TABLE IF NOT EXISTS public.face_search_settings (
  event_id UUID PRIMARY KEY REFERENCES public.events(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  provider TEXT NOT NULL DEFAULT 'python_local',
  consent_text_version TEXT NOT NULL DEFAULT 'v1',
  purge_requested_at TIMESTAMPTZ,
  purged_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.face_index_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  photo_asset_id UUID NOT NULL REFERENCES public.photo_assets(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  provider_face_id TEXT,
  embedding_json JSONB NOT NULL,
  bbox_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleting', 'deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_face_event_status ON public.face_index_records(event_id, status);
CREATE INDEX IF NOT EXISTS idx_face_photo ON public.face_index_records(photo_asset_id);

CREATE TABLE IF NOT EXISTS public.download_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  photo_asset_id UUID REFERENCES public.photo_assets(id) ON DELETE SET NULL,
  access_token_id UUID NOT NULL REFERENCES public.event_access_tokens(id) ON DELETE CASCADE,
  download_type TEXT NOT NULL CHECK (download_type IN ('single', 'zip')),
  asset_count INTEGER NOT NULL DEFAULT 1,
  bytes_served BIGINT NOT NULL DEFAULT 0,
  ip_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_downloads_event_date ON public.download_logs(event_id, created_at);
CREATE INDEX IF NOT EXISTS idx_downloads_photo_asset ON public.download_logs(photo_asset_id);
CREATE INDEX IF NOT EXISTS idx_downloads_access_token ON public.download_logs(access_token_id);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_actor_time ON public.audit_logs(actor_profile_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_resource ON public.audit_logs(resource_type, resource_id);

-- -----------------------------------------------------------------------------
-- Supabase Auth -> public.profiles Sync Trigger
-- Never trusts user_metadata for role; always defaults new auth users to photographer.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  derived_name TEXT;
BEGIN
  derived_name := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
    NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
    'User'
  );
  INSERT INTO public.profiles (id, email, full_name, role, created_at, updated_at)
  VALUES (NEW.id, LOWER(COALESCE(NEW.email, '')), derived_name, 'photographer', NOW(), NOW())
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION private.handle_new_auth_user();

CREATE OR REPLACE FUNCTION private.handle_auth_user_email_updated()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    UPDATE public.profiles
    SET email = LOWER(NEW.email), updated_at = NOW()
    WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_email_updated ON auth.users;
CREATE TRIGGER on_auth_user_email_updated
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION private.handle_auth_user_email_updated();

-- -----------------------------------------------------------------------------
-- Private RLS Helper Functions (not exposed in public schema)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.is_admin() RETURNS BOOLEAN
LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = (SELECT auth.uid()) AND role = 'admin'
  );
$$;

CREATE OR REPLACE FUNCTION private.active_photographer_id() RETURNS UUID
LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id FROM public.photographers p
  WHERE p.profile_id = (SELECT auth.uid()) AND p.status = 'active'
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION private.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.handle_auth_user_email_updated() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.active_photographer_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION private.active_photographer_id() TO authenticated;

-- Clean up old public helpers if present from earlier migration draft
DROP FUNCTION IF EXISTS public.is_admin();
DROP FUNCTION IF EXISTS public.active_photographer_id();

-- -----------------------------------------------------------------------------
-- ROW LEVEL SECURITY (Strict Default-Deny; Guests use Backend API only)
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.photographers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.google_drive_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_access_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guest_otp_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.photo_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.upload_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.processing_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.face_search_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.face_index_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.download_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- profiles
DROP POLICY IF EXISTS profiles_admin_all ON public.profiles;
CREATE POLICY profiles_admin_all ON public.profiles
  FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

DROP POLICY IF EXISTS profiles_self_select ON public.profiles;
CREATE POLICY profiles_self_select ON public.profiles
  FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()));

-- photographers
DROP POLICY IF EXISTS photographers_admin_all ON public.photographers;
CREATE POLICY photographers_admin_all ON public.photographers
  FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

DROP POLICY IF EXISTS photographers_self_select ON public.photographers;
CREATE POLICY photographers_self_select ON public.photographers
  FOR SELECT TO authenticated
  USING (profile_id = (SELECT auth.uid()));

-- google_drive_connections (no direct client access to encrypted_refresh_token)
DROP POLICY IF EXISTS gdrive_admin_select ON public.google_drive_connections;
CREATE POLICY gdrive_admin_select ON public.google_drive_connections
  FOR SELECT TO authenticated
  USING ((SELECT private.is_admin()));

-- events
DROP POLICY IF EXISTS events_admin_all ON public.events;
CREATE POLICY events_admin_all ON public.events
  FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

DROP POLICY IF EXISTS events_photographer_all ON public.events;
CREATE POLICY events_photographer_all ON public.events
  FOR ALL TO authenticated
  USING (photographer_id = (SELECT private.active_photographer_id()))
  WITH CHECK (photographer_id = (SELECT private.active_photographer_id()));

-- event_access_tokens
DROP POLICY IF EXISTS tokens_admin_select ON public.event_access_tokens;
CREATE POLICY tokens_admin_select ON public.event_access_tokens
  FOR SELECT TO authenticated
  USING ((SELECT private.is_admin()));

DROP POLICY IF EXISTS tokens_photographer_all ON public.event_access_tokens;
CREATE POLICY tokens_photographer_all ON public.event_access_tokens
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = event_id AND e.photographer_id = (SELECT private.active_photographer_id())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = event_id AND e.photographer_id = (SELECT private.active_photographer_id())
    )
  );

-- photo_assets
DROP POLICY IF EXISTS photos_admin_select ON public.photo_assets;
CREATE POLICY photos_admin_select ON public.photo_assets
  FOR SELECT TO authenticated
  USING ((SELECT private.is_admin()));

DROP POLICY IF EXISTS photos_photographer_all ON public.photo_assets;
CREATE POLICY photos_photographer_all ON public.photo_assets
  FOR ALL TO authenticated
  USING (photographer_id = (SELECT private.active_photographer_id()))
  WITH CHECK (photographer_id = (SELECT private.active_photographer_id()));

-- upload_sessions
DROP POLICY IF EXISTS uploads_photographer_all ON public.upload_sessions;
CREATE POLICY uploads_photographer_all ON public.upload_sessions
  FOR ALL TO authenticated
  USING (photographer_id = (SELECT private.active_photographer_id()))
  WITH CHECK (photographer_id = (SELECT private.active_photographer_id()));

-- processing_jobs
DROP POLICY IF EXISTS jobs_admin_select ON public.processing_jobs;
CREATE POLICY jobs_admin_select ON public.processing_jobs
  FOR SELECT TO authenticated
  USING ((SELECT private.is_admin()));

-- face_search_settings
DROP POLICY IF EXISTS face_settings_photographer_all ON public.face_search_settings;
CREATE POLICY face_settings_photographer_all ON public.face_search_settings
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = event_id AND e.photographer_id = (SELECT private.active_photographer_id())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = event_id AND e.photographer_id = (SELECT private.active_photographer_id())
    )
  );

-- download_logs & audit_logs
DROP POLICY IF EXISTS downloads_admin_select ON public.download_logs;
CREATE POLICY downloads_admin_select ON public.download_logs
  FOR SELECT TO authenticated
  USING ((SELECT private.is_admin()));

DROP POLICY IF EXISTS downloads_photographer_select ON public.download_logs;
CREATE POLICY downloads_photographer_select ON public.download_logs
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = event_id AND e.photographer_id = (SELECT private.active_photographer_id())
    )
  );

DROP POLICY IF EXISTS audit_admin_select ON public.audit_logs;
CREATE POLICY audit_admin_select ON public.audit_logs
  FOR SELECT TO authenticated
  USING ((SELECT private.is_admin()));

-- -----------------------------------------------------------------------------
-- Least-Privilege Table Grants (separate from RLS; keeps anon & secrets locked out)
-- -----------------------------------------------------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

GRANT SELECT ON public.profiles, public.photographers, public.processing_jobs, public.download_logs, public.audit_logs TO authenticated;
GRANT SELECT (id, photographer_id, google_account_email, scopes, root_folder_id, status, last_health_check_at, last_error, created_at, updated_at)
  ON public.google_drive_connections TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.events,
  public.event_access_tokens,
  public.photo_assets,
  public.upload_sessions,
  public.face_search_settings
  TO authenticated;
