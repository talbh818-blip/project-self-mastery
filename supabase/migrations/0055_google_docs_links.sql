-- ============================================================================
-- Google Docs journal mirror (migration 0055)
-- ============================================================================
-- One row per user who linked their journal ("יומן") to a Google Doc. The
-- server (api/gdocs.ts, service role) keeps the doc a 1:1 copy of every vision
-- / journal entry the user has written.
--
-- SECURITY: `refresh_token` grants access to the files this app created in the
-- user's Drive (scope drive.file only). It must NEVER reach a browser — so RLS
-- is enabled with NO policies at all: anon/authenticated clients can neither
-- read nor write this table. Only the service role (which bypasses RLS) does.
-- The client learns its status (connected / doc link / last sync) from the API.
--
-- Idempotent — safe to re-run.
-- ============================================================================

create table if not exists public.google_docs_links (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  refresh_token  text not null,
  doc_id         text,
  doc_url        text,
  connected_at   timestamptz not null default now(),
  last_synced_at timestamptz,
  last_error     text
);

alter table public.google_docs_links enable row level security;

-- Belt and braces: no table privileges for browser roles either.
revoke all on public.google_docs_links from anon, authenticated;
