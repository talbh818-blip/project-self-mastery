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
): Promise<void> {
  const { error } = await supabase
    .from('vision_entries')
    .update({ is_favorite: favorite })
    .eq('user_id', userId)
    .eq('scope', scope)
    .eq('period_key', periodKey);
  if (error) throw error;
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
 * Permanently delete one entry (owner-only RLS). Returns the full row so the
 * caller can offer "undo". The Google Docs mirror re-renders on its next
 * (debounced) sync, so the entry disappears from the doc too — and an undo
 * within those few seconds never touches the doc at all.
 */
export async function deleteJournalEntry(
  userId: string,
  scope: JournalRow['scope'],
  periodKey: string,
): Promise<DeletedEntry | null> {
  const { data: full, error: readErr } = await supabase
    .from('vision_entries')
    .select('*')
    .eq('user_id', userId)
    .eq('scope', scope)
    .eq('period_key', periodKey)
    .maybeSingle();
  if (readErr) throw readErr;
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
  return (full as DeletedEntry | null) ?? null;
}

/** Undo a delete: put the exact row back (same id, dates, icon, favourite). */
export async function restoreJournalEntry(userId: string, row: DeletedEntry): Promise<void> {
  const { error } = await supabase.from('vision_entries').insert(row);
  if (error) throw error;
  cache.delete(userId); // next read refetches the truth
  setCachedEntry(
    userId,
    row.scope as JournalRow['scope'],
    String(row.period_key),
    row as unknown as VisionEntry,
  );
  requestGoogleDocsSync();
}

export function clearJournalCache(): void {
  cache.clear();
}
