// ============================================================================
// JournalReader — read one entry in full, page through the rest.
// ----------------------------------------------------------------------------
// Phone: a full-height sheet that rises from the bottom. Desktop: a centred
// reading page. Either way it's a calm notebook page: the date, the kind, the
// text with its real formatting (bold / lists / highlights), nothing else.
//
// Paging follows the timeline order (newest first):
//   • ‹ (left, RTL "next")  → the OLDER entry     • › (right) → the NEWER one
//   • keyboard ← / →, Esc to close
//   • swipe on a phone: drag right → older, drag left → newer
// "ערוך בחזון" opens the same period in the Vision editor.
// ============================================================================
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, PenLine, X } from 'lucide-react';
import { VisionReadOnly } from '../vision/VisionReadOnly';
import { HabitIcon } from '../habits/HabitIcon';
import { KindPill } from './JournalCard';
import type { JournalItem } from './timeline';
import { HEB_MONTHS } from './timeline';

export function JournalReader({
  items,
  index,
  onIndex,
  onClose,
}: {
  items: JournalItem[];
  index: number | null;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const scrollRef = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const item = index !== null ? items[index] : null;
  const open = item !== null;

  const hasNewer = index !== null && index > 0;
  const hasOlder = index !== null && index < items.length - 1;
  const goNewer = () => hasNewer && onIndex((index as number) - 1);
  const goOlder = () => hasOlder && onIndex((index as number) + 1);

  // Lock the page behind the reader.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // New entry → start reading from its top.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [index]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') goOlder();
      else if (e.key === 'ArrowRight') goNewer();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!item) return null;

  const openInVision = () => {
    onClose();
    navigate('/vision', {
      state: { journalOpen: { scope: item.scope, periodKey: item.periodKey } },
    });
  };

  const subtitle =
    item.scope === 'yearly'
      ? String(item.year)
      : `${HEB_MONTHS[item.month]} ${item.year}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm animate-modal-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
    >
      <div
        className="relative flex flex-col w-full sm:max-w-2xl h-[94vh] sm:h-[86vh] bg-surface-card rounded-t-3xl sm:rounded-3xl shadow-2xl animate-modal-rise-in"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          const t = e.touches[0];
          touch.current = { x: t.clientX, y: t.clientY };
        }}
        onTouchEnd={(e) => {
          const s = touch.current;
          touch.current = null;
          if (!s) return;
          const t = e.changedTouches[0];
          const dx = t.clientX - s.x;
          const dy = t.clientY - s.y;
          if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6) {
            if (dx > 0) goOlder();
            else goNewer();
          }
        }}
      >
        {/* Grab handle (phone) */}
        <div className="sm:hidden mx-auto mt-2.5 h-1 w-10 rounded-full bg-surface-border" />

        <header className="flex items-start gap-3 px-5 pt-3 sm:pt-5 pb-3 border-b border-surface-border/60">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <KindPill scope={item.scope} />
              <span className="text-[11px] text-ink-300">{subtitle}</span>
            </div>
            <h2 className="mt-1.5 text-lg font-bold text-ink-100 flex items-center gap-2">
              {item.title}
              {item.icon && <HabitIcon name={item.icon} size={18} className="shrink-0" />}
            </h2>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <NavBtn label="חדש יותר" disabled={!hasNewer} onClick={goNewer}>
              <ChevronRight size={20} />
            </NavBtn>
            <NavBtn label="ישן יותר" disabled={!hasOlder} onClick={goOlder}>
              <ChevronLeft size={20} />
            </NavBtn>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-full flex items-center justify-center text-ink-300 hover:text-ink-100 hover:bg-surface-raised transition-colors"
              aria-label="סגור"
            >
              <X size={20} />
            </button>
          </div>
        </header>

        {/* Body — green slim scrollbar on the right (outer ltr / inner rtl). */}
        <div ref={scrollRef} dir="ltr" className="flex-1 overflow-y-auto vision-feed-scroll">
          <div dir="rtl" key={item.id} className="px-6 sm:px-10 py-6 animate-modal-fade-in">
            <div className="text-[15px] leading-[1.85] [&_p]:min-h-[1em]">
              <VisionReadOnly content={item.content} />
            </div>
          </div>
        </div>

        <footer className="flex items-center justify-between gap-3 px-5 py-3 border-t border-surface-border/60 pb-safe">
          <span className="text-[11px] text-ink-300 tabular-nums">
            {(index as number) + 1} / {items.length}
          </span>
          <button
            type="button"
            onClick={openInVision}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-forest-700 text-on-accent text-[13px] font-medium hover:bg-forest-600 transition-colors"
          >
            <PenLine size={15} />
            ערוך בחזון
          </button>
        </footer>
      </div>
    </div>
  );
}

function NavBtn({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="w-9 h-9 rounded-full flex items-center justify-center text-ink-300 hover:text-ink-100 hover:bg-surface-raised disabled:opacity-30 disabled:hover:bg-transparent transition-colors"
    >
      {children}
    </button>
  );
}
