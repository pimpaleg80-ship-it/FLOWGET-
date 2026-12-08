-- FLUXGET Migration 010: Purge previously soft-deleted photo_assets & dependent orphan records
-- Preserves all Google Drive files; reclaims leaked PostgreSQL rows from prior soft deletes.

DELETE FROM public.download_logs
WHERE photo_asset_id IN (
  SELECT id FROM public.photo_assets WHERE status = 'deleted' OR deleted_at IS NOT NULL
);

DELETE FROM public.upload_sessions
WHERE photo_asset_id IN (
  SELECT id FROM public.photo_assets WHERE status = 'deleted' OR deleted_at IS NOT NULL
);

UPDATE public.c2c_transfer_jobs
SET photo_asset_id = NULL, updated_at = NOW()
WHERE photo_asset_id IN (
  SELECT id FROM public.photo_assets WHERE status = 'deleted' OR deleted_at IS NOT NULL
);

DELETE FROM public.photo_assets
WHERE status = 'deleted' OR deleted_at IS NOT NULL;

DELETE FROM public.upload_sessions
WHERE photo_asset_id IS NULL
  AND status != 'completed'
  AND expires_at < NOW();
