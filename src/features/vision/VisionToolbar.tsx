// ============================================================================
// VisionToolbar — the formatting strip docked above the keyboard.
// ----------------------------------------------------------------------------
// Layout (RTL, right→left): undo · redo │ size▾ · bold · italic · underline
// │ list▾ · highlight▾ │ (+ שאלה when Assist is on).
//
// "size", "list" and "highlight" are POPOVER buttons: tapping them opens a
// small floating panel ABOVE the button to pick a sub-option. The panels
// are rendered through a portal to <body> so they're never clipped by the
// toolbar's horizontal overflow.
//
// Every button uses onMouseDown→preventDefault so the editor never loses
// its selection/focus when a control is tapped — without that, applying a
// mark would collapse the selection (and on mobile would dismiss the
// keyboard).
// ============================================================================
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import {
  Bold,
  Italic,
  Underline,
  Undo2,
  Redo2,
  Heading1,
  Heading2,
  List,
  ListOrdered,
  ListChecks,
  Highlighter,
  ImagePlus,
  Loader2,
  Mic,
  type LucideIcon,
} from 'lucide-react';
import { useEditorDictation } from '../journal/editorDictation';
import { dictationSupported, type DictationError } from '../journal/dictation';

const HIGHLIGHT_COLORS = [
  { label: 'צהוב', color: '#fde68a' },
  { label: 'כתום', color: '#fed7aa' },
  { label: 'כחול', color: '#bfdbfe' },
  { label: 'אדום', color: '#fecaca' },
];

// Layout knobs shared by every button/popover in the bar, supplied once by the
// VisionToolbar so its inner primitives don't each need the props threaded:
//   • fitWidth — mobile bottom bar spreads buttons across the FULL width
//     (flex-1); the desktop top bar packs them at natural width (w-10).
//   • placement — which way the size/list/highlight popovers open: 'up' for the
//     bottom bar (panel above the trigger), 'down' for the top bar.
type ToolbarConfig = { fitWidth: boolean; placement: 'up' | 'down' };
const ToolbarConfigContext = createContext<ToolbarConfig>({
  fitWidth: true,
  placement: 'up',
});

