// ============================================================================
// JournalFilterMenu — the "show me…" dropdown of the "יומן" screen
// (הכל / מועדפים / אירועים / יומי · journaling / שבועי / חודשי / שנתי), with counts.
// ============================================================================
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Flag, LayoutGrid, Star } from 'lucide-react';
import type { VisionScope } from '../vision/period';
import { KIND_META } from './JournalCard';

export type JournalFilter = 'all' | 'favorites' | 'events' | VisionScope;

const ORDER: JournalFilter[] = ['all', 'favorites', 'events', 'daily', 'weekly', 'monthly', 'yearly'];

function labelOf(f: JournalFilter): string {
  if (f === 'all') return 'הכל';
  if (f === 'favorites') return 'מועדפים';
  if (f === 'events') return 'אירועים';
  return KIND_META[f].label;
}

function IconOf({ f, size = 15 }: { f: JournalFilter; size?: number }) {
  if (f === 'all') return <LayoutGrid size={size} className="text-ink-300" />;
  if (f === 'favorites') return <Star size={size} className="fill-amber-400 text-amber-400" />;
  if (f === 'events') return <Flag size={size} className="text-forest-500" />;
  const K = KIND_META[f];
  const I = K.icon;
  return <I size={size} className={K.text} />;
}

export function JournalFilterMenu({
  value,
  counts,
  onChange,
}: {
  value: JournalFilter;
  counts: Record<JournalFilter, number>;
  onChange: (f: JournalFilter) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="h-10 pr-3 pl-2.5 rounded-full bg-surface-card border border-surface-border hover:border-forest-700/50 flex items-center gap-2 text-[14.5px] font-medium text-ink-100 transition-colors"
      >
        <IconOf f={value} />
        <span>{labelOf(value)}</span>
        <span className="text-ink-500 tabular-nums">{counts[value]}</span>
        <ChevronDown size={15} className={`text-ink-300 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute top-full right-0 mt-1.5 z-40 w-60 rounded-2xl border border-surface-border bg-surface-card shadow-2xl shadow-black/40 p-1.5 animate-modal-fade-in"
        >
          {ORDER.map((f) => {
            const n = counts[f];
            const on = f === value;
            const disabled = f !== 'all' && n === 0;
            return (
              <button
                key={f}
                type="button"
                role="option"
                aria-selected={on}
                disabled={disabled}
                onClick={() => {
                  onChange(f);
                  setOpen(false);
                }}
                className={`w-full h-10 px-3 rounded-xl flex items-center gap-2.5 text-[14.5px] transition-colors disabled:opacity-35 ${
                  on ? 'bg-forest-700/15 text-ink-100' : 'text-ink-100 hover:bg-surface-raised'
                }`}
              >
                <IconOf f={f} />
                <span className="flex-1 text-right">{labelOf(f)}</span>
                <span className="text-ink-500 tabular-nums text-[13px]">{n}</span>
                <Check size={15} className={on ? 'text-forest-500' : 'invisible'} />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
