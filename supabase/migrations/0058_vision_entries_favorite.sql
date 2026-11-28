-- ============================================================================
-- Favourite journal entries (migration 0058)
-- ============================================================================
-- The "יומן" reader lets the user star an entry (like Google Photos). The flag
-- lives on the entry row itself; the existing owner-only RLS on vision_entries
-- already covers reading and updating it.
--
-- Idempotent — safe to re-run. Non-destructive (adds a column with a default).
-- ============================================================================

alter table public.vision_entries
  add column if not exists is_favorite boolean not null default false;
