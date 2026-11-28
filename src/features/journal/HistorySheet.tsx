// ============================================================================
// HistorySheet — "היסטוריה": everything you did in the journal, newest first.
// ----------------------------------------------------------------------------
// Grouped by day (היום / אתמול / date). Each line says what happened and when:
//   • מחקת …   → "שחזר" brings it back (even days later — the full entry was
//                 saved at delete time). If that date was written again since,
//                 the old text is added at the END of the current entry.
//   • הוספת …  → "פתח" opens it.
//   • שחזרת … / סימנת ⭐ / הסרת ⭐ — for the record.
// Data: `journal_activity` (migration 0059), owner-only.
// ============================================================================
import { useEffect, useState } from 'react';
import {
  History,
  Loader2,
  PlusCircle,
  RotateCcw,
  Star,
  StarOff,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { visionPreviewText } from '../vision/content';
import type { VisionScope } from '../vision/period';
import { fetchActivity, type Activity, type ActivityAction } from './activity';
import { restoreJournalEntry } from './queries';
import { HEB_MONTHS } from './timeline';

const WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

const META: Record<ActivityAction, { icon: LucideIcon; verb: string; tone: string }> = {
  deleted: { icon: Trash2, verb: 'מחקת', tone: 'text-red-400 bg-red-500/10' },
  added: { icon: PlusCircle, verb: 'הוספת', tone: 'text-forest-500 bg-forest-700/15' },
  restored: { icon: RotateCcw, verb: 'שחזרת', tone: 'text-sky-500 bg-sky-500/12' },
  favorite_on: { icon: Star, verb: 'סימנת כמועדף', tone: 'text-amber-500 bg-amber-500/12' },
  favorite_off: { icon: StarOff, verb: 'הסרת ממועדפים', tone: 'text-ink-300 bg-surface-raised' },
};

function dayLabel(d: Date): string {
  const today = new Date();
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const b = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const diff = Math.round((b - a) / 86_400_000);
  if (diff === 0) return 'היום';
  if (diff === 1) return 'אתמול';
  return `יום ${WEEKDAYS[d.getDay()]}, ${d.getDate()} ב${HEB_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

const time = (d: Date) =>
  `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export function HistorySheet({
  open,
  uid,
  onClose,
  onRestored,
  onOpenEntry,
}: {
  open: boolean;
  uid: string;
  onClose: () => void;
  onRestored: (
    outcome: 'restored' | 'merged',
    scope: VisionScope,
    periodKey: string,
    title: string,
  ) => void;
  onOpenEntry: (scope: VisionScope, periodKey: string) => void;
}) {
  const [items, setItems] = useState<Activity[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let off = false;
    setError(null);
    fetchActivity()
      .then((a) => !off && setItems(a))
      .catch((err) => {
        console.error('[history] load failed', err);
        if (!off) setError('לא הצלחנו לטעון את ההיסטוריה — נסה שוב');
      });
    return () => {
      off = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const restore = async (a: Activity) => {
    if (!a.snapshot) return;
    setBusy(a.id);
    setError(null);
    try {
      const outcome = await restoreJournalEntry(uid, a.snapshot, a.title, a.id);
      const now = new Date().toISOString();
      setItems((list) => (list ?? []).map((x) => (x.id === a.id ? { ...x, restored_at: now } : x)));
      onRestored(outcome, a.scope, a.period_key, a.title);
    } catch (err) {
      console.error('[history] restore failed', err);
      setError('השחזור נכשל — נסה שוב');
    } finally {
      setBusy(null);
    }
  };

  // Group by calendar day (list is newest first).
  const groups: { label: string; list: Activity[] }[] = [];
  for (const a of items ?? []) {
    const label = dayLabel(new Date(a.created_at));
    const g = groups[groups.length - 1];
    if (g && g.label === label) g.list.push(a);
    else groups.push({ label, list: [a] });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm animate-modal-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="היסטוריה"
    >
      <div
        className="flex flex-col w-full sm:max-w-lg h-[88vh] sm:h-[80vh] bg-surface-card rounded-t-3xl sm:rounded-3xl shadow-2xl animate-modal-rise-in overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center gap-3 px-5 pt-4 pb-3 border-b border-surface-border/60 shrink-0">
          <span className="w-9 h-9 rounded-xl bg-surface-raised text-ink-100 flex items-center justify-center">
            <History size={18} />
          </span>
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-bold text-ink-100">היסטוריה</h2>
            <p className="text-[11.5px] text-ink-300">כל מה שעשית ביומן — ואפשר לשחזר מחיקות</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="w-9 h-9 rounded-full flex items-center justify-center text-ink-300 hover:text-ink-100 hover:bg-surface-raised transition-colors"
          >
            <X size={20} />
          </button>
        </header>

        <div dir="ltr" className="flex-1 overflow-y-auto vision-feed-scroll">
          <div dir="rtl" className="px-5 py-4">
            {error && <p className="mb-3 text-[12.5px] text-red-400">{error}</p>}
            {items === null && !error ? (
              <div className="py-16 flex justify-center text-ink-300">
                <Loader2 size={22} className="animate-spin" />
              </div>
            ) : items && items.length === 0 ? (
              <div className="py-14 text-center">
                <p className="text-[14px] text-ink-100 font-medium">עוד אין פעולות</p>
                <p className="mt-1.5 text-[12.5px] text-ink-300 leading-relaxed max-w-[280px] mx-auto">
                  מעכשיו כל מחיקה, הוספה ומועדף יירשמו כאן — ותוכל לשחזר מחיקות גם אחרי ימים.
                </p>
              </div>
            ) : (
              groups.map((g) => (
                <section key={g.label} className="mb-5">
                  <h3 className="text-[12px] font-semibold text-ink-300 mb-2">{g.label}</h3>
                  <ul className="space-y-2">
                    {g.list.map((a) => {
                      const M = META[a.action];
                      const I = M.icon;
                      const when = new Date(a.created_at);
                      const snippet =
                        a.action === 'deleted' && a.snapshot
                          ? visionPreviewText((a.snapshot as { content?: unknown }).content, 110)
                          : '';
                      return (
                        <li
                          key={a.id}
                          className="rounded-2xl border border-surface-border/70 bg-surface-base/40 px-3.5 py-3 flex items-start gap-3"
                        >
                          <span className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center ${M.tone}`}>
                            <I size={15} />
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="text-[13.5px] text-ink-100 leading-snug">
                              {M.verb} <span className="font-semibold">{a.title || 'רשומה'}</span>
                            </div>
                            {snippet && (
                              <p className="mt-0.5 text-[12px] text-ink-300 leading-snug line-clamp-2">{snippet}</p>
                            )}
                            <div className="mt-1 text-[11px] text-ink-500 tabular-nums">{time(when)}</div>
                          </div>
                          {a.action === 'deleted' &&
                            (a.restored_at ? (
                              <span className="shrink-0 self-center text-[11.5px] font-medium text-forest-500">
                                שוחזר ✓
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void restore(a)}
                                disabled={busy !== null || !a.snapshot}
                                className="shrink-0 self-center h-9 px-3.5 rounded-full bg-forest-700 text-on-accent text-[12.5px] font-semibold flex items-center gap-1.5 hover:bg-forest-600 disabled:opacity-50 transition-colors"
                              >
                                {busy === a.id ? (
                                  <Loader2 size={14} className="animate-spin" />
                                ) : (
                                  <RotateCcw size={14} />
                                )}
                                שחזר
                              </button>
                            ))}
                          {a.action === 'added' && (
                            <button
                              type="button"
                              onClick={() => onOpenEntry(a.scope, a.period_key)}
                              className="shrink-0 self-center h-9 px-3.5 rounded-full bg-surface-raised text-[12.5px] text-ink-100 hover:bg-surface-border/70 transition-colors"
                            >
                              פתח
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
