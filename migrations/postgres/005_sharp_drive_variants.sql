-- FLUXGET Migration 005: Sharp Drive Derivative Folder & Variant Metadata
-- Follows supabase & supabase-postgres-best-practices: idempotent DDL, metadata-only, indexed job claiming.

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS thumbnail_folder_id TEXT,
  ADD COLUMN IF NOT EXISTS preview_folder_id TEXT,
  ADD COLUMN IF NOT EXISTS large_preview_folder_id TEXT;

ALTER TABLE public.photo_assets
  ADD COLUMN IF NOT EXISTS thumbnail_file_id TEXT,
  ADD COLUMN IF NOT EXISTS preview_file_id TEXT,
  ADD COLUMN IF NOT EXISTS large_preview_file_id TEXT,
  ADD COLUMN IF NOT EXISTS thumbnail_size BIGINT,
  ADD COLUMN IF NOT EXISTS preview_size BIGINT,
  ADD COLUMN IF NOT EXISTS large_preview_size BIGINT,
  ADD COLUMN IF NOT EXISTS processing_error TEXT;

CREATE INDEX IF NOT EXISTS idx_processing_jobs_claim
  ON public.processing_jobs(status, run_after, created_at)
  WHERE status IN ('queued', 'running');
