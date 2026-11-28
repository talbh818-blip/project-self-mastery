// ============================================================================
// JournalReader — open one entry and WRITE in it right away (owner's call,
// 28.11.2026: "like the Vision page").
// ----------------------------------------------------------------------------
//   • A popup over a BLURRED (only very slightly darker) journal.
//   • Top centre: the date / title, with ‹ › beside it; the kind under it.
//     Left: ⭐, 🗑 (asks first — also leaves the Google Docs backup), ✕.
//     Right: the save status (שומר… / נשמר).
//   • Middle: the SAME Tiptap editor as the Vision page — no "edit" button,
//     you just type. Auto-saves exactly like Vision (useVisionEntry: local
//     draft on every keystroke, DB after 1s, flushed on paging / closing).
//   • Bottom: the full Vision toolbar (image, bold, lists, highlight, undo…).
//   • Paging follows the timeline (newest first), RTL: › newer, ‹ older —
//     big round arrows on both sides of the screen (desktop), the small ones
//     by the title, and ← / → on the keyboard while not typing.
// ============================================================================
import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Star, Trash2, X } from 'lucide-react';
import { EditorContent } from '@tiptap/react';
import { useAuth } from '../../hooks/useAuth';
import { CompassLoader } from '../../components/CompassLoader';
import { HabitIcon } from '../habits/HabitIcon';
import { VisionToolbar } from '../vision/VisionToolbar';
import { useVisionEntry, type SaveStatus } from '../vision/useVisionEntry';
import { useVisionTiptapEditor } from '../vision/useVisionTiptapEditor';
import { useKeyboardTracking } from '../vision/useKeyboardTracking';
import { VISION_PLACEHOLDERS } from '../vision/useVisionController';
import { KIND_META } from './JournalCard';
import type { JournalItem } from './timeline';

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

  // Lock the page behind.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  useEffect(() => {
    if (!open) setDir(null);
  }, [open]);
  useEffect(() => setConfirmDelete(false), [index]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (confirmDelete) {
        if (e.key === 'Escape') setConfirmDelete(false);
        return;
      }
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      // Arrows move the caret while typing — they page only outside the text.
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return;
      if (e.key === 'ArrowLeft') goOlder();
      else if (e.key === 'ArrowRight') goNewer();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!item) return null;

  // Older content arrives from the LEFT (RTL "next"), newer from the right.
  const slide =
    dir === 'older'
      ? 'animate-journal-in-from-left'
      : dir === 'newer'
        ? 'animate-journal-in-from-right'
        : 'animate-modal-fade-in';

  return (
    <div
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/[0.12] backdrop-blur-md animate-modal-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
    >
      {/* The side arrows hug the popup (a few px from its edges). */}
      <div className="relative w-full sm:max-w-3xl">
      <SideArrow side="right" label="חדש יותר" disabled={!hasNewer} onClick={goNewer}>
        <ChevronRight size={24} />
      </SideArrow>
      <SideArrow side="left" label="ישן יותר" disabled={!hasOlder} onClick={goOlder}>
        <ChevronLeft size={24} />
      </SideArrow>

      <div
        // Phone: full screen, and it shrinks to sit ABOVE the on-screen
        // keyboard (--vision-kb, from useKeyboardTracking) so the toolbar is
        // always right on top of the keys.
        className="relative flex flex-col w-full h-[calc(100dvh-var(--vision-kb,0px))] sm:h-[90vh] bg-surface-card sm:rounded-3xl shadow-2xl border border-surface-border/60 animate-modal-rise-in overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Keyed per entry: a fresh editor + autosave for each one; leaving an
            entry flushes its pending save. */}
        <EntryEditor
          key={item.id}
          item={item}
          slide={slide}
          hasNewer={hasNewer}
          hasOlder={hasOlder}
          onNewer={goNewer}
          onOlder={goOlder}
          onToggleFavorite={() => onToggleFavorite(item)}
          onAskDelete={() => setConfirmDelete(true)}
          onClose={onClose}
        />

        {confirmDelete && (
          <div
            className="absolute inset-0 z-10 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-[2px] animate-modal-fade-in"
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
    </div>
  );
}

const STATUS_LABEL: Record<SaveStatus, string> = {
  idle: '',
  pending: 'שומר…',
  saving: 'שומר…',
  saved: 'נשמר ✓',
  error: 'שגיאה בשמירה',
};

