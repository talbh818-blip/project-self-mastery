// ============================================================================
// JournalReader — read one entry in full, page through the rest.
// ----------------------------------------------------------------------------
// Google-Photos-style viewer:
//   • Desktop: a centred reading page with BIG round arrows on both sides of
//     the screen; phone: a full-height sheet with arrows in its header.
//   • Paging follows the timeline order (newest first), RTL:
//       ‹ (left)  → the OLDER entry      › (right) → the NEWER one
//     also keyboard ← / →, Esc to close, and swipe on a phone (the page
//     follows your finger, then slides).
//   • Every move slides the new entry in from the side it came from.
//   • Header actions: ⭐ favourite (toggle), ✏️ ערוך (opens the same period in
//     the Vision editor), 🗑 delete (asks first — it also leaves the Google Docs
//     backup; the screen then offers "בטל" for a few seconds), ✕.
//   • Photos inside the entry are shown for real (not a placeholder).
// ============================================================================
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, PenLine, Star, Trash2, X } from 'lucide-react';
import { VisionReadOnly } from '../vision/VisionReadOnly';
import { HabitIcon } from '../habits/HabitIcon';
import { KindPill } from './JournalCard';
import type { JournalItem } from './timeline';
import { HEB_MONTHS } from './timeline';

type Dir = 'older' | 'newer' | null;

