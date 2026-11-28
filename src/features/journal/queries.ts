// ============================================================================
// Journal — reads. One query for EVERY vision/journal row the user owns
// (owner-only RLS on vision_entries guarantees nobody else's rows come back).
// A session cache lets re-entering the tab paint instantly while we revalidate.
// ============================================================================
import { supabase } from '../../lib/supabase';
import type { JournalRow } from './timeline';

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

export function clearJournalCache(): void {
  cache.clear();
}