/** One entry: header (title centred + ‹ ›), the live editor, the toolbar. */
function EntryEditor({
  item,
  slide,
  hasNewer,
  hasOlder,
  onNewer,
  onOlder,
  onToggleFavorite,
  onAskDelete,
  onClose,
}: {
  item: JournalItem;
  slide: string;
  hasNewer: boolean;
  hasOlder: boolean;
  onNewer: () => void;
  onOlder: () => void;
  onToggleFavorite: () => void;
  onAskDelete: () => void;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const { entry, loading, status, contentVersion, scheduleSave } = useVisionEntry(
    item.scope,
    item.periodKey,
  );
  const onChange = useCallback((json: unknown) => scheduleSave(json), [scheduleSave]);
  const { editor, uploadAndInsert, uploadingCount } = useVisionTiptapEditor({
    initialContent: loading ? item.content : (entry?.content ?? item.content),
    resetKey: `${item.scope}:${item.periodKey}:${loading ? 'l' : contentVersion}`,
    placeholder: VISION_PLACEHOLDERS[item.scope],
    onChange,
  });
  const K = KIND_META[item.scope];
  useKeyboardTracking();
  // Phone: the toolbar spreads across the full width (like the Vision page).
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 639px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const statusText = (
    <span className={status === 'error' ? 'text-red-400' : 'text-ink-300'}>{STATUS_LABEL[status]}</span>
  );

  return (
    <>
      <header className="grid grid-cols-[auto_1fr_auto] sm:grid-cols-[1fr_auto_1fr] items-center gap-1 sm:gap-2 px-2 sm:px-5 pt-2.5 sm:pt-3 pb-2 sm:pb-2.5 border-b border-surface-border/60 shrink-0">
        {/* Right (RTL start): save status (desktop; on a phone it sits under
            the title to leave the title room). */}
        <div className="min-w-0 text-[12.5px] truncate">
          <span className="hidden sm:inline">{statusText}</span>
        </div>

        {/* Centre: ‹ date › + kind */}
        <div className="flex items-center justify-center gap-0.5 sm:gap-1 min-w-0">
          <NavBtn label="חדש יותר" disabled={!hasNewer} onClick={onNewer}>
            <ChevronRight size={22} />
          </NavBtn>
          <div className="min-w-0 text-center px-0.5 sm:px-1">
            <h2 className="text-[16px] sm:text-[18px] font-bold text-ink-100 flex items-center justify-center gap-1.5 leading-tight">
              <span className="truncate">{item.title}</span>
              {item.icon && <HabitIcon name={item.icon} size={17} className="shrink-0" />}
            </h2>
            <div className="text-[12px] font-medium truncate">
              <span className={K.text}>{K.label}</span>
              {status !== 'idle' && <span className="sm:hidden"> · {statusText}</span>}
            </div>
          </div>
          <NavBtn label="ישן יותר" disabled={!hasOlder} onClick={onOlder}>
            <ChevronLeft size={20} />
          </NavBtn>
        </div>

        {/* Left: ⭐ 🗑 ✕ */}
        <div className="flex items-center justify-end gap-0.5">
          <IconBtn label={item.favorite ? 'הסר ממועדפים' : 'הוסף למועדפים'} onClick={onToggleFavorite}>
            <Star
              size={19}
              className={item.favorite ? 'fill-amber-400 text-amber-400' : 'text-ink-300'}
            />
          </IconBtn>
          <IconBtn label="מחק רשומה" onClick={onAskDelete} danger>
            <Trash2 size={18} />
          </IconBtn>
          <IconBtn label="סגור" onClick={onClose}>
            <X size={20} />
          </IconBtn>
        </div>
      </header>

      {/* The writing — green slim scrollbar on the right (outer ltr / inner rtl). */}
      <div dir="ltr" className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden vision-feed-scroll">
        <div dir="rtl" className={`vision-editor journal-write px-5 sm:px-12 py-5 ${slide}`}>
          {editor ? (
            <EditorContent editor={editor} />
          ) : (
            <div className="py-10">
              <CompassLoader size="sm" />
            </div>
          )}
        </div>
      </div>

      {/* The full Vision toolbar. */}
      {editor && (
        <div className="shrink-0 px-2 sm:px-4 pt-1 pb-3 pb-safe journal-toolbar">
          <VisionToolbar
            editor={editor}
            onPickImage={uploadAndInsert}
            uploadingCount={uploadingCount}
            canUpload={!!user}
            fitWidth={narrow}
            popoverPlacement="up"
          />
        </div>
      )}
    </>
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
      className={`hidden sm:flex absolute top-1/2 -translate-y-1/2 ${
        side === 'left' ? 'right-[calc(100%+12px)]' : 'left-[calc(100%+12px)]'
      } z-[51] w-11 h-11 rounded-full items-center justify-center bg-surface-card/70 backdrop-blur-sm text-ink-300 border border-surface-border/60 shadow-md hover:bg-surface-card hover:text-ink-100 hover:border-forest-700/50 disabled:opacity-0 disabled:pointer-events-none transition-all`}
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
      className="w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-ink-300 hover:text-ink-100 hover:bg-surface-raised disabled:opacity-25 disabled:hover:bg-transparent transition-colors"
    >
      {children}
    </button>
  );
}

function IconBtn({
  label,
  onClick,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
        danger
          ? 'text-ink-300 hover:text-red-400 hover:bg-red-500/10'
          : 'text-ink-300 hover:text-ink-100 hover:bg-surface-raised'
      }`}
    >
      {children}
    </button>
  );
}
