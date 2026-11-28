// ============================================================================
// Journal — "אחורה / קדימה" (undo / redo) for what the user did on the
// Journal page during this visit: delete, ⭐ on/off, restore from
// "היסטוריה" and "הוסף כתיבה".
// Each stack entry is the op that UNDOES (or redoes) an action. Running an op
// returns its own inverse, which goes on the other stack. Deletes go through
// deleteJournalEntry as usual, so they're logged and restorable from
// "היסטוריה" too.
// ============================================================================
import type { VisionScope } from '../vision/period';
import { upsertVisionEntry } from '../vision/mutations';
import { setCachedEntry } from '../vision/visionCache';
import {
  deleteJournalEntry,
  restoreJournalEntry,
  setJournalFavorite,
  type DeletedEntry,
} from './queries';

type Base = {
  scope: VisionScope;
  periodKey: string;
  /** Entry title — for the history log. */
  title: string;
  /** The user's original action, for the toast ("בוטל: מחיקה"). */
  label: string;
};

export type JournalOp =
  | (Base & { t: 'favorite'; value: boolean })
  | (Base & { t: 'delete' })
  | (Base & { t: 'restore'; row: DeletedEntry; activityId?: string })
  | (Base & { t: 'content'; content: unknown; inverse: unknown });

const base = ({ scope, periodKey, title, label }: JournalOp): Base => ({
  scope,
  periodKey,
  title,
  label,
});

/** Run one op; returns the op that reverses it (null = can't be reversed). */
export async function runJournalOp(uid: string, op: JournalOp): Promise<JournalOp | null> {
  const { scope, periodKey, title } = op;
  switch (op.t) {
    case 'favorite':
      await setJournalFavorite(uid, scope, periodKey, op.value, title);
      return { ...op, value: !op.value };
    case 'delete': {
      const res = await deleteJournalEntry(uid, scope, periodKey, title);
      return res ? { ...base(op), t: 'restore', row: res.row, activityId: res.activityId } : null;
    }
    case 'restore': {
      const outcome = await restoreJournalEntry(uid, op.row, title, op.activityId);
      // Merged into newer writing → deleting it again would take that too.
      return outcome === 'restored' ? { ...base(op), t: 'delete' } : null;
    }
    case 'content': {
      const entry = await upsertVisionEntry(uid, scope, periodKey, op.content);
      setCachedEntry(uid, scope, periodKey, entry);
      return { ...op, content: op.inverse, inverse: op.content };
    }
  }
}
