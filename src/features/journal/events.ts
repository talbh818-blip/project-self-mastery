// ============================================================================
// Journal events ("+ אירוע") — data access.
// ----------------------------------------------------------------------------
// An event marks a period of life ("תחילת קורס X"): a title, a date, a colour
// from the habits palette, an optional note and a few photos. It shows as a
// coloured dot on the journal's timeline and as a banner with its photos in
// the journal itself. Table: `journal_events` (migration 0060), owner-only RLS.
//
// Photos are stored like every other journal photo — the private
// `vision-images` bucket, `{uid}/{uuid}.jpg` — and `images` keeps their paths
// in order. Deleting an event keeps its photo files, so "בטל" / "אחורה" can
// bring it back whole.
// ============================================================================
import { supabase } from '../../lib/supabase';
import { HABIT_COLORS } from '../habits/types';

export type EventImage = { path: string; w: number; h: number };

export type JournalEvent = {
  id: string;
  title: string;
  /** 'YYYY-MM-DD' — a calendar date (no timezone). */
  event_date: string;
  /** '#RRGGBB' — one of HABIT_COLORS. */
  color: string;
  note: string;
  images: EventImage[];
  created_at: string;
  updated_at: string;
};

/** Default colour of a new event — the habits' green. */
export const DEFAULT_EVENT_COLOR = HABIT_COLORS[5].hex;

const COLS = 'id, title, event_date, color, note, images, created_at, updated_at';

const cache = new Map<string, JournalEvent[]>();

export function getCachedEvents(userId: string): JournalEvent[] | null {
  return cache.get(userId) ?? null;
}

function clean(r: Record<string, unknown>): JournalEvent {
  const imgs = Array.isArray(r.images) ? (r.images as unknown[]) : [];
  return {
    id: String(r.id),
    title: String(r.title ?? ''),
    event_date: String(r.event_date ?? ''),
    color: typeof r.color === 'string' ? r.color : DEFAULT_EVENT_COLOR,
    note: typeof r.note === 'string' ? r.note : '',
    images: imgs
      .filter((x): x is EventImage => !!x && typeof (x as EventImage).path === 'string')
      .map((x) => ({ path: x.path, w: Number(x.w) || 0, h: Number(x.h) || 0 })),
    created_at: String(r.created_at ?? ''),
    updated_at: String(r.updated_at ?? ''),
  };
}

function remember(userId: string, list: JournalEvent[]) {
  cache.set(userId, list);
  return list;
}

export async function fetchJournalEvents(userId: string): Promise<JournalEvent[]> {
  const { data, error } = await supabase
    .from('journal_events')
    .select(COLS)
    .eq('user_id', userId)
    .order('event_date', { ascending: false });
  if (error) throw error;
  return remember(userId, (data ?? []).map((r) => clean(r as Record<string, unknown>)));
}

export type EventInput = {
  title: string;
  event_date: string;
  color: string;
  note: string;
  images: EventImage[];
};

/** Create (no id) or update (id) one event. Returns the saved row. */
export async function saveJournalEvent(
  userId: string,
  input: EventInput,
  id?: string,
): Promise<JournalEvent> {
  const fields = {
    title: input.title.trim().slice(0, 200),
    event_date: input.event_date,
    color: input.color,
    note: input.note.trim(),
    images: input.images,
  };
  const q = id
    ? supabase
        .from('journal_events')
        .update({ ...fields, updated_at: new Date().toISOString() })
        .eq('user_id', userId)
        .eq('id', id)
    : supabase.from('journal_events').insert({ ...fields, user_id: userId });
  const { data, error } = await q.select(COLS).maybeSingle();
  if (error) throw error;
  // RLS refusing an update returns no row and no error.
  if (!data) throw new Error('event not saved');
  const saved = clean(data as Record<string, unknown>);
  const list = (cache.get(userId) ?? []).filter((e) => e.id !== saved.id);
  remember(userId, [saved, ...list]);
  return saved;
}

/** Put back an exact row (same id) — "בטל" after a delete, or undoing an edit. */
export async function putJournalEvent(userId: string, row: JournalEvent): Promise<void> {
  const { error } = await supabase.from('journal_events').upsert({
    id: row.id,
    user_id: userId,
    title: row.title,
    event_date: row.event_date,
    color: row.color,
    note: row.note,
    images: row.images,
    created_at: row.created_at || undefined,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
  const list = (cache.get(userId) ?? []).filter((e) => e.id !== row.id);
  remember(userId, [row, ...list]);
}

export async function readJournalEvent(userId: string, id: string): Promise<JournalEvent | null> {
  const { data, error } = await supabase
    .from('journal_events')
    .select(COLS)
    .eq('user_id', userId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data ? clean(data as Record<string, unknown>) : null;
}

/** Delete one event. Its photo files stay, so it can be put back whole. */
export async function deleteJournalEvent(userId: string, id: string): Promise<void> {
  const { error } = await supabase.from('journal_events').delete().eq('user_id', userId).eq('id', id);
  if (error) throw error;
  const list = cache.get(userId);
  if (list) remember(userId, list.filter((e) => e.id !== id));
}

// ─── Labels ────────────────────────────────────────────────────────────────

const HEB_MONTHS_OF = [
  'בינואר',
  'בפברואר',
  'במרץ',
  'באפריל',
  'במאי',
  'ביוני',
  'ביולי',
  'באוגוסט',
  'בספטמבר',
  'באוקטובר',
  'בנובמבר',
  'בדצמבר',
];

export function parseEventDate(key: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) };
}

/** "15 בספטמבר 2021". */
export function eventDateLabel(key: string): string {
  const p = parseEventDate(key);
  return p ? `${p.d} ${HEB_MONTHS_OF[p.m]} ${p.y}` : key;
}

/** 'YYYY-MM-DD' from a local Date. */
export function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The event colour mixed into the card surface (flat — no gradients). */
export function eventTint(color: string, pct: number): string {
  return `color-mix(in srgb, ${color} ${pct}%, var(--color-surface-card))`;
}
