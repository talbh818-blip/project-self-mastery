// ============================================================================
// AddWritingSheet — "+ כתיבה": bring writing from ANY date into the journal
// (the goal: move every old notebook in, comfortably, mostly by voice).
// ----------------------------------------------------------------------------
// Same look as the entry popup (JournalReader) — owner's call, 28.11.2026:
//   • A popup over the blurred journal. TOP CENTRE: one plain date box
//     (digits only, the slashes appear by themselves — `maskDate`) and the
//     kind beside it (יומי · journaling by default); a small line under them
//     says the date it understood and the period it'll be filed under.
//     Left: ⭐ (save it as a favourite), 🗑 (throw the draft away — asks),
//     ✕ (close; the draft stays). Right: draft / saved status.
//   • MIDDLE: the same Tiptap editor as Vision (bold, lists, highlight,
//     photos…), so it's written exactly like a vision.
//   • BOTTOM: "הקרא בקול" + "שמור והבא" (the main flow: saves, keeps the
//     window open for the next notebook entry with the date selected) /
//     "שמור וסגור", and under them the full Vision toolbar. On a phone the
//     whole thing sits above the keyboard.
//   • Read-aloud (Hebrew, live) types at the caret; spoken "נקודה" /
//     "פסקה חדשה" become punctuation / new paragraphs. Sentences the
//     recognizer wasn't sure about (or the optional smart check flags) are
//     listed under "כדאי לבדוק" — tap to jump to them in the text.
//   • A draft (date, kind, ⭐, text) is kept on this device all the time.
//   • Writing on a period that already has an entry is ADDED at its end.
// ============================================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { EditorContent } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import {
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  Loader2,
  Mic,
  Square,
  Star,
  Trash2,
  TriangleAlert,
  Wand2,
  X,
} from 'lucide-react';
import type { VisionScope } from '../vision/period';
import { getPeriodKey } from '../vision/period';
import { isVisionContentEmpty } from '../vision/content';
import { upsertVisionEntry } from '../vision/mutations';
import { VisionToolbar } from '../vision/VisionToolbar';
import { useVisionTiptapEditor } from '../vision/useVisionTiptapEditor';
import { useKeyboardTracking } from '../vision/useKeyboardTracking';
import { dayTitle, HEB_MONTHS, imagePaths, weekTitle, type JournalRow } from './timeline';
import { KIND_META } from './JournalCard';
import { useDictation } from './dictation';
import { checkSentences, smartCheckAvailable } from './sentenceCheck';
import { logActivitySoft } from './activity';
import { setJournalFavorite } from './queries';

const KINDS: VisionScope[] = ['daily', 'weekly', 'monthly', 'yearly'];
const SHORT_KIND: Record<VisionScope, string> = {
  daily: 'יומי',
  weekly: 'שבועי',
  monthly: 'חודשי',
  yearly: 'שנתי',
};

/** What a save changed — so "אחורה" in the journal can take it back. */
export type WritingChange = { title: string; before: unknown | null; after: unknown };

type Draft = { dateText: string; scope: VisionScope; favorite: boolean; content: unknown };
type Tone = 'pending' | 'ok' | 'unsure' | 'flag';
type Sentence = { id: string; text: string; tone: Tone; reason: string; suggestion: string; dismissed: boolean };

const draftKey = (uid: string) => `journal-add-draft:v2:${uid}`;
const oldDraftKey = (uid: string) => `journal-add-draft:v1:${uid}`;

// ─── Date ──────────────────────────────────────────────────────────────────

