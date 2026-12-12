// ============================================================================
// Journal — "אחורה / קדימה" (undo / redo) for what the user did on the
// Journal page during this visit: delete, ⭐ on/off, restore from
// "היסטוריה", "הוסף כתיבה", and adding / editing / deleting an event.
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
import {
  deleteJournalEvent,
  putJournalEvent,
  readJournalEvent,
  type JournalEvent,
} from './events';

type Base = {
  /** Entry / event title — for the history log. */
  title: string;
  /** The user's original action, for the toast ("בוטל: מחיקה"). */
  label: string;
};

type EntryBase = Base & { scope: VisionScope; periodKey: string };

export type JournalOp =
  | (EntryBase & { t: 'favorite'; value: boolean })
  | (EntryBase & { t: 'delete' })
  | (EntryBase & { t: 'restore'; row: DeletedEntry; activityId?: string })
  | (EntryBase & { t: 'content'; content: unknown; inverse: unknown })
  /** Remove an event (undoes "add"). */
  | (Base & { t: 'event-delete'; id: string })
  /** Put an exact event row back (undoes "delete" or "edit"). */
  | (Base & { t: 'event-put'; row: JournalEvent });

const entryBase = ({ scope, periodKey, title, label }: EntryBase): EntryBase => ({
  scope,
  periodKey,
  title,
  label,
});

/** Run one op; returns the op that reverses it (null = can't be reversed). */
export async function runJournalOp(uid: string, op: JournalOp): Promise<JournalOp | null> {
  switch (op.t) {
    case 'favorite':
      await setJournalFavorite(uid, op.scope, op.periodKey, op.value, op.title);
      return { ...op, value: !op.value };
    case 'delete': {
      const res = await deleteJournalEntry(uid, op.scope, op.periodKey, op.title);
      return res ? { ...entryBase(op), t: 'restore', row: res.row, activityId: res.activityId } : null;
    }
    case 'restore': {
      const outcome = await restoreJournalEntry(uid, op.row, op.title, op.activityId);
      // Merged into newer writing → deleting it again would take that too.
      return outcome === 'restored' ? { ...entryBase(op), t: 'delete' } : null;
    }
    case 'content': {
      const entry = await upsertVisionEntry(uid, op.scope, op.periodKey, op.content);
      setCachedEntry(uid, op.scope, op.periodKey, entry);
      return { ...op, content: op.inverse, inverse: op.content };
    }
    case 'event-delete': {
      const current = await readJournalEvent(uid, op.id);
      if (!current) return null;
      await deleteJournalEvent(uid, op.id);
      return { t: 'event-put', row: current, title: op.title, label: op.label };
    }
    case 'event-put': {
      const current = await readJournalEvent(uid, op.row.id);
      await putJournalEvent(uid, op.row);
      return current
        ? { t: 'event-put', row: current, title: op.title, label: op.label }
        : { t: 'event-delete', id: op.row.id, title: op.title, label: op.label };
    }
  }
}
