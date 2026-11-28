// ============================================================================
// JumpToDateSheet — "קפוץ לתאריך": every year you wrote in, as a 12-month grid.
// Months with entries are lit (with a count); tap one to land on it. The
// fastest way back to "what did I write in March two years ago?".
// ============================================================================
import { useEffect } from 'react';
import { X } from 'lucide-react';
import type { JournalYear } from './timeline';

const MONTHS_SHORT = [
  'ינו׳', 'פבר׳', 'מרץ', 'אפר׳', 'מאי', 'יוני',
  'יולי', 'אוג׳', 'ספט׳', 'אוק׳', 'נוב׳', 'דצמ׳',
];

export function JumpToDateSheet({
  open,
  years,
  onPickMonth,
  onPickYear,
  onClose,
}: {
  open: boolean;
  years: JournalYear[];
  onPickMonth: (monthKey: string) => void;
  onPickYear: (year: number) => void;
  onClose: () => void;
}) {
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

  const now = new Date();

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm animate-modal-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="קפוץ לתאריך"
    >
      <div
        className="w-full sm:max-w-md max-h-[80vh] flex flex-col bg-surface-card rounded-t-3xl sm:rounded-3xl shadow-xl animate-modal-rise-in"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between px-5 pt-4 pb-2">
          <h2 className="text-base font-semibold text-ink-100">קפוץ לתאריך</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-ink-300 hover:text-ink-100"
            aria-label="סגור"
          >
            <X size={20} />
          </button>
        </header>

        <div dir="ltr" className="flex-1 overflow-y-auto vision-feed-scroll">
          <div dir="rtl" className="px-5 pb-6 space-y-5">
            {years.map((y) => {
              const counts = new Map(y.months.map((m) => [m.month, m.items.length]));
              return (
                <section key={y.year}>
                  <button
                    type="button"
                    onClick={() => onPickYear(y.year)}
                    className="text-[15px] font-bold text-ink-100 hover:text-forest-500 transition-colors mb-2"
                  >
                    {y.year}
                    {y.yearly && (
                      <span className="mr-2 text-[11px] font-medium text-violet-400">
                        · חזון שנתי
                      </span>
                    )}
                  </button>
                  <div className="grid grid-cols-4 gap-1.5">
                    {MONTHS_SHORT.map((label, mi) => {
                      const n = counts.get(mi) ?? 0;
                      const future =
                        y.year > now.getFullYear() ||
                        (y.year === now.getFullYear() && mi > now.getMonth());
                      const key = `${y.year}-${String(mi + 1).padStart(2, '0')}`;
                      return (
                        <button
                          key={mi}
                          type="button"
                          disabled={n === 0}
                          onClick={() => onPickMonth(key)}
                          className={`relative h-12 rounded-xl text-[12.5px] transition-colors ${
                            n > 0
                              ? 'bg-forest-700/15 text-ink-100 font-semibold hover:bg-forest-700/30'
                              : future
                                ? 'text-ink-500/50'
                                : 'bg-surface-raised/40 text-ink-500'
                          }`}
                        >
                          {label}
                          {n > 0 && (
                            <span className="block text-[10px] font-medium text-forest-500 tabular-nums">
                              {n}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