export function JournalReader({
  items,
  index,
  onIndex,
  onClose,
  onToggleFavorite,
  onDelete,
}: {
  items: JournalItem[];
  index: number | null;
  onIndex: (i: number) => void;
  onClose: () => void;
  onToggleFavorite: (item: JournalItem) => void;
  onDelete: (item: JournalItem) => void;
}) {
  const navigate = useNavigate();
  const scrollRef = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number; horizontal: boolean | null } | null>(null);
  const [dragX, setDragX] = useState(0);
  const [dir, setDir] = useState<Dir>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const item = index !== null ? items[index] : null;
  const open = item !== null;

  const hasNewer = index !== null && index > 0;
  const hasOlder = index !== null && index < items.length - 1;
  const goNewer = () => {
    if (!hasNewer) return;
    setDir('newer');
    onIndex((index as number) - 1);
  };
  const goOlder = () => {
    if (!hasOlder) return;
    setDir('older');
    onIndex((index as number) + 1);
  };

  // Lock the page behind the reader.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // Opening fresh (not paging) → no slide.
  useEffect(() => {
    if (!open) setDir(null);
  }, [open]);

  // New entry → start reading from its top (and drop a pending delete ask).
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
    setConfirmDelete(false);
  }, [index]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (confirmDelete) {
        if (e.key === 'Escape') setConfirmDelete(false);
        return;
      }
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
    item.scope === 'yearly' ? String(item.year) : `${HEB_MONTHS[item.month]} ${item.year}`;

  // Older content arrives from the LEFT (RTL "next"), newer from the right.
  const slide =
    dir === 'older'
      ? 'animate-journal-in-from-left'
      : dir === 'newer'
        ? 'animate-journal-in-from-right'
        : 'animate-modal-fade-in';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm animate-modal-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
    >
      {/* Desktop side arrows — big, Photos-style. */}
      <SideArrow side="right" label="חדש יותר" disabled={!hasNewer} onClick={goNewer}>
        <ChevronRight size={28} />
      </SideArrow>
      <SideArrow side="left" label="ישן יותר" disabled={!hasOlder} onClick={goOlder}>
        <ChevronLeft size={28} />
      </SideArrow>

      <div
        className="relative flex flex-col w-full sm:max-w-2xl h-[94vh] sm:h-[88vh] bg-surface-card rounded-t-3xl sm:rounded-3xl shadow-2xl animate-modal-rise-in overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          const t = e.touches[0];
          touch.current = { x: t.clientX, y: t.clientY, horizontal: null };
        }}
        onTouchMove={(e) => {
          const s = touch.current;
          if (!s) return;
          const t = e.touches[0];
          const dx = t.clientX - s.x;
          const dy = t.clientY - s.y;
          if (s.horizontal === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
            s.horizontal = Math.abs(dx) > Math.abs(dy) * 1.3;
          }
          if (s.horizontal) {
            // Resist at the ends so it's clear there's nothing further.
            const blocked = (dx > 0 && !hasOlder) || (dx < 0 && !hasNewer);
            setDragX(blocked ? dx * 0.25 : dx);
          }
        }}
        onTouchEnd={() => {
          const s = touch.current;
          touch.current = null;
          const dx = dragX;
          setDragX(0);
          if (!s?.horizontal) return;
          if (dx > 70) goOlder();
          else if (dx < -70) goNewer();
        }}
      >
        {/* Grab handle (phone) */}
        <div className="sm:hidden mx-auto mt-2.5 h-1 w-10 rounded-full bg-surface-border shrink-0" />

        <header className="flex items-start gap-3 px-5 pt-3 sm:pt-5 pb-3 border-b border-surface-border/60 shrink-0">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <KindPill scope={item.scope} />
              <span className="text-[11px] text-ink-300">{subtitle}</span>
            </div>
            <h2 className="mt-1.5 text-lg font-bold text-ink-100 flex items-center gap-2">
              <span className="truncate">{item.title}</span>
              {item.icon && <HabitIcon name={item.icon} size={18} className="shrink-0" />}
            </h2>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onToggleFavorite(item)}
              aria-pressed={item.favorite}
              aria-label={item.favorite ? 'הסר ממועדפים' : 'הוסף למועדפים'}
              title={item.favorite ? 'הסר ממועדפים' : 'הוסף למועדפים'}
              className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-surface-raised transition-colors"
            >
              <Star
                size={19}
                className={`transition-transform ${
                  item.favorite ? 'fill-amber-400 text-amber-400 scale-110' : 'text-ink-300'
                }`}
              />
            </button>
            <button
              type="button"
              onClick={openInVision}
              className="h-9 px-3 rounded-full flex items-center gap-1.5 text-[13px] font-medium text-ink-100 bg-surface-raised hover:bg-forest-700 hover:text-on-accent transition-colors"
            >
              <PenLine size={15} />
              ערוך
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label="מחק רשומה"
              title="מחק רשומה"
              className="w-9 h-9 rounded-full flex items-center justify-center text-ink-300 hover:text-red-400 hover:bg-red-500/10 transition-colors"
            >
              <Trash2 size={18} />
            </button>
            {/* Phone arrows (desktop has the big side ones). */}
            <span className="sm:hidden flex items-center">
              <NavBtn label="חדש יותר" disabled={!hasNewer} onClick={goNewer}>
                <ChevronRight size={20} />
              </NavBtn>
              <NavBtn label="ישן יותר" disabled={!hasOlder} onClick={goOlder}>
                <ChevronLeft size={20} />
              </NavBtn>
            </span>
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
        <div ref={scrollRef} dir="ltr" className="flex-1 overflow-y-auto overflow-x-hidden vision-feed-scroll">
          <div
            dir="rtl"
            key={item.id}
            className={`px-6 sm:px-10 py-6 ${dragX ? '' : slide}`}
            style={
              dragX
                ? { transform: `translateX(${dragX}px)`, opacity: Math.max(0.4, 1 - Math.abs(dragX) / 500) }
                : undefined
            }
          >
            <div className="text-[15px] leading-[1.85] [&_p]:min-h-[1em]">
              <VisionReadOnly content={item.content} showImages />
            </div>
          </div>
        </div>

        <footer className="flex items-center justify-center gap-3 px-5 py-2.5 border-t border-surface-border/60 pb-safe shrink-0">
          <span className="text-[11px] text-ink-300 tabular-nums">
            {(index as number) + 1} / {items.length}
          </span>
        </footer>

        {/* Delete confirmation — over the page, inside the reader. */}
        {confirmDelete && (
          <div
            className="absolute inset-0 z-10 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px] animate-modal-fade-in"
            onClick={() => setConfirmDelete(false)}
          >
            <div
              role="alertdialog"
              aria-modal="true"
              aria-label="מחיקת רשומה"
              className="w-full sm:max-w-sm m-0 sm:m-4 rounded-t-3xl sm:rounded-3xl bg-surface-card border border-surface-border p-5 shadow-2xl animate-modal-rise-in pb-safe"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 shrink-0 rounded-full bg-red-500/12 text-red-400 flex items-center justify-center">
                  <Trash2 size={19} />
                </span>
                <div className="min-w-0">
                  <h3 className="text-[16px] font-bold text-ink-100">למחוק את הרשומה?</h3>
                  <p className="mt-1 text-[13px] text-ink-300 leading-relaxed">
                    <span className="font-semibold text-ink-100">{item.title}</span> תימחק מהיומן,
                    וגם מהגיבוי ב-Google Docs.
                  </p>
                </div>
              </div>
              <div className="mt-5 flex items-center gap-2">
                <button
                  type="button"
                  autoFocus
                  onClick={() => setConfirmDelete(false)}
                  className="flex-1 h-11 rounded-full bg-surface-raised text-[14px] font-medium text-ink-100 hover:bg-surface-border/70 transition-colors"
                >
                  ביטול
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete(false);
                    onDelete(item);
                  }}
                  className="flex-1 h-11 rounded-full bg-red-500 text-[14px] font-semibold text-white hover:bg-red-600 transition-colors"
                >
                  מחק
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SideArrow({
  side,
  label,
  disabled,
  onClick,
  children,
}: {
  side: 'left' | 'right';
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`hidden sm:flex fixed top-1/2 -translate-y-1/2 ${
        side === 'left' ? 'left-6' : 'right-6'
      } z-[51] w-14 h-14 rounded-full items-center justify-center bg-surface-card/90 text-ink-100 border border-surface-border shadow-xl hover:bg-forest-700 hover:text-on-accent hover:scale-105 disabled:opacity-0 disabled:pointer-events-none transition-all`}
    >
      {children}
    </button>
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