export function VisionToolbar({
  editor,
  onPickImage,
  uploadingCount,
  canUpload,
  fitWidth = true,
  popoverPlacement = 'up',
  dictation = true,
}: {
  editor: Editor;
  /** Called with the file the user picked / dropped via the "+" button. */
  onPickImage: (file: File) => void | Promise<void>;
  /** Number of uploads currently in flight (paste + drop + picker combined). */
  uploadingCount: number;
  /** False until auth resolves — disables the "+" button so we never try to
   *  upload anonymously. */
  canUpload: boolean;
  /** Spread buttons full-width (mobile) vs natural width (desktop top bar). */
  fitWidth?: boolean;
  /** Direction the size/list/highlight popovers open. */
  popoverPlacement?: 'up' | 'down';
  /** Show the mic (speak instead of type). Off where the host has its own
   *  read-aloud button ("+ כתיבה"). */
  dictation?: boolean;
}) {
  // Re-render on every editor transaction so the active states (bold / italic /
  // underline / heading / list / highlight) and the undo/redo enablement always
  // reflect the CURRENT cursor. Tiptap mutates the editor instance in place, so
  // without this subscription React never re-renders the toolbar after a click
  // or a caret move — a toggled mark looked "stuck", needed extra taps, and the
  // active highlight lagged behind. `transaction` covers both doc and selection
  // changes.
  const [, forceRerender] = useState(0);
  useEffect(() => {
    const tick = () => forceRerender((n) => n + 1);
    editor.on('transaction', tick);
    return () => {
      editor.off('transaction', tick);
    };
  }, [editor]);

  // The "+" button forwards its click to a hidden file input. We reset the
  // input's value on every change so picking the SAME file twice in a row
  // still fires onChange the second time (browsers de-dupe identical values).
  const fileInputRef = useRef<HTMLInputElement>(null);
  const handlePlusClick = () => fileInputRef.current?.click();
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    for (const f of files) {
      if (f.type.startsWith('image/')) await onPickImage(f);
    }
  };

  // Icon for the list popover trigger reflects the active list type.
  const listIcon: LucideIcon = editor.isActive('orderedList')
    ? ListOrdered
    : editor.isActive('taskList')
      ? ListChecks
      : List;
  const anyList =
    editor.isActive('bulletList') ||
    editor.isActive('orderedList') ||
    editor.isActive('taskList');

  return (
    <ToolbarConfigContext.Provider
      value={{ fitWidth, placement: popoverPlacement }}
    >
    <div
      dir="rtl"
      className="
        flex items-center gap-0.5 p-1.5
        rounded-2xl bg-surface-card border border-surface-border
        shadow-[0_8px_24px_-12px_rgba(0,0,0,0.6)]
      "
    >
      {/* Mic — speak instead of typing (Hebrew, words appear at the caret).
          The very first button on the right in RTL. */}
      {dictation && dictationSupported && <DictationButton editor={editor} />}

      {/* Insert image ("+"). Lives at the right edge in RTL — the first thing
          the eye lands on. Click → hidden file input → upload + insert. */}
      <ToolButton
        label="הוסף תמונה"
        onClick={handlePlusClick}
        disabled={!canUpload}
      >
        {uploadingCount > 0 ? (
          <Loader2 size={23} className="animate-spin" />
        ) : (
          <ImagePlus size={23} />
        )}
      </ToolButton>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileChange}
      />

      <Sep />

      {/* Undo / Redo */}
      <ToolButton
        label="ביטול"
        onClick={() => editor.chain().focus().undo().run()}
        disabled={!editor.can().undo()}
      >
        <Undo2 size={23} />
      </ToolButton>
      <ToolButton
        label="חזרה על פעולה"
        onClick={() => editor.chain().focus().redo().run()}
        disabled={!editor.can().redo()}
      >
        <Redo2 size={23} />
      </ToolButton>

      <Sep />

      {/* Size (headings) — horizontal, icons only, matching the list menu.
          RTL order: Aa (regular) · H2 · H1. */}
      <Popover
        label="גודל טקסט"
        active={editor.isActive('heading')}
        trigger={<Heading1 size={23} />}
        renderPanel={(close) => (
          <div className="flex items-center gap-1">
            <PanelBtn
              label="טקסט רגיל"
              active={editor.isActive('paragraph')}
              onClick={() => {
                editor.chain().focus().setParagraph().run();
                close();
              }}
            >
              <span className="text-[19px] font-bold leading-none">Aa</span>
            </PanelBtn>
            <PanelBtn
              label="כותרת משנה"
              active={editor.isActive('heading', { level: 2 })}
              onClick={() => {
                editor.chain().focus().toggleHeading({ level: 2 }).run();
                close();
              }}
            >
              <Heading2 size={23} />
            </PanelBtn>
            <PanelBtn
              label="כותרת"
              active={editor.isActive('heading', { level: 1 })}
              onClick={() => {
                editor.chain().focus().toggleHeading({ level: 1 }).run();
                close();
              }}
            >
              <Heading1 size={23} />
            </PanelBtn>
          </div>
        )}
      />

      {/* Inline marks */}
      <ToolButton
        label="הדגשה"
        active={editor.isActive('bold')}
        onClick={() => editor.chain().focus().toggleBold().run()}
      >
        <Bold size={23} />
      </ToolButton>
      <ToolButton
        label="נטוי"
        active={editor.isActive('italic')}
        onClick={() => editor.chain().focus().toggleItalic().run()}
      >
        <Italic size={23} />
      </ToolButton>
      <ToolButton
        label="קו תחתון"
        active={editor.isActive('underline')}
        onClick={() => editor.chain().focus().toggleUnderline().run()}
      >
        <Underline size={23} />
      </ToolButton>

      <Sep />

      {/* List type */}
      <Popover
        label="רשימה"
        active={anyList}
        trigger={<ListIconFlipped Icon={listIcon} />}
        renderPanel={(close) => (
          <div className="flex items-center gap-1">
            <PanelBtn
              label="רשימה עם נקודות"
              active={editor.isActive('bulletList')}
              onClick={() => {
                editor.chain().focus().toggleBulletList().run();
                close();
              }}
            >
              <ListIconFlipped Icon={List} />
            </PanelBtn>
            <PanelBtn
              label="רשימה ממוספרת"
              active={editor.isActive('orderedList')}
              onClick={() => {
                editor.chain().focus().toggleOrderedList().run();
                close();
              }}
            >
              <ListIconFlipped Icon={ListOrdered} />
            </PanelBtn>
            <PanelBtn
              label="רשימת משימות"
              active={editor.isActive('taskList')}
              onClick={() => {
                editor.chain().focus().toggleTaskList().run();
                close();
              }}
            >
              <ListIconFlipped Icon={ListChecks} />
            </PanelBtn>
          </div>
        )}
      />

      {/* Highlight color */}
      <Popover
        label="צבע הדגשה"
        active={editor.isActive('highlight')}
        trigger={<Highlighter size={23} />}
        renderPanel={(close) => (
          <div className="flex items-center gap-1">
            {HIGHLIGHT_COLORS.map((h) => {
              const active = editor.isActive('highlight', { color: h.color });
              return (
                <button
                  key={h.color}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  aria-label={`הדגשה ${h.label}`}
                  onClick={() => {
                    editor
                      .chain()
                      .focus()
                      .toggleHighlight({ color: h.color })
                      .run();
                    close();
                  }}
                  className={`w-7 h-7 rounded-lg border transition ${
                    active
                      ? 'border-forest-500 ring-2 ring-forest-500/40'
                      : 'border-surface-border hover:border-ink-300'
                  }`}
                  style={{ backgroundColor: h.color }}
                />
              );
            })}
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              aria-label="נקה הדגשה"
              onClick={() => {
                editor.chain().focus().unsetHighlight().run();
                close();
              }}
              className="px-2 h-7 rounded-lg text-[11px] text-ink-300 hover:text-ink-100 hover:bg-surface-raised"
            >
              נקה
            </button>
          </div>
        )}
      />
    </div>
    </ToolbarConfigContext.Provider>
  );
}

