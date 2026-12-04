-- FLUXGET Migration 006: 5-Day Event Expiry & Durable Google Drive Cleanup Jobs
-- Follows supabase & supabase-postgres-best-practices:
--   * Idempotent DDL, strict RLS, owner-scoped policies, non-cascading durable cleanup jobs.

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS event_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS event_expiry_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS drive_retention_action TEXT NOT NULL DEFAULT 'keep',
  ADD COLUMN IF NOT EXISTS cleanup_status TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS cleanup_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cleanup_completed_at TIMESTAMPTZ;

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_drive_retention_action_check;
ALTER TABLE public.events
  ADD CONSTRAINT events_drive_retention_action_check
  CHECK (drive_retention_action IN ('keep', 'trash'));

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_cleanup_status_check;
ALTER TABLE public.events
  ADD CONSTRAINT events_cleanup_status_check
  CHECK (cleanup_status IN ('none', 'cleanup_pending', 'drive_cleanup_pending', 'reconnect_required', 'retry_scheduled', 'completed'));

CREATE INDEX IF NOT EXISTS idx_events_expiry_cleanup
  ON public.events(event_expiry_at)
  WHERE event_expiry_at IS NOT NULL AND cleanup_status = 'none' AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.event_cleanup_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  photographer_id UUID NOT NULL REFERENCES public.photographers(id) ON DELETE CASCADE,
  event_id UUID NOT NULL,
  event_name TEXT NOT NULL,
  drive_retention_action TEXT NOT NULL CHECK (drive_retention_action IN ('keep', 'trash')),
  drive_folder_id TEXT,
  target_drive_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  trashed_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'cleanup_pending'
    CHECK (status IN ('cleanup_pending', 'drive_cleanup_pending', 'retry_scheduled', 'reconnect_required', 'completed', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 6,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  locked_by TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_event_cleanup_jobs_claim
  ON public.event_cleanup_jobs(status, next_retry_at, created_at)
  WHERE status IN ('cleanup_pending', 'drive_cleanup_pending', 'retry_scheduled');

CREATE INDEX IF NOT EXISTS idx_event_cleanup_jobs_photographer
  ON public.event_cleanup_jobs(photographer_id, created_at DESC);

ALTER TABLE public.event_cleanup_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_cleanup_jobs_admin_all ON public.event_cleanup_jobs;
CREATE POLICY event_cleanup_jobs_admin_all ON public.event_cleanup_jobs
  FOR ALL TO authenticated
  USING ((SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_admin()));

DROP POLICY IF EXISTS event_cleanup_jobs_owner_select ON public.event_cleanup_jobs;
CREATE POLICY event_cleanup_jobs_owner_select ON public.event_cleanup_jobs
  FOR SELECT TO authenticated
  USING (
    photographer_id IN (
      SELECT id FROM public.photographers WHERE profile_id = (SELECT auth.uid())
    )
  );
