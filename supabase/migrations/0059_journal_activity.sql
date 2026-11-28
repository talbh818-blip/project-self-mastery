-- ============================================================================
-- Journal activity history (migration 0059)
-- ============================================================================
-- The "יומן" screen's "היסטוריה": a per-user log of what was done to journal
-- entries — added (via "הוסף כתיבה"), deleted, restored, starred / un-starred.
-- A DELETE stores the FULL entry row in `snapshot`, so the user can restore it
-- days later (not only in the few-second "בטל" window).
--
-- Owner-only RLS (every user sees and writes only their own rows). The app
-- inserts rows and sets `restored_at`; nobody else reads them.
--
-- Idempotent — safe to re-run. Non-destructive (a new table).
-- ============================================================================

create table if not exists public.journal_activity (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  action      text not null check (action in ('added', 'deleted', 'restored', 'favorite_on', 'favorite_off')),
  scope       text not null,
  period_key  text not null,
  title       text not null default '',
  snapshot    jsonb,
  restored_at timestamptz,
  created_at  timestamptz not null default now()
);

create index if not exists journal_activity_user_created_idx
  on public.journal_activity (user_id, created_at desc);

alter table public.journal_activity enable row level security;

drop policy if exists "journal activity owner select" on public.journal_activity;
create policy "journal activity owner select"
  on public.journal_activity for select
  using (auth.uid() = user_id);

drop policy if exists "journal activity owner insert" on public.journal_activity;
create policy "journal activity owner insert"
  on public.journal_activity for insert
  with check (auth.uid() = user_id);

drop policy if exists "journal activity owner update" on public.journal_activity;
create policy "journal activity owner update"
  on public.journal_activity for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "journal activity owner delete" on public.journal_activity;
create policy "journal activity owner delete"
  on public.journal_activity for delete
  using (auth.uid() = user_id);

-- This project does NOT auto-grant new tables to the API roles (see 0056/0057).
grant select, insert, update, delete on public.journal_activity to authenticated;
revoke all on public.journal_activity from anon;
