-- ============================================================================
-- Google Docs journal mirror — server grants + chosen doc's name (migration 0056)
-- ============================================================================
-- 1. Migration 0055 created `google_docs_links` but this project's default
--    privileges did NOT give the service role read/write on new tables, so the
--    server (api/gdocs.ts) failed with 42501 "permission denied" and the app
--    showed "בקרוב". Grant it explicitly. Browser roles stay revoked (0055).
-- 2. `doc_name` — the title of the linked doc, shown in the app so the user
--    sees WHICH doc is the backup (they can now pick an existing doc).
--
-- Idempotent — safe to re-run. Non-destructive.
-- ============================================================================

grant select, insert, update, delete on public.google_docs_links to service_role;

alter table public.google_docs_links add column if not exists doc_name text;
