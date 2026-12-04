-- FLUXGET Migration 004: Add per-album QR upload permission flag
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS upload_enabled BOOLEAN NOT NULL DEFAULT FALSE;
