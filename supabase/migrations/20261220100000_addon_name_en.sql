-- English display names for add-on groups/options (customer QR menu).
-- Applied directly to the POS Supabase via the Lovable connector; recorded here (idempotent).
ALTER TABLE public.addon_groups  ADD COLUMN IF NOT EXISTS name_en text;
ALTER TABLE public.addon_options ADD COLUMN IF NOT EXISTS name_en text;
