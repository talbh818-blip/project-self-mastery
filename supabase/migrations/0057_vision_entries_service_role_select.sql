-- ============================================================================
-- Let the server READ journal entries for the Google Docs mirror (migration 0057)
-- ============================================================================
-- api/gdocs.ts (service role) renders the user's whole journal from
-- `vision_entries`. In this project the service role had NO privileges on that
-- table, so the first sync failed ("יצירת המסמך נכשלה"). Grant SELECT only —
-- the server never writes journal entries. Browser roles are unchanged (RLS
-- owner-only, as before).
--
-- Idempotent — safe to re-run. Non-destructive.
-- ============================================================================

grant select on public.vision_entries to service_role;
