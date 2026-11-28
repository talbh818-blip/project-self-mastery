// ============================================================================
// Journal activity — the "היסטוריה" log (table `journal_activity`, mig. 0059).
// ----------------------------------------------------------------------------
// Every action on a journal entry is written here: added ("הוסף כתיבה"),
// deleted (with the FULL row as `snapshot`, so it can be restored days later),
// restored, starred / un-starred. Owner-only RLS; cross-device (it's in the
// DB, not on the device).
// ============================================================================
import { supabase } from '../../lib/supabase';
import type { VisionScope } from '../vision/period';

export type ActivityAction = 'added' | 'deleted' | 'restored' | 'favorite_on' | 'favorite_off';

export type Activity = {
  id: string;
  action: ActivityAction;
  scope: VisionScope;
  period_key: string;
  title: string;
  snapshot: Record<string, unknown> | null;
  restored_at: string | null;
  created_at: string;
};

/** Write one activity row; returns its id. Throws on failure — callers that
 *  must not proceed without a record (delete) rely on that. */
export async function logActivity(a: {
  action: ActivityAction;
  scope: VisionScope;
  periodKey: string;
  title: string;
  snapshot?: Record<string, unknown> | null;
}): Promise<string> {
  const { data, error } = await supabase
    .from('journal_activity')
    .insert({
      action: a.action,
      scope: a.scope,
      period_key: a.periodKey,
      title: a.title,
      snapshot: a.snapshot ?? null,
    })
    .select('id')
    .single();
  if (error) throw error;
  return (data as { id: string }).id;
}

/** Fire-and-forget variant for actions that shouldn't fail because of the log. */
export function logActivitySoft(a: Parameters<typeof logActivity>[0]): void {
  void logActivity(a).catch((err) => console.error('[journal activity]', err));
}

export async function fetchActivity(limit = 300): Promise<Activity[]> {
  const { data, error } = await supabase
    .from('journal_activity')
    .select('id, action, scope, period_key, title, snapshot, restored_at, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as Activity[];
}

export async function markRestored(id: string): Promise<void> {
  const { error } = await supabase
    .from('journal_activity')
    .update({ restored_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}