// ─── Primitives ─────────────────────────────────────────────────────────────

// Width-agnostic on purpose: main toolbar buttons add `flex-1` so they
// spread across the FULL bar width (no empty gutter); popover panel buttons
// add a fixed `w-10`.
function toolBtnClass(active: boolean): string {
  return [
    'h-10 flex items-center justify-center rounded-lg transition-colors',
    'disabled:opacity-30 disabled:pointer-events-none',
    active
      ? 'bg-forest-700 text-on-accent'
      : 'text-ink-300 hover:bg-surface-raised hover:text-ink-100',
  ].join(' ');
}

function ToolButton({
  active = false,
  disabled = false,
  onClick,
  label,
  children,
}: {
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  label: string;
  children: ReactNode;
}) {
  const { fitWidth } = useContext(ToolbarConfigContext);
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      className={`${fitWidth ? 'flex-1' : 'w-10'} ${toolBtnClass(active)}`}
    >
      {children}
    </button>
  );
}

// ─── Mic (read aloud) ───────────────────────────────────────────────────────

const DICTATION_ERRORS: Record<DictationError, string> = {
  'not-allowed': 'הדפדפן חסם את המיקרופון — אשר גישה (בסמל המנעול ליד הכתובת) ונסה שוב.',
  network: 'אין חיבור לשירות הדיבור — בדוק את האינטרנט.',
  unsupported: 'הדפדפן הזה לא תומך בהקלטה — נסה בכרום.',
  'no-speech': 'לא נשמע דיבור — נסה שוב.',
  other: 'ההקלטה לא הצליחה — נסה שוב.',
};
const LISTENING_HINT = 'מקשיב… דבר עכשיו. "נקודה" בסוף משפט, "פסקה חדשה" לפסקה.';

/**
 * Tap → the browser listens (Hebrew) and what you say is typed at the caret,
 * live; tap again (red ■) → stop. Same engine as "+ כתיבה" in the journal.
 * A small bubble above it says "listening…" for a few seconds, or what went
 * wrong (mic blocked, no internet).
 */
function DictationButton({ editor }: { editor: Editor }) {
  const { fitWidth } = useContext(ToolbarConfigContext);
  const dictation = useEditorDictation(editor);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [note, setNote] = useState<string | null>(null);

  // "Listening…" for the first seconds of every recording.
  useEffect(() => {
    if (!dictation.listening) {
      setNote((n) => (n === LISTENING_HINT ? null : n));
      return;
    }
    setNote(LISTENING_HINT);
    const t = window.setTimeout(() => setNote((n) => (n === LISTENING_HINT ? null : n)), 5000);
    return () => window.clearTimeout(t);
  }, [dictation.listening]);

  // What went wrong, for a few seconds.
  useEffect(() => {
    if (!dictation.error) return;
    const msg = DICTATION_ERRORS[dictation.error];
    setNote(msg);
    const t = window.setTimeout(() => setNote((n) => (n === msg ? null : n)), 7000);
    return () => window.clearTimeout(t);
  }, [dictation.error]);

  const toggle = () => {
    if (dictation.listening) {
      dictation.stop();
      return;
    }
    // Words go where the caret is. Never clicked into the text yet (caret
    // still at the very top) → continue at the end instead.
    if (!editor.isFocused) {
      editor.commands.focus(editor.state.selection.from <= 1 ? 'end' : undefined);
    }
    dictation.start();
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggle}
        aria-label={dictation.listening ? 'עצור הקלטה' : 'הקלטה — דבר במקום לכתוב'}
        title={dictation.listening ? 'עצור הקלטה' : 'הקלטה — דבר במקום לכתוב'}
        aria-pressed={dictation.listening}
        className={`relative ${fitWidth ? 'flex-1' : 'w-10'} ${
          dictation.listening
            ? 'h-10 flex items-center justify-center rounded-lg bg-red-500 text-white'
            : toolBtnClass(false)
        }`}
      >
        {dictation.listening && (
          <span className="absolute inset-0 rounded-lg ring-4 ring-red-500/35 animate-ping pointer-events-none" />
        )}
        {dictation.listening ? (
          <span aria-hidden className="block w-3.5 h-3.5 rounded-[3px] bg-current" />
        ) : (
          <Mic size={23} />
        )}
      </button>
      {note && <ToolbarBubble anchorRef={btnRef} text={note} />}
    </>
  );
}

