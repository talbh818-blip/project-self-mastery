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
    .select('scope, period_key, icon, content, updated_at')
    .eq('user_id', userId);
  if (error) throw error;
  const rows = (data ?? []) as JournalRow[];
  cache.set(userId, rows);
  return rows;
}

export function clearJournalCache(): void {
  cache.clear();
}
