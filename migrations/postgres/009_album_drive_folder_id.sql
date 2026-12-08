-- FLUXGET Migration 009: Explicit drive_folder_id column on albums (events)
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS drive_folder_id TEXT;

UPDATE public.events
SET drive_folder_id = storage_folder_id
WHERE drive_folder_id IS NULL AND storage_folder_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_events_drive_folder_id
  ON public.events(drive_folder_id)
  WHERE drive_folder_id IS NOT NULL;