/** "28 11 2020" / "28.11.20" / "28/11" / "2020-11-28" / "היום" / "אתמול". */
export function parseDateInput(input: string, today = new Date()): Date | null {
  const t = input.trim();
  if (!t) return null;
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (t === 'היום') return base;
  if (t === 'אתמול') return new Date(base.getFullYear(), base.getMonth(), base.getDate() - 1);
  const parts = t.split(/[\s./\-,\\]+/).filter(Boolean);
  if (parts.some((p) => !/^\d+$/.test(p))) return null;
  const n = parts.map(Number);
  let d: number;
  let m: number;
  let y: number;
  if (n.length === 3) {
    if (parts[0].length === 4) [y, m, d] = n;
    else [d, m, y] = n;
  } else if (n.length === 2) {
    [d, m] = n;
    y = base.getFullYear();
  } else {
    return null;
  }
  if (y < 100) y += y <= base.getFullYear() % 100 ? 2000 : 1900;
  if (y < 1900 || y > base.getFullYear() + 1 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(y, m - 1, d);
  if (date.getMonth() !== m - 1 || date.getDate() !== d) return null; // 31.2 etc.
  return date;
}

/** The plain way to type a date: digits only, the slashes appear by
 *  themselves → "28/11/2020". A typed separator ends a part early ("3/5"). */
export function maskDate(raw: string): string {
  const parts = ['', '', ''];
  let f = 0;
  for (const ch of raw) {
    if (/\d/.test(ch)) {
      if (f < 2 && parts[f].length === 2) f++;
      if (f === 2 && parts[2].length >= 4) break;
      parts[f] += ch;
    } else if (/[\s./\-,\\]/.test(ch) && f < 2 && parts[f]) {
      f++;
    }
  }
  const endsSep = /[\s./\-,\\]$/.test(raw) && f > 0 && !parts[f];
  let out = parts[0];
  if (parts[1] || parts[2] || (f >= 1 && endsSep)) out += `/${parts[1]}`;
  if (parts[2] || (f >= 2 && endsSep)) out += `/${parts[2]}`;
  return out;
}

function periodLabel(scope: VisionScope, key: string): string {
  if (scope === 'yearly') return key;
  if (scope === 'monthly') {
    const [y, m] = key.split('-').map(Number);
    return `${HEB_MONTHS[m - 1]} ${y}`;
  }
  const y = key.slice(0, 4);
  return scope === 'weekly' ? `${weekTitle(key)} ${y}` : `${dayTitle(key)} ${y}`;
}

// ─── Content helpers ───────────────────────────────────────────────────────

const hasWriting = (doc: unknown) => !isVisionContentEmpty(doc) || imagePaths(doc).length > 0;

/** Plain text → paragraphs (only for a draft from the old text-box version). */
function textToBlocks(text: string): unknown[] {
  return text
    .replace(/\r/g, '')
    .replace(/\s+$/, '')
    .split('\n')
    .map((line) =>
      line.trim() ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' },
    );
}

function readDraft(uid: string): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(uid));
    if (raw) return JSON.parse(raw) as Draft;
    // The text-box version kept plain text + photos.
    const old = localStorage.getItem(oldDraftKey(uid));
    if (!old) return null;
    const d = JSON.parse(old) as {
      dateText?: string;
      day?: string;
      month?: string;
      year?: string;
      scope?: VisionScope;
      text?: string;
      images?: { path: string; width: number; height: number }[];
    };
    localStorage.removeItem(oldDraftKey(uid));
    const blocks = [
      ...(d.text ? textToBlocks(d.text) : []),
      ...(d.images ?? []).map((im) => ({
        type: 'visionImage',
        attrs: { path: im.path, width: im.width || null, height: im.height || null },
      })),
    ];
    return {
      dateText: maskDate(d.dateText ?? [d.day, d.month, d.year].filter(Boolean).join('/')),
      scope: d.scope ?? 'daily',
      favorite: false,
      content: blocks.length ? { type: 'doc', content: blocks } : null,
    };
  } catch {
    return null;
  }
}

/** Where `text` sits in the document (within one text node), or null. */
function findText(editor: Editor, text: string): { from: number; to: number } | null {
  let hit: { from: number; to: number } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (hit || !node.isText || !node.text) return !hit;
    const at = node.text.indexOf(text);
    if (at >= 0) hit = { from: pos + at, to: pos + at + text.length };
    return false;
  });
  return hit;
}

/**
 * The words being spoken RIGHT NOW, drawn inside the text at the caret (owner's
 * call, 28.11.2026: "write it live in the text itself, white"). It's only a
 * decoration — not part of the document — so it never lands in the draft,
 * the undo history or a save; when the recognizer finalizes a chunk, the real
 * text is inserted at the same spot and the live words are cleared.
 */
