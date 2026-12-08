-- FLUXGET Migration 011: Admin Album Expiry & Manual Cleanup Management
-- Stores per-album plan snapshots so future plan changes never mutate historical expiry dates,
-- and extends event_cleanup_jobs for complete administrative auditability.

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS plan_id TEXT,
  ADD COLUMN IF NOT EXISTS plan_slug TEXT,
  ADD COLUMN IF NOT EXISTS plan_name TEXT;

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_cleanup_status_check;
ALTER TABLE public.events
  ADD CONSTRAINT events_cleanup_status_check
  CHECK (cleanup_status IN (
    'none',
    'cleanup_pending',
    'drive_cleanup_pending',
    'reconnect_required',
    'retry_scheduled',
    'cleanup_failed',
    'completed'
  ));

-- Backfill plan snapshot & expiry timestamp for existing albums without overwriting existing expiry dates.
WITH latest_sub AS (
  SELECT DISTINCT ON (s.photographer_id)
    s.photographer_id,
    pl.id AS plan_id,
    pl.slug AS plan_slug,
    pl.name AS plan_name,
    CASE
      WHEN pl.slug = 'mini-monthly' THEN 7
      WHEN pl.slug = 'standard-monthly' THEN 15
      WHEN pl.slug IN ('premium-monthly', 'pro-monthly') THEN 30
      WHEN pl.is_trial OR pl.slug = 'free-trial' THEN GREATEST(1, COALESCE(pl.trial_days, 14))
      ELSE 15
    END AS resolved_days
  FROM public.subscriptions s
  JOIN public.plans pl ON pl.id = s.plan_id
  ORDER BY s.photographer_id,
    CASE WHEN s.status IN ('ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE_PERIOD') THEN 0 ELSE 1 END,
    s.created_at DESC
)
UPDATE public.events e
SET
  plan_id = COALESCE(e.plan_id, ls.plan_id::text),
  plan_slug = COALESCE(e.plan_slug, ls.plan_slug),
  plan_name = COALESCE(e.plan_name, ls.plan_name),
  retention_days = CASE
    WHEN e.retention_days IS NULL OR e.retention_days = 365
      THEN COALESCE(ls.resolved_days, 15)
    ELSE e.retention_days
  END,
  event_expiry_at = COALESCE(
    e.event_expiry_at,
    e.expires_at,
    COALESCE(e.published_at, e.created_at) + (
      CASE
        WHEN e.retention_days IS NOT NULL AND e.retention_days != 365 THEN e.retention_days
        ELSE COALESCE(ls.resolved_days, 15)
      END || ' days'
    )::interval
  )
FROM latest_sub ls
WHERE ls.photographer_id = e.photographer_id
  AND e.deleted_at IS NULL
  AND (e.plan_slug IS NULL OR e.event_expiry_at IS NULL);

-- Handle albums whose owners had no subscription row yet
UPDATE public.events
SET
  plan_name = COALESCE(plan_name, 'Standard'),
  retention_days = CASE WHEN retention_days IS NULL OR retention_days = 365 THEN 15 ELSE retention_days END,
  event_expiry_at = COALESCE(
    event_expiry_at,
    expires_at,
    COALESCE(published_at, created_at) + (
      CASE WHEN retention_days IS NOT NULL AND retention_days != 365 THEN retention_days ELSE 15 END || ' days'
    )::interval
  )
WHERE deleted_at IS NULL AND event_expiry_at IS NULL;

ALTER TABLE public.event_cleanup_jobs
  ADD COLUMN IF NOT EXISTS photographer_name TEXT,
  ADD COLUMN IF NOT EXISTS photographer_email TEXT,
  ADD COLUMN IF NOT EXISTS plan_name TEXT,
  ADD COLUMN IF NOT EXISTS plan_slug TEXT,
  ADD COLUMN IF NOT EXISTS retention_days INTEGER,
  ADD COLUMN IF NOT EXISTS album_created_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS expiry_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS admin_profile_id TEXT,
  ADD COLUMN IF NOT EXISTS admin_email TEXT,
  ADD COLUMN IF NOT EXISTS records_removed_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS total_records_removed INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deleted_source TEXT NOT NULL DEFAULT 'admin_manual',
  ADD COLUMN IF NOT EXISTS override_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_events_expiry_admin
  ON public.events(deleted_at, event_expiry_at, status, cleanup_status);

CREATE INDEX IF NOT EXISTS idx_event_cleanup_jobs_history
  ON public.event_cleanup_jobs(created_at DESC, completed_at DESC);
