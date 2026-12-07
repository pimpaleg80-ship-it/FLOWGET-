-- FLUXGET Migration 008: Album Guest Experience Design Configuration
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS guest_design_json TEXT;