const interimKey = new PluginKey<string>('dictationInterim');
const interimPlugin = new Plugin<string>({
  key: interimKey,
  state: {
    init: () => '',
    apply: (tr, prev) => {
      const next = tr.getMeta(interimKey) as string | undefined;
      return next !== undefined ? next : prev;
    },
  },
  props: {
    decorations(state) {
      const text = interimKey.getState(state);
      if (!text) return null;
      const pos = state.selection.head;
      const before = pos > 1 ? state.doc.textBetween(pos - 1, pos, '\n', '\n') : '';
      const shown = (before && !/\s$/.test(before) ? ' ' : '') + text;
      return DecorationSet.create(state.doc, [
        Decoration.widget(
          pos,
          () => {
            const span = document.createElement('span');
            span.className = 'dictation-interim';
            span.textContent = shown;
            return span;
          },
          { side: 1, key: `interim:${shown}` },
        ),
      ]);
    },
  },
});

let seq = 0;
const newId = () => `s${Date.now().toString(36)}${(seq++).toString(36)}`;

// ─── Component ─────────────────────────────────────────────────────────────

type Props = {
  open: boolean;
  uid: string;
  rows: JournalRow[];
  onClose: () => void;
  onSaved: (scope: VisionScope, periodKey: string, change: WritingChange, keepOpen: boolean) => void;
};

/** Mounted only while open → every opening starts from the saved draft. */
export function AddWritingSheet(props: Props) {
  return props.open ? <AddWritingPopup {...props} /> : null;
}

