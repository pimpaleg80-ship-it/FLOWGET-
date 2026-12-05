-- FLUXGET Migration 007: Camera-to-Cloud (C2C) Module
-- Additive tables for local Camera Bridge devices, camera profiles, and live ingest tracking.
-- Strict tenant isolation via photographer_id + Supabase RLS.

CREATE TABLE IF NOT EXISTS public.c2c_bridges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  device_name TEXT NOT NULL DEFAULT 'Studio Bridge',
  pairing_code_hash TEXT,
  pairing_expires_at TIMESTAMPTZ,
  device_token_hash TEXT UNIQUE,
  device_token_prefix TEXT,
  lan_ip TEXT,
  ftp_port INTEGER NOT NULL DEFAULT 2121,
  passive_port_range TEXT NOT NULL DEFAULT '50000-50050',
  status TEXT NOT NULL DEFAULT 'pending_pair'
    CHECK (status IN ('pending_pair', 'online', 'offline', 'revoked')),
  last_seen_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_c2c_bridges_photographer
  ON public.c2c_bridges(photographer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_c2c_bridges_token_hash
  ON public.c2c_bridges(device_token_hash)
  WHERE device_token_hash IS NOT NULL AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.c2c_camera_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  bridge_id UUID REFERENCES public.c2c_bridges(id) ON DELETE SET NULL,
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  sub_event_label TEXT,
  destination_gallery TEXT NOT NULL DEFAULT 'Main Gallery',
  brand TEXT NOT NULL CHECK (brand IN ('Canon', 'Sony', 'Nikon', 'Fujifilm')),
  model_id TEXT NOT NULL,
  model_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  ftp_username TEXT NOT NULL UNIQUE,
  ftp_password_hash TEXT NOT NULL,
  ftp_port INTEGER NOT NULL DEFAULT 2121,
  passive_port_range TEXT NOT NULL DEFAULT '50000-50050',
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'connected', 'paused', 'error', 'disconnected')),
  last_test_status TEXT,
  last_test_message TEXT,
  last_connected_at TIMESTAMPTZ,
  last_transfer_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_c2c_cameras_photographer
  ON public.c2c_camera_profiles(photographer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_c2c_cameras_event
  ON public.c2c_camera_profiles(event_id);

CREATE TABLE IF NOT EXISTS public.c2c_transfer_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  bridge_id UUID REFERENCES public.c2c_bridges(id) ON DELETE SET NULL,
  camera_profile_id UUID NOT NULL REFERENCES public.c2c_camera_profiles(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  sub_event_label TEXT,
  photo_asset_id UUID REFERENCES public.photo_assets(id) ON DELETE SET NULL,
  client_transfer_id TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  byte_size BIGINT NOT NULL DEFAULT 0,
  sha256_hash TEXT,
  status TEXT NOT NULL DEFAULT 'receiving'
    CHECK (status IN ('receiving', 'received', 'processing', 'uploading', 'completed', 'failed', 'duplicate')),
  speed_kbps INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  UNIQUE(camera_profile_id, client_transfer_id)
);

CREATE INDEX IF NOT EXISTS idx_c2c_transfers_photographer
  ON public.c2c_transfer_jobs(photographer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_c2c_transfers_camera
  ON public.c2c_transfer_jobs(camera_profile_id, created_at DESC);

ALTER TABLE public.c2c_bridges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.c2c_camera_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.c2c_transfer_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS c2c_bridges_owner_all ON public.c2c_bridges;
CREATE POLICY c2c_bridges_owner_all ON public.c2c_bridges
  FOR ALL TO authenticated
  USING (
    photographer_id IN (SELECT id FROM public.photographers WHERE profile_id = (SELECT auth.uid()))
    OR (SELECT private.is_admin())
  )
  WITH CHECK (
    photographer_id IN (SELECT id FROM public.photographers WHERE profile_id = (SELECT auth.uid()))
    OR (SELECT private.is_admin())
  );

DROP POLICY IF EXISTS c2c_camera_profiles_owner_all ON public.c2c_camera_profiles;
CREATE POLICY c2c_camera_profiles_owner_all ON public.c2c_camera_profiles
  FOR ALL TO authenticated
  USING (
    photographer_id IN (SELECT id FROM public.photographers WHERE profile_id = (SELECT auth.uid()))
    OR (SELECT private.is_admin())
  )
  WITH CHECK (
    photographer_id IN (SELECT id FROM public.photographers WHERE profile_id = (SELECT auth.uid()))
    OR (SELECT private.is_admin())
  );

DROP POLICY IF EXISTS c2c_transfer_jobs_owner_all ON public.c2c_transfer_jobs;
CREATE POLICY c2c_transfer_jobs_owner_all ON public.c2c_transfer_jobs
  FOR ALL TO authenticated
  USING (
    photographer_id IN (SELECT id FROM public.photographers WHERE profile_id = (SELECT auth.uid()))
    OR (SELECT private.is_admin())
  )
  WITH CHECK (
    photographer_id IN (SELECT id FROM public.photographers WHERE profile_id = (SELECT auth.uid()))
    OR (SELECT private.is_admin())
  );
