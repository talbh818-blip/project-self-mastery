// ============================================================================
// Journal — reads. One query for EVERY vision/journal row the user owns
// (owner-only RLS on vision_entries guarantees nobody else's rows come back).
// A session cache lets re-entering the tab paint instantly while we revalidate.
// ============================================================================
import { supabase } from '../../lib/supabase';
import type { JournalRow } from './timeline';
import { requestGoogleDocsSync } from './gdocs';
import { setCachedEntry, setCachedRowMeta } from '../vision/visionCache';
import type { VisionEntry } from '../vision/queries';
import { logActivity, logActivitySoft, markRestored } from './activity';

const cache = new Map<string, JournalRow[]>();

export function getCachedJournal(userId: string): JournalRow[] | null {
  return cache.get(userId) ?? null;
}

export async function fetchJournalRows(userId: string): Promise<JournalRow[]> {
  const { data, error } = await supabase
    .from('vision_entries')
    .select('scope, period_key, icon, content, updated_at, is_favorite')
    .eq('user_id', userId);
  if (error) throw error;
  const rows = (data ?? []) as JournalRow[];
  cache.set(userId, rows);
  return rows;
}

/** Star / un-star one entry (owner-only RLS). Keeps the session cache in step. */
export async function setJournalFavorite(
  userId: string,
  scope: JournalRow['scope'],
  periodKey: string,
  favorite: boolean,
  title: string,
): Promise<void> {
  const { error } = await supabase
    .from('vision_entries')
    .update({ is_favorite: favorite })
    .eq('user_id', userId)
    .eq('scope', scope)
    .eq('period_key', periodKey);
  if (error) throw error;
  logActivitySoft({ action: favorite ? 'favorite_on' : 'favorite_off', scope, periodKey, title });
  const rows = cache.get(userId);
  if (rows) {
    cache.set(
      userId,
      rows.map((r) =>
        r.scope === scope && r.period_key === periodKey ? { ...r, is_favorite: favorite } : r,
      ),
    );
  }
}

/** The full DB row, kept so a delete can be undone exactly. */
export type DeletedEntry = Record<string, unknown>;

/**
 * Delete one entry (owner-only RLS). FIRST the full row is written to the
 * history (`journal_activity`, action 'deleted') — if that fails, nothing is
 * deleted, so a delete is always restorable from "היסטוריה", even days later.
 * Returns the row + its history id for the quick "בטל". The Google Docs mirror
 * re-renders on its next (debounced) sync, so the entry leaves the doc too —
 * and an undo within those few seconds never touches the doc at all.
 */
export async function deleteJournalEntry(
  userId: string,
  scope: JournalRow['scope'],
  periodKey: string,
  title: string,
): Promise<{ row: DeletedEntry; activityId: string } | null> {
  const { data: full, error: readErr } = await supabase
    .from('vision_entries')
    .select('*')
    .eq('user_id', userId)
    .eq('scope', scope)
    .eq('period_key', periodKey)
    .maybeSingle();
  if (readErr) throw readErr;
  if (!full) return null;
  const activityId = await logActivity({
    action: 'deleted',
    scope,
    periodKey,
    title,
    snapshot: full as DeletedEntry,
  });
  const { error } = await supabase
    .from('vision_entries')
    .delete()
    .eq('user_id', userId)
    .eq('scope', scope)
    .eq('period_key', periodKey);
  if (error) throw error;
  const rows = cache.get(userId);
  if (rows) {
    cache.set(
      userId,
      rows.filter((r) => !(r.scope === scope && r.period_key === periodKey)),
    );
  }
  // The Vision editor must not paint (or re-save) the deleted text from its
  // session cache. (Row-meta is keyed by period only — a daily key can equal a
  // weekly one — so it's only cleared for the non-daily scopes.)
  setCachedEntry(userId, scope, periodKey, null);
  if (scope !== 'daily') setCachedRowMeta(userId, periodKey, { hasContent: false, icon: null });
  requestGoogleDocsSync();
  return { row: full as DeletedEntry, activityId };
}

type Doc = { type?: string; content?: unknown[] };

/**
 * Bring a deleted entry back — from the quick "בטל" or from "היסטוריה" days
 * later. Puts the exact row back (same id, dates, icon, favourite). If that
 * period has been written again since, the old text is ADDED at the end of
 * the current entry instead (nothing is overwritten) → 'merged'.
 */
export async function restoreJournalEntry(
  userId: string,
  row: DeletedEntry,
  title: string,
  activityId?: string,
): Promise<'restored' | 'merged'> {
  const scope = row.scope as JournalRow['scope'];
  const periodKey = String(row.period_key);
  let outcome: 'restored' | 'merged' = 'restored';
  const { error } = await supabase.from('vision_entries').insert(row);
  if (error) {
    if (error.code !== '23505') throw error; // not a "already exists" clash
    const { data: cur, error: readErr } = await supabase
      .from('vision_entries')
      .select('content')
      .eq('user_id', userId)
      .eq('scope', scope)
      .eq('period_key', periodKey)
      .maybeSingle();
    if (readErr) throw readErr;
    if (!cur) {
      // The clash was on the id only — insert as a fresh row.
      const { id: _id, ...rest } = row;
      void _id;
      const { error: e2 } = await supabase.from('vision_entries').insert(rest);
      if (e2) throw e2;
    } else {
      const now = ((cur as { content: Doc | null }).content?.content ?? []) as unknown[];
      const old = ((row.content as Doc | null)?.content ?? []) as unknown[];
      const merged = { type: 'doc', content: [...now, { type: 'paragraph' }, ...old] };
      const { error: e3 } = await supabase
        .from('vision_entries')
        .update({ content: merged })
        .eq('user_id', userId)
        .eq('scope', scope)
        .eq('period_key', periodKey);
      if (e3) throw e3;
      outcome = 'merged';
    }
  }
  cache.delete(userId); // next read refetches the truth
  if (outcome === 'restored') {
    setCachedEntry(userId, scope, periodKey, row as unknown as VisionEntry);
  } else {
    setCachedEntry(userId, scope, periodKey, null); // force the editor to refetch
  }
  if (activityId) {
    await markRestored(activityId).catch((err) => console.error('[journal activity]', err));
  }
  logActivitySoft({ action: 'restored', scope, periodKey, title });
  requestGoogleDocsSync();
  return outcome;
}

export function clearJournalCache(): void {
  cache.clear();
}
