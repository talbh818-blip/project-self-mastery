-- ============================================================================
-- Journal events (migration 0060)
-- ============================================================================
-- "+ אירוע" on the "יומן" screen: a milestone that marks a period of life —
-- "תחילת קורס X", a trip, a move. Each one has a title, a date, a colour (the
-- same palette as the habits), an optional short note and a handful of photos.
-- It shows as a coloured dot on the journal's timeline and as a banner with
-- its photos in the journal itself.
--
-- Photos live in the private `vision-images` bucket (migration 0022) under the
-- owner's folder; `images` keeps their storage paths in order:
--   [{ "path": "<uid>/<uuid>.jpg", "w": 1280, "h": 960 }, …]
--
-- Owner-only RLS, like everything else the user writes (CLAUDE.md §3).
--
-- Idempotent — safe to re-run. Non-destructive (a new table).
-- ============================================================================

create table if not exists public.journal_events (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 200),
  event_date  date not null,
  color       text not null default '#4ED371' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  note        text not null default '',
  images      jsonb not null default '[]'::jsonb check (jsonb_typeof(images) = 'array'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists journal_events_user_date_idx
  on public.journal_events (user_id, event_date desc);

alter table public.journal_events enable row level security;

drop policy if exists "journal events owner select" on public.journal_events;
create policy "journal events owner select"
  on public.journal_events for select
  using (auth.uid() = user_id);

drop policy if exists "journal events owner insert" on public.journal_events;
create policy "journal events owner insert"
  on public.journal_events for insert
  with check (auth.uid() = user_id);

drop policy if exists "journal events owner update" on public.journal_events;
create policy "journal events owner update"
  on public.journal_events for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "journal events owner delete" on public.journal_events;
create policy "journal events owner delete"
  on public.journal_events for delete
  using (auth.uid() = user_id);

-- This project does NOT auto-grant new tables to the API roles (see 0056/0057).
grant select, insert, update, delete on public.journal_events to authenticated;
-- The project's default privileges also hand out these three; the app never
-- needs them.
revoke truncate, trigger, references on public.journal_events from authenticated;
revoke all on public.journal_events from anon;
