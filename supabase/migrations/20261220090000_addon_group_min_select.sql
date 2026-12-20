-- Minimum number of choices a customer must pick from an add-on group (0 = optional).
ALTER TABLE public.addon_groups
  ADD COLUMN IF NOT EXISTS min_select integer NOT NULL DEFAULT 0 CHECK (min_select >= 0);

-- Turn it on for the egg rice meat groups only.
UPDATE public.addon_groups SET min_select = 1 WHERE kitchen_name = 'เนื้อ' AND min_select = 0;