/** A small note floating just above a toolbar button (portal, so the bar's
 *  overflow never clips it). Right-aligned with the button — in RTL the mic
 *  is the right-most button, so the note always fits on screen. It follows
 *  the button every frame (the phone bar rides up and down with the
 *  keyboard). */
function ToolbarBubble({
  anchorRef,
  text,
}: {
  anchorRef: React.RefObject<HTMLElement | null>;
  text: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const place = () => {
      const a = anchorRef.current?.getBoundingClientRect();
      const el = ref.current;
      if (a && el) {
        el.style.right = `${Math.max(8, window.innerWidth - a.right)}px`;
        el.style.bottom = `${window.innerHeight - a.top + 8}px`;
      }
      raf = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(raf);
  }, [anchorRef]);
  return createPortal(
    <div
      ref={ref}
      dir="rtl"
      role="status"
      className="
        fixed z-[55] max-w-[min(18rem,calc(100vw-1rem))] pointer-events-none
        rounded-xl bg-surface-card border border-surface-border shadow-xl
        px-3 py-2 text-[12.5px] leading-relaxed text-ink-100
      "
    >
      {text}
    </div>,
    document.body,
  );
}

function Sep() {
  return <div className="mx-0.5 h-5 w-px bg-surface-border shrink-0" aria-hidden />;
}

// Lucide list icons draw bullets/numbers on the LEFT — mirror them so the
// markers sit on the RIGHT in RTL.
function ListIconFlipped({ Icon }: { Icon: LucideIcon }) {
  return <Icon size={23} className="scale-x-[-1]" />;
}

// ─── Popover ────────────────────────────────────────────────────────────────

function Popover({
  label,
  trigger,
  active,
  renderPanel,
}: {
  label: string;
  trigger: ReactNode;
  active?: boolean;
  renderPanel: (close: () => void) => ReactNode;
}) {
  const { fitWidth, placement } = useContext(ToolbarConfigContext);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Remember the trigger's top AND bottom so the panel can open either way.
  const [anchor, setAnchor] = useState<{
    cx: number;
    top: number;
    bottom: number;
  } | null>(null);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const r = triggerRef.current?.getBoundingClientRect();
    if (r) setAnchor({ cx: r.left + r.width / 2, top: r.top, bottom: r.bottom });
    setOpen(true);
  };

  // Close the popover if the viewport changes (keyboard slide / rotate),
  // since the panel is positioned once from a snapshot of the trigger rect.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.visualViewport?.addEventListener('resize', close);
    window.addEventListener('resize', close);
    return () => {
      window.visualViewport?.removeEventListener('resize', close);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggle}
        aria-label={label}
        aria-expanded={open}
        className={`${fitWidth ? 'flex-1' : 'w-10'} ${toolBtnClass(!!active || open)}`}
      >
        {trigger}
      </button>

      {open &&
        anchor &&
        createPortal(
          <div
            className="fixed inset-0 z-[55]"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpen(false)}
          >
            <div
              dir="rtl"
              onClick={(e) => e.stopPropagation()}
              className="
                absolute bg-surface-card border border-surface-border
                rounded-2xl shadow-xl p-1.5
              "
              style={
                placement === 'down'
                  ? {
                      left: anchor.cx,
                      top: anchor.bottom,
                      transform: 'translate(-50%, 8px)',
                    }
                  : {
                      left: anchor.cx,
                      top: anchor.top,
                      transform: 'translate(-50%, calc(-100% - 8px))',
                    }
              }
            >
              {renderPanel(() => setOpen(false))}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

// Horizontal panel option (icon-only, square).
function PanelBtn({
  active = false,
  onClick,
  label,
  children,
}: {
  active?: boolean;
  onClick: () => void;
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      className={`w-10 ${toolBtnClass(active)}`}
    >
      {children}
    </button>
  );
}