function AddWritingPopup({ uid, rows, onClose, onSaved }: Props) {
  const initial = useMemo(() => readDraft(uid), [uid]);
  const [dateText, setDateText] = useState(initial?.dateText ?? '');
  const [scope, setScope] = useState<VisionScope>(initial?.scope ?? 'daily');
  const [favorite, setFavorite] = useState(initial?.favorite ?? false);
  const [docVersion, setDocVersion] = useState(0);
  const [tick, setTick] = useState(0); // bumps on every edit (draft + "כדאי לבדוק")
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [sentences, setSentences] = useState<Sentence[]>([]);
  const [checking, setChecking] = useState(false);
  const [smartOff, setSmartOff] = useState(false);
  const [issuesOpen, setIssuesOpen] = useState(true);
  const dateRef = useRef<HTMLInputElement>(null);

  useKeyboardTracking();

  // ── Editor (the Vision engine) ────────────────────────────────────────
  const contentRef = useRef<unknown>(initial?.content ?? null);
  const [hasContent, setHasContent] = useState(() => hasWriting(initial?.content ?? null));
  const onChange = useCallback((json: unknown) => {
    contentRef.current = json;
    setHasContent(hasWriting(json));
    setTick((t) => t + 1);
  }, []);
  const { editor, uploadAndInsert, uploadingCount } = useVisionTiptapEditor({
    initialContent: docVersion === 0 ? (initial?.content ?? null) : null,
    resetKey: `journal-add:${docVersion}`,
    placeholder: 'כתוב כאן, או לחץ על ״הקרא בקול״ והקרא מהמחברת…',
    onChange,
  });
  const editorRef = useRef<Editor | null>(null);
  editorRef.current = editor;

  // ── Draft: kept on this device all the time ───────────────────────────
  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        if (!dateText && !hasWriting(contentRef.current) && !favorite) {
          localStorage.removeItem(draftKey(uid));
        } else {
          const d: Draft = { dateText, scope, favorite, content: contentRef.current };
          localStorage.setItem(draftKey(uid), JSON.stringify(d));
        }
      } catch {
        /* storage full / blocked — best-effort */
      }
    }, 400);
    return () => window.clearTimeout(t);
  }, [uid, dateText, scope, favorite, tick]);

  // ── Sentence checking (batched) ───────────────────────────────────────
  const queue = useRef<Sentence[]>([]);
  const flushTimer = useRef<number | null>(null);
  const flush = useCallback(async () => {
    flushTimer.current = null;
    const batch = queue.current.splice(0, 12);
    if (batch.length === 0) return;
    setChecking(true);
    const context = (editorRef.current?.getText() ?? '').slice(-1200);
    const results = await checkSentences(
      batch.map((s) => ({ id: s.id, text: s.text })),
      context,
    );
    setChecking(false);
    if (results === null) {
      if (smartCheckAvailable() === false) setSmartOff(true);
      return;
    }
    const byId = new Map(results.map((r) => [r.id, r]));
    setSentences((list) =>
      list.map((s) => {
        const r = byId.get(s.id);
        if (!r) return s;
        return r.flagged
          ? { ...s, tone: 'flag', reason: r.reason, suggestion: r.suggestion }
          : { ...s, tone: 'ok', reason: '' };
      }),
    );
    if (queue.current.length) void flush();
  }, []);
  const enqueue = useCallback(
    (s: Sentence) => {
      queue.current.push(s);
      if (flushTimer.current !== null) window.clearTimeout(flushTimer.current);
      flushTimer.current = window.setTimeout(() => void flush(), queue.current.length >= 4 ? 0 : 1200);
    },
    [flush],
  );

  // ── Read aloud: types at the caret ────────────────────────────────────
  const onFinal = useCallback(
    (chunk: string, confidence: number) => {
      const ed = editorRef.current;
      if (!ed) return;
      const { from } = ed.state.selection;
      const before = from > 1 ? ed.state.doc.textBetween(from - 1, from, '\n', '\n') : '';
      const glue = before && !/\s$/.test(before) && !/^[.,!?:\n]/.test(chunk) ? ' ' : '';
      const chain = ed.chain();
      (glue + chunk).split('\n').forEach((part, i) => {
        if (i > 0) chain.splitBlock();
        if (part) chain.insertContent({ type: 'text', text: part });
      });
      chain.scrollIntoView().run();

      const clean = chunk.replace(/\n/g, ' ').trim();
      if (clean.replace(/[.,!?:\s]/g, '').length < 2) return;
      const unsure = confidence > 0 && confidence < 0.6;
      const s: Sentence = {
        id: newId(),
        text: clean.replace(/[.,!?:]+$/, ''),
        tone: unsure ? 'unsure' : 'pending',
        reason: unsure ? 'הזיהוי לא היה בטוח במשפט הזה' : '',
        suggestion: '',
        dismissed: false,
      };
      setSentences((l) => [...l, s]);
      enqueue(s);
    },
    [enqueue],
  );
  const dictation = useDictation(onFinal);

  // Live words inside the text: register the decoration plugin on the editor
  // and feed it whatever is being heard right now.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.registerPlugin(interimPlugin);
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(interimKey);
    };
  }, [editor]);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const tr = editor.state.tr.setMeta(interimKey, dictation.interim).setMeta('addToHistory', false);
    editor.view.dispatch(tr);
    if (dictation.interim) {
      // Keep the words being spoken in view.
      editor.view.dom.querySelector('.dictation-interim')?.scrollIntoView({ block: 'nearest' });
    }
  }, [editor, dictation.interim]);

  // ── Derived ───────────────────────────────────────────────────────────
  const date = useMemo(() => parseDateInput(dateText), [dateText]);
  const periodKey = date ? getPeriodKey(scope, date) : null;
  const existing = useMemo(() => {
    if (!periodKey) return null;
    const r = rows.find((x) => x.scope === scope && x.period_key === periodKey);
    return r && hasWriting(r.content) ? r : null;
  }, [rows, scope, periodKey]);
  const K = KIND_META[scope];

  // "כדאי לבדוק": only what's still in the text (re-evaluated on every edit).
  void tick;
  const issues = editor
    ? sentences.filter(
        (s) => (s.tone === 'flag' || s.tone === 'unsure') && !s.dismissed && findText(editor, s.text),
      )
    : [];
  const dismiss = (id: string) =>
    setSentences((l) => l.map((x) => (x.id === id ? { ...x, dismissed: true } : x)));
  const jumpTo = (text: string) => {
    if (!editor) return;
    const r = findText(editor, text);
    if (r) editor.chain().focus().setTextSelection(r).scrollIntoView().run();
  };
  const replaceWith = (s: Sentence) => {
    if (!editor) return;
    const r = findText(editor, s.text);
    if (r) editor.chain().insertContentAt(r, { type: 'text', text: s.suggestion }).run();
    dismiss(s.id);
  };

  const canSave = !!periodKey && hasContent && !saving && uploadingCount === 0;

  // ── Actions ───────────────────────────────────────────────────────────
  const close = () => {
    dictation.stop();
    onClose();
  };

  const resetWriting = () => {
    contentRef.current = null;
    setHasContent(false);
    setSentences([]);
    setDocVersion((v) => v + 1);
  };

  /** `next` = "שמור והבא": stays open for the next notebook entry — the text
   *  clears, the kind stays, the date box is focused with its text selected
   *  (type the next date right over it), and read-aloud keeps going. */
  const save = async (next: boolean) => {
    if (!canSave || !periodKey || !editor) return;
    const wasListening = dictation.listening;
    dictation.stop();
    setSaving(true);
    setError(null);
    try {
      const blocks = ((editor.getJSON() as { content?: unknown[] }).content ?? []) as unknown[];
      const prev = existing?.content as { content?: unknown[] } | undefined;
      const content = {
        type: 'doc',
        content: prev?.content?.length ? [...prev.content, { type: 'paragraph' }, ...blocks] : blocks,
      };
      await upsertVisionEntry(uid, scope, periodKey, content);
      const title = periodLabel(scope, periodKey);
      logActivitySoft({ action: 'added', scope, periodKey, title });
      if (favorite) {
        await setJournalFavorite(uid, scope, periodKey, true, title).catch((err) =>
          console.error('[add writing] favourite failed', err),
        );
      }
      try {
        localStorage.removeItem(draftKey(uid));
      } catch {
        /* ignore */
      }
      const change = { title, before: existing ? existing.content : null, after: content };
      resetWriting();
      setFavorite(false);
      if (next) {
        setSavedNote(`נשמר ✓ ${title}`);
        onSaved(scope, periodKey, change, true);
        // After the editor re-mounts (it would otherwise keep the focus).
        window.setTimeout(() => {
          dateRef.current?.focus();
          dateRef.current?.select();
        }, 60);
        if (wasListening) dictation.start();
        return;
      }
      setDateText('');
      setScope('daily');
      onSaved(scope, periodKey, change, false);
    } catch (err) {
      console.error('[add writing] save failed', err);
      setError('השמירה נכשלה — בדוק את החיבור ונסה שוב. הטיוטה שמורה.');
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    dictation.stop();
    setConfirmDiscard(false);
    try {
      localStorage.removeItem(draftKey(uid));
    } catch {
      /* ignore */
    }
    resetWriting();
    setDateText('');
    setScope('daily');
    setFavorite(false);
    setSavedNote(null);
    requestAnimationFrame(() => dateRef.current?.focus());
  };

  // The "נשמר ✓" note goes once the next entry is under way.
  useEffect(() => {
    if (hasContent) setSavedNote(null);
  }, [hasContent]);

  // Esc closes (the draft stays), Ctrl/⌘+Enter = "שמור והבא".
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmDiscard) setConfirmDiscard(false);
        else if (!dictation.listening) close();
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void save(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Lock the page behind.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // A full-looking date that still doesn't parse (31/02/2020…) → amber.
  const dateBad = dateText.length >= 8 && !date;

  // One quiet line above the buttons: an error / "נשמר ✓" / "בודק…", else
  // the day the typed date means (+ the period it'll be filed under).
  const statusLine = error ? (
    <span className="text-red-400">{error}</span>
  ) : savedNote ? (
    <span className="text-forest-500 font-semibold">{savedNote}</span>
  ) : checking ? (
    <span className="inline-flex items-center gap-1 text-ink-300">
      <Loader2 size={12} className="animate-spin" /> בודק…
    </span>
  ) : date && periodKey ? (
    <>
      <span className="text-ink-300">
        {dayTitle(getPeriodKey('daily', date))} {date.getFullYear()}
      </span>
      {scope !== 'daily' && (
        <>
          <span className="text-ink-500"> · </span>
          <span className={`font-semibold ${K.text}`}>{periodLabel(scope, periodKey)}</span>
        </>
      )}
      {existing && <span className="text-ink-500"> · יתווסף בסוף הכתיבה הקיימת</span>}
    </>
  ) : dateBad ? (
    <span className="text-amber-500">התאריך לא תקין — יום/חודש/שנה</span>
  ) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/[0.12] backdrop-blur-md animate-modal-fade-in"
      onClick={close}
      role="dialog"
      aria-modal="true"
      aria-label="כתיבה חדשה"
    >
      <div
        className="relative flex flex-col w-full sm:max-w-3xl h-[calc(100dvh-var(--vision-kb,0px))] sm:h-[90vh] bg-surface-card sm:rounded-3xl shadow-2xl border border-surface-border/60 animate-modal-rise-in overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── Header — ONE aligned row: kind (right) · date (dead centre) ·
            ⭐ 🗑 ✕ (left). Equal side columns keep the date centred. ───── */}
        <header className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-3 px-2.5 sm:px-5 py-2.5 sm:py-3 border-b border-surface-border/60 shrink-0">
          <div className="flex items-center justify-start min-w-0">
            <KindMenu value={scope} onChange={setScope} />
          </div>

          <div className="flex items-center justify-center">
              <input
                ref={dateRef}
                value={dateText}
                onChange={(e) => setDateText(maskDate(e.target.value))}
                onFocus={(e) => e.target.select()}
                placeholder="28/11/2020"
                aria-label="תאריך"
                inputMode="numeric"
                dir="ltr"
                autoFocus
                className={`w-[7.5rem] h-9 rounded-xl bg-surface-base/60 border px-2 text-center text-[16px] font-semibold tabular-nums tracking-wide text-ink-100 placeholder:font-normal placeholder:text-ink-500 focus:outline-none transition-colors ${
                  dateBad ? 'border-amber-500/70' : 'border-surface-border focus:border-forest-700/60'
                }`}
              />
          </div>

          <div className="flex items-center justify-end gap-0.5">
            <IconBtn label={favorite ? 'לא מועדף' : 'שמור כמועדף'} onClick={() => setFavorite((f) => !f)}>
              <Star size={19} className={favorite ? 'fill-amber-400 text-amber-400' : 'text-ink-300'} />
            </IconBtn>
            <IconBtn
              label="מחק את הטיוטה"
              onClick={() => setConfirmDiscard(true)}
              disabled={!hasContent && !dateText}
              danger
            >
              <Trash2 size={18} />
            </IconBtn>
            <IconBtn label="סגור (הטיוטה נשמרת)" onClick={close}>
              <X size={20} />
            </IconBtn>
          </div>
        </header>

        {/* ── The writing ─────────────────────────────────────────────── */}
        <div dir="ltr" className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden vision-feed-scroll">
          {/* While reading aloud the grey placeholder steps aside, so the live
              words never land on top of it. */}
          <div
            dir="rtl"
            className={`vision-editor journal-write px-5 sm:px-12 py-5 ${
              dictation.listening || dictation.interim ? 'is-dictating' : ''
            }`}
          >
            {editor ? <EditorContent editor={editor} /> : null}
          </div>
        </div>

        {/* ── Bottom: hints · read aloud + save · toolbar ─────────────── */}
        <div className="shrink-0 px-2.5 sm:px-5 pt-2 pb-3 pb-safe flex flex-col gap-2 border-t border-surface-border/40">
          {statusLine && <p className="text-[12.5px] text-center truncate">{statusLine}</p>}

          {dictation.listening && (
            <p className="text-[12.5px] text-ink-500 text-center leading-relaxed">
              מקשיב… המילים נכתבות ישר בטקסט. "נקודה" בסוף משפט, "פסקה חדשה" לפסקה.
            </p>
          )}
          {dictation.error === 'not-allowed' && (
            <p className="text-[12.5px] text-red-400 text-center">
              הדפדפן חסם את המיקרופון — אשר גישה (בסמל המנעול ליד הכתובת) ונסה שוב.
            </p>
          )}
          {dictation.error === 'network' && (
            <p className="text-[12.5px] text-red-400 text-center">אין חיבור לשירות הדיבור — בדוק את האינטרנט.</p>
          )}

          {issues.length > 0 && (
            <div className="rounded-2xl border border-amber-400/35 bg-amber-400/[0.06]">
              <button
                type="button"
                onClick={() => setIssuesOpen((o) => !o)}
                className="w-full h-9 px-3 flex items-center gap-2 text-[13px] font-semibold text-ink-100"
              >
                <TriangleAlert size={15} className="text-amber-500" />
                כדאי לבדוק ({issues.length})
                <ChevronDown
                  size={15}
                  className={`mr-auto text-ink-300 transition-transform ${issuesOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {issuesOpen && (
                <div dir="ltr" className="max-h-36 overflow-y-auto vision-feed-scroll">
                  <div dir="rtl" className="px-3 pb-2.5 space-y-2">
                    {issues.map((s) => (
                      <div key={s.id} className="text-[13px]">
                        <button
                          type="button"
                          onClick={() => jumpTo(s.text)}
                          className="text-right text-ink-100 hover:underline leading-relaxed"
                          title="הראה בטקסט"
                        >
                          {s.text}
                        </button>
                        {s.reason && (
                          <span className={`mr-1.5 text-[12px] ${s.tone === 'flag' ? 'text-red-400' : 'text-amber-500'}`}>
                            — {s.reason}
                          </span>
                        )}
                        <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                          {s.suggestion && s.suggestion !== s.text && (
                            <MiniBtn onClick={() => replaceWith(s)}>
                              <Wand2 size={13} />
                              {s.suggestion}
                            </MiniBtn>
                          )}
                          <MiniBtn onClick={() => jumpTo(s.text)}>
                            <Check size={13} />
                            תקן
                          </MiniBtn>
                          <MiniBtn onClick={() => dismiss(s.id)}>
                            <CheckCheck size={13} />
                            זה בסדר
                          </MiniBtn>
                        </div>
                      </div>
                    ))}
                    {smartOff && (
                      <p className="text-[11.5px] text-ink-500">
                        בכתום: מה שמנוע ההקראה לא היה בטוח בו. לבדיקה מלאה — אחרי השמירה בקש מ-Claude בצ׳אט.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center gap-2">
            {dictation.supported && (
              <button
                type="button"
                onClick={() => (dictation.listening ? dictation.stop() : dictation.start())}
                aria-pressed={dictation.listening}
                className={`relative h-11 pl-4 pr-3.5 rounded-full flex items-center gap-2 whitespace-nowrap text-[14.5px] font-semibold transition-colors ${
                  dictation.listening
                    ? 'bg-red-500 text-white'
                    : 'bg-surface-raised text-ink-100 hover:bg-forest-700/15'
                }`}
              >
                {dictation.listening && (
                  <span className="absolute inset-0 rounded-full ring-4 ring-red-500/35 animate-ping pointer-events-none" />
                )}
                {dictation.listening ? (
                  <Square size={15} className="fill-current" />
                ) : (
                  <Mic size={18} className="text-forest-500" />
                )}
                {dictation.listening ? (
                  'עצור'
                ) : (
                  <>
                    הקרא<span className="hidden sm:inline"> בקול</span>
                  </>
                )}
              </button>
            )}
            <div className="flex-1" />
            <button
              type="button"
              onClick={() => void save(false)}
              disabled={!canSave}
              title="שמור וסגור"
              className="h-11 px-3 sm:px-4 rounded-full whitespace-nowrap text-[14px] font-medium text-ink-300 hover:text-ink-100 hover:bg-surface-raised disabled:opacity-40 disabled:hover:bg-transparent transition-colors"
            >
              שמור<span className="hidden sm:inline"> וסגור</span>
            </button>
            <button
              type="button"
              onClick={() => void save(true)}
              disabled={!canSave}
              title="שומר ומשאיר את החלון פתוח לכתיבה הבאה (Ctrl+Enter)"
              className="h-11 pr-5 pl-3.5 rounded-full whitespace-nowrap bg-forest-700 text-on-accent text-[15px] font-semibold flex items-center gap-1.5 shadow-md shadow-forest-900/20 hover:bg-forest-600 disabled:opacity-40 disabled:shadow-none transition-colors"
            >
              {saving ? <Loader2 size={17} className="animate-spin" /> : null}
              שמור והבא
              {!saving && <ChevronLeft size={18} />}
            </button>
          </div>

          {editor && (
            <div className="journal-toolbar">
              <VisionToolbar
                editor={editor}
                onPickImage={uploadAndInsert}
                uploadingCount={uploadingCount}
                canUpload
                fitWidth={false}
                popoverPlacement="up"
              />
            </div>
          )}
        </div>

        {confirmDiscard && (
          <div
            className="absolute inset-0 z-10 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-[2px] animate-modal-fade-in"
            onClick={() => setConfirmDiscard(false)}
          >
            <div
              role="alertdialog"
              aria-modal="true"
              aria-label="מחיקת הטיוטה"
              className="w-full sm:max-w-sm m-0 sm:m-4 rounded-t-3xl sm:rounded-3xl bg-surface-card border border-surface-border p-5 shadow-2xl animate-modal-rise-in pb-safe"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-[16px] font-bold text-ink-100">למחוק את מה שכתבת כאן?</h3>
              <p className="mt-1 text-[13px] text-ink-300 leading-relaxed">
                הטיוטה עוד לא נשמרה ביומן — אחרי המחיקה אי אפשר להחזיר אותה.
              </p>
              <div className="mt-5 flex items-center gap-2">
                <button
                  type="button"
                  autoFocus
                  onClick={() => setConfirmDiscard(false)}
                  className="flex-1 h-11 rounded-full bg-surface-raised text-[14px] font-medium text-ink-100 hover:bg-surface-border/70 transition-colors"
                >
                  ביטול
                </button>
                <button
                  type="button"
                  onClick={discard}
                  className="flex-1 h-11 rounded-full bg-red-500 text-[14px] font-semibold text-white hover:bg-red-600 transition-colors"
                >
                  מחק טיוטה
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** The kind dropdown beside the date — יומי · journaling by default. */
function KindMenu({ value, onChange }: { value: VisionScope; onChange: (k: VisionScope) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation(); // close the menu, not the whole popup
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const K = KIND_META[value];
  const I = K.icon;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="סוג הכתיבה"
        className={`h-9 pr-2.5 pl-2 rounded-xl border border-transparent hover:border-surface-border flex items-center gap-1.5 text-[14px] font-semibold transition-colors ${K.bg} ${K.text}`}
      >
        <I size={16} />
        <span className="sm:hidden">{SHORT_KIND[value]}</span>
        <span className="hidden sm:inline">{K.label}</span>
        <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div
          role="listbox"
          className="absolute top-full right-0 mt-1.5 z-40 w-56 rounded-2xl border border-surface-border bg-surface-card shadow-2xl shadow-black/40 p-1.5 animate-modal-fade-in"
        >
          {KINDS.map((k) => {
            const M = KIND_META[k];
            const MI = M.icon;
            const on = k === value;
            return (
              <button
                key={k}
                type="button"
                role="option"
                aria-selected={on}
                onClick={() => {
                  onChange(k);
                  setOpen(false);
                }}
                className={`w-full h-10 px-3 rounded-xl flex items-center gap-2.5 text-[14px] text-ink-100 transition-colors ${
                  on ? 'bg-forest-700/15' : 'hover:bg-surface-raised'
                }`}
              >
                <MI size={16} className={M.text} />
                <span className="flex-1 text-right">{M.label}</span>
                <Check size={15} className={on ? 'text-forest-500' : 'invisible'} />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function IconBtn({
  label,
  onClick,
  danger,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors disabled:opacity-30 disabled:pointer-events-none ${
        danger
          ? 'text-ink-300 hover:text-red-400 hover:bg-red-500/10'
          : 'text-ink-300 hover:text-ink-100 hover:bg-surface-raised'
      }`}
    >
      {children}
    </button>
  );
}

function MiniBtn({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-7 px-2.5 rounded-full bg-surface-card border border-surface-border text-[12px] text-ink-100 flex items-center gap-1 hover:border-forest-700/50 transition-colors"
    >
      {children}
    </button>
  );
}
