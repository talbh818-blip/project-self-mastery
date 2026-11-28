// ============================================================================
// AddWritingSheet — "הוסף כתיבה": bring writing from ANY date into the journal
// (the goal: move every old notebook in, comfortably, mostly by voice).
// ----------------------------------------------------------------------------
//   • Date: type it the quick way — "28 11 2020", "28.11.20", "28/11", or tap
//     היום / אתמול. The parsed date is shown right away (or what's wrong).
//   • Kind: יומי · journaling (default) / חזון שבועי / חודשי / שנתי — and the
//     exact period it will be filed under ("שבוע 22–28 בנובמבר 2020").
//   • Text: type, or press the mic and read the notebook aloud (Hebrew, live).
//     Spoken "נקודה" / "פסקה חדשה" become punctuation / breaks.
//   • Live check: every dictated sentence is checked (Claude, via
//     api/check-text); a sentence that looks mis-heard turns RED inside the
//     text, with the reason and a suggested fix, so it's fixed on the spot.
//     Words the recognizer itself wasn't sure about turn amber. Fix by typing,
//     "החלף בהצעה", re-reading it, or "זה בסדר".
//   • Photos: attach pages / pictures (stored like vision images).
//   • A draft is saved continuously on this device — closing loses nothing.
//   • Writing on a date that already has an entry is ADDED at its end.
// ============================================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCheck,
  Loader2,
  Mic,
  MicOff,
  ScanSearch,
  Sparkles,
  TriangleAlert,
  Wand2,
  X,
} from 'lucide-react';
import type { VisionScope } from '../vision/period';
import { getPeriodKey } from '../vision/period';
import { isVisionContentEmpty } from '../vision/content';
import { upsertVisionEntry } from '../vision/mutations';
import { uploadVisionImage } from '../vision/storage';
import { VisionImageStatic } from '../vision/VisionImageStatic';
import { dayTitle, HEB_MONTHS, imagePaths, weekTitle, type JournalRow } from './timeline';
import { KIND_META } from './JournalCard';
import { HighlightTextarea, type HighlightTextareaHandle, type TextMark } from './HighlightTextarea';
import { useDictation } from './dictation';
import { checkSentences, smartCheckAvailable } from './sentenceCheck';
import { logActivitySoft } from './activity';

const KINDS: VisionScope[] = ['daily', 'weekly', 'monthly', 'yearly'];

type Img = { path: string; width: number; height: number };
type Draft = { dateText: string; scope: VisionScope; text: string; images: Img[] };
type Tone = 'pending' | 'ok' | 'unsure' | 'flag';
type Sentence = {
  id: string;
  text: string;
  tone: Tone;
  reason: string;
  suggestion: string;
  dismissed: boolean;
};

const draftKey = (uid: string) => `journal-add-draft:v1:${uid}`;

// ─── Date parsing ──────────────────────────────────────────────────────────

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

function periodLabel(scope: VisionScope, key: string): string {
  if (scope === 'yearly') return key;
  if (scope === 'monthly') {
    const [y, m] = key.split('-').map(Number);
    return `${HEB_MONTHS[m - 1]} ${y}`;
  }
  const y = key.slice(0, 4);
  return scope === 'weekly' ? `${weekTitle(key)} ${y}` : `${dayTitle(key)} ${y}`;
}

// ─── Text ↔ document ───────────────────────────────────────────────────────

function textToBlocks(text: string): unknown[] {
  const lines = text.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '').split('\n');
  return lines.map((line) =>
    line.trim()
      ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
      : { type: 'paragraph' },
  );
}

/** Split typed / pasted text into sentences worth checking. */
function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.replace(/[.,!?:\s]/g, '').length >= 4);
}

let seq = 0;
const newId = () => `s${Date.now().toString(36)}${(seq++).toString(36)}`;

// ─── Component ─────────────────────────────────────────────────────────────

export function AddWritingSheet({
  open,
  uid,
  rows,
  onClose,
  onSaved,
}: {
  open: boolean;
  uid: string;
  rows: JournalRow[];
  onClose: () => void;
  onSaved: (scope: VisionScope, periodKey: string) => void;
}) {
  const [dateText, setDateText] = useState('');
  const [scope, setScope] = useState<VisionScope>('daily');
  const [text, setText] = useState('');
  const [images, setImages] = useState<Img[]>([]);
  const [uploading, setUploading] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentences, setSentences] = useState<Sentence[]>([]);
  const [checking, setChecking] = useState(false);
  const [smartOff, setSmartOff] = useState(false);
  const boxRef = useRef<HighlightTextareaHandle>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const loadedRef = useRef(false);
  const textRef = useRef(text);
  textRef.current = text;

  // ── Draft: restore on open, save on every change ──────────────────────
  useEffect(() => {
    if (!open) {
      loadedRef.current = false;
      return;
    }
    try {
      const raw = localStorage.getItem(draftKey(uid));
      if (raw) {
        const d = JSON.parse(raw) as Partial<Draft>;
        setDateText(d.dateText ?? '');
        setScope(d.scope ?? 'daily');
        setText(d.text ?? '');
        setImages(Array.isArray(d.images) ? d.images : []);
      }
    } catch {
      /* ignore a broken draft */
    }
    loadedRef.current = true;
  }, [open, uid]);

  useEffect(() => {
    if (!open || !loadedRef.current) return;
    const t = window.setTimeout(() => {
      try {
        if (!dateText && !text && images.length === 0) localStorage.removeItem(draftKey(uid));
        else localStorage.setItem(draftKey(uid), JSON.stringify({ dateText, scope, text, images }));
      } catch {
        /* storage full / blocked — the draft is best-effort */
      }
    }, 400);
    return () => window.clearTimeout(t);
  }, [open, uid, dateText, scope, text, images]);

  // ── Sentence checking (batched) ───────────────────────────────────────
  const queue = useRef<Sentence[]>([]);
  const flushTimer = useRef<number | null>(null);

  const flush = useCallback(async () => {
    flushTimer.current = null;
    const batch = queue.current.splice(0, 12);
    if (batch.length === 0) return;
    setChecking(true);
    const results = await checkSentences(
      batch.map((s) => ({ id: s.id, text: s.text })),
      textRef.current.slice(-1200),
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
        // Claude's judgement beats the recognizer's own confidence score.
        return r.flagged
          ? { ...s, tone: 'flag', reason: r.reason, suggestion: r.suggestion }
          : { ...s, tone: 'ok', reason: '' };
      }),
    );
    if (queue.current.length) void flush();
  }, []);

  const enqueue = useCallback(
    (items: Sentence[]) => {
      if (items.length === 0) return;
      queue.current.push(...items);
      if (flushTimer.current !== null) window.clearTimeout(flushTimer.current);
      flushTimer.current = window.setTimeout(() => void flush(), queue.current.length >= 4 ? 0 : 1200);
    },
    [flush],
  );

  // ── Dictation ─────────────────────────────────────────────────────────
  const onFinal = useCallback(
    (chunk: string, confidence: number) => {
      const ta = boxRef.current?.textarea();
      const cur = textRef.current;
      const at = ta && document.activeElement === ta ? ta.selectionEnd : cur.length;
      const before = cur.slice(0, at);
      const after = cur.slice(at);
      const glue = before && !/[\s\n]$/.test(before) && !/^[.,!?:\n]/.test(chunk) ? ' ' : '';
      const next = before + glue + chunk + (after && !/^[\s\n]/.test(after) ? ' ' : '') + after;
      setText(next);
      // Keep the caret right after the inserted words.
      const caret = (before + glue + chunk).length;
      requestAnimationFrame(() => {
        const t = boxRef.current?.textarea();
        if (t && document.activeElement === t) t.setSelectionRange(caret, caret);
      });
      const clean = chunk.replace(/\n/g, ' ').trim();
      if (clean.replace(/[.,!?:\s]/g, '').length < 2) return;
      const s: Sentence = {
        id: newId(),
        text: clean.replace(/[.,!?:]+$/, ''),
        tone: confidence > 0 && confidence < 0.6 ? 'unsure' : 'pending',
        reason: confidence > 0 && confidence < 0.6 ? 'הזיהוי לא היה בטוח במשפט הזה' : '',
        suggestion: '',
        dismissed: false,
      };
      setSentences((l) => [...l, s]);
      enqueue([s]);
    },
    [enqueue],
  );
  const dictation = useDictation(onFinal);

  const checkAll = () => {
    const known = new Set(sentences.map((s) => s.text));
    const fresh = splitSentences(text)
      .map((t) => t.replace(/[.,!?:]+$/, ''))
      .filter((t) => !known.has(t))
      .map<Sentence>((t) => ({ id: newId(), text: t, tone: 'pending', reason: '', suggestion: '', dismissed: false }));
    setSentences((l) => [...l, ...fresh]);
    enqueue(fresh);
  };

  // ── Derived ───────────────────────────────────────────────────────────
  const date = useMemo(() => parseDateInput(dateText), [dateText]);
  const periodKey = date ? getPeriodKey(scope, date) : null;
  const existing = useMemo(() => {
    if (!periodKey) return null;
    const r = rows.find((x) => x.scope === scope && x.period_key === periodKey);
    if (!r) return null;
    const has = !isVisionContentEmpty(r.content) || imagePaths(r.content).length > 0;
    return has ? r : null;
  }, [rows, scope, periodKey]);

  const issues = sentences.filter(
    (s) => (s.tone === 'flag' || s.tone === 'unsure') && !s.dismissed && text.includes(s.text),
  );
  const marks: TextMark[] = issues.map((s) => ({ text: s.text, tone: s.tone === 'flag' ? 'flag' : 'unsure' }));

  const canSave = !!periodKey && (text.trim().length > 0 || images.length > 0) && !saving && uploading === 0;

  // ── Actions ───────────────────────────────────────────────────────────
  const close = () => {
    dictation.stop();
    onClose();
  };

  const save = async () => {
    if (!canSave || !periodKey) return;
    dictation.stop();
    setSaving(true);
    setError(null);
    try {
      const blocks = [
        ...textToBlocks(text),
        ...images.map((im) => ({
          type: 'visionImage',
          attrs: { path: im.path, width: im.width || null, height: im.height || null },
        })),
      ];
      const prev = existing?.content as { content?: unknown[] } | undefined;
      const content = {
        type: 'doc',
        content: prev?.content?.length ? [...prev.content, { type: 'paragraph' }, ...blocks] : blocks,
      };
      await upsertVisionEntry(uid, scope, periodKey, content);
      logActivitySoft({ action: 'added', scope, periodKey, title: periodLabel(scope, periodKey) });
      try {
        localStorage.removeItem(draftKey(uid));
      } catch {
        /* ignore */
      }
      setText('');
      setImages([]);
      setSentences([]);
      setDateText('');
      onSaved(scope, periodKey);
    } catch (err) {
      console.error('[add writing] save failed', err);
      setError('השמירה נכשלה — בדוק את החיבור ונסה שוב. הטיוטה נשמרה.');
    } finally {
      setSaving(false);
    }
  };

  const addImages = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
    setUploading((n) => n + list.length);
    for (const f of list) {
      try {
        const up = await uploadVisionImage(uid, f);
        setImages((im) => [...im, { path: up.path, width: up.width, height: up.height }]);
      } catch (err) {
        console.error('[add writing] upload failed', err);
        setError('העלאת תמונה נכשלה');
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  const replaceFirst = (find: string, rep: string) => {
    const at = text.indexOf(find);
    if (at < 0) return;
    setText(text.slice(0, at) + rep + text.slice(at + find.length));
  };

  // Esc closes, Ctrl/⌘+Enter saves.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !dictation.listening) close();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void save();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Lock the page behind.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;

  const K = KIND_META[scope];

  return (
    <div className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center bg-black/70 backdrop-blur-sm animate-modal-fade-in">
      <div className="relative flex flex-col w-full sm:max-w-2xl h-full sm:h-[92vh] bg-surface-card sm:rounded-3xl shadow-2xl animate-modal-rise-in overflow-hidden">
        {/* Header */}
        <header className="flex items-center gap-3 px-5 pt-4 pb-3 border-b border-surface-border/60 shrink-0">
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-bold text-ink-100">הוסף כתיבה</h2>
            <p className="text-[11.5px] text-ink-300">מכל תאריך — הקלדה או הקראה בקול</p>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="סגור (הטיוטה נשמרת)"
            title="סגור (הטיוטה נשמרת)"
            className="w-9 h-9 rounded-full flex items-center justify-center text-ink-300 hover:text-ink-100 hover:bg-surface-raised transition-colors"
          >
            <X size={20} />
          </button>
        </header>

        {/* Body */}
        <div data-scroll-root dir="ltr" className="flex-1 overflow-y-auto vision-feed-scroll">
          <div dir="rtl" className="px-5 py-4 space-y-4">
            {/* Date */}
            <section>
              <label className="block text-[12.5px] font-semibold text-ink-300 mb-1.5">תאריך</label>
              <div className="flex items-center gap-2">
                <input
                  value={dateText}
                  onChange={(e) => setDateText(e.target.value)}
                  inputMode="numeric"
                  placeholder="למשל 28 11 2020"
                  autoFocus
                  className="flex-1 h-12 rounded-2xl bg-surface-base/60 border border-surface-border px-4 text-[16px] text-ink-100 tabular-nums placeholder:text-ink-500 focus:outline-none focus:border-forest-700/60"
                />
                {['היום', 'אתמול'].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setDateText(q)}
                    className="h-12 px-3.5 rounded-2xl bg-surface-raised text-[13px] text-ink-100 hover:bg-surface-border/70 transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>
              <p className={`mt-1.5 text-[12.5px] min-h-[1.2em] ${date ? 'text-forest-500' : 'text-amber-500'}`}>
                {date
                  ? `✓ ${dayTitle(getPeriodKey('daily', date))} ${date.getFullYear()}`
                  : dateText.trim()
                    ? 'לא הבנתי את התאריך — כתוב יום חודש שנה, למשל 28 11 2020'
                    : ''}
              </p>
            </section>

            {/* Kind */}
            <section>
              <label className="block text-[12.5px] font-semibold text-ink-300 mb-1.5">סוג</label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {KINDS.map((k) => {
                  const M = KIND_META[k];
                  const I = M.icon;
                  const on = k === scope;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setScope(k)}
                      aria-pressed={on}
                      className={`h-12 rounded-2xl border text-[13px] font-medium flex items-center justify-center gap-1.5 transition-colors ${
                        on
                          ? `${M.bg} ${M.text} border-current`
                          : 'border-surface-border text-ink-300 hover:text-ink-100 hover:bg-surface-raised'
                      }`}
                    >
                      <I size={15} />
                      {M.label}
                    </button>
                  );
                })}
              </div>
              {periodKey && (
                <div className={`mt-2 rounded-xl px-3.5 py-2 text-[12.5px] ${K.bg}`}>
                  <span className="text-ink-300">יישמר תחת: </span>
                  <span className={`font-semibold ${K.text}`}>{periodLabel(scope, periodKey)}</span>
                  {existing && (
                    <div className="text-ink-300 mt-0.5">כבר יש כתיבה כאן — מה שתוסיף יתווסף בסופה.</div>
                  )}
                </div>
              )}
            </section>

            {/* Dictation bar */}
            <section className="flex items-center gap-3 flex-wrap">
              {dictation.supported ? (
                <button
                  type="button"
                  onClick={() => (dictation.listening ? dictation.stop() : dictation.start())}
                  className={`relative h-14 pl-6 pr-5 rounded-full flex items-center gap-2.5 text-[15px] font-semibold transition-colors ${
                    dictation.listening
                      ? 'bg-red-500 text-white'
                      : 'bg-forest-700 text-on-accent hover:bg-forest-600'
                  }`}
                >
                  {dictation.listening && (
                    <span className="absolute inset-0 rounded-full ring-4 ring-red-500/40 animate-ping" />
                  )}
                  {dictation.listening ? <MicOff size={20} /> : <Mic size={20} />}
                  {dictation.listening ? 'עצור הקראה' : 'הקרא בקול'}
                </button>
              ) : (
                <p className="text-[12.5px] text-amber-500">
                  הקראה בקול עובדת בדפדפן Chrome או Edge במחשב.
                </p>
              )}
              <button
                type="button"
                onClick={checkAll}
                disabled={!text.trim()}
                className="h-11 px-4 rounded-full bg-surface-raised text-[13px] text-ink-100 flex items-center gap-1.5 hover:bg-surface-border/70 disabled:opacity-40 transition-colors"
              >
                <ScanSearch size={16} />
                בדוק את הטקסט
              </button>
              {checking && (
                <span className="text-[12px] text-ink-300 flex items-center gap-1.5">
                  <Loader2 size={14} className="animate-spin" />
                  בודק…
                </span>
              )}
            </section>
            {dictation.listening && (
              <p className="-mt-2 text-[12px] text-ink-300">
                מקשיב… קרא בקצב רגיל. בסוף משפט אפשר לומר "נקודה", ולפסקה חדשה "פסקה חדשה".
              </p>
            )}
            {dictation.error === 'not-allowed' && (
              <p className="-mt-2 text-[12.5px] text-red-400">
                הדפדפן חסם את המיקרופון — אשר גישה למיקרופון (בסמל המנעול ליד הכתובת) ונסה שוב.
              </p>
            )}
            {dictation.error === 'network' && (
              <p className="-mt-2 text-[12.5px] text-red-400">אין חיבור לשירות הדיבור — בדוק את האינטרנט.</p>
            )}

            {/* Text */}
            <section>
              <HighlightTextarea
                ref={boxRef}
                value={text}
                onChange={setText}
                marks={marks}
                placeholder="כתוב כאן, או לחץ על ״הקרא בקול״ והקרא מהמחברת…"
              />
              {dictation.interim && (
                <p className="mt-2 text-[14px] text-ink-500 italic leading-relaxed">{dictation.interim}…</p>
              )}
              {smartOff && (
                <p className="mt-2 text-[11.5px] text-ink-500 flex items-center gap-1.5">
                  <Sparkles size={12} />
                  בכתום: מה שמנוע ההקראה לא היה בטוח בו. לבדיקה מלאה — אחרי השמירה בקש מ-Claude בצ׳אט לעבור על מה שהוספת.
                </p>
              )}
            </section>

            {/* Issues */}
            {issues.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-[12.5px] font-semibold text-ink-300 flex items-center gap-1.5">
                  <TriangleAlert size={14} className="text-red-400" />
                  כדאי לבדוק ({issues.length})
                </h3>
                {issues.map((s) => (
                  <div
                    key={s.id}
                    className={`rounded-2xl border px-3.5 py-3 ${
                      s.tone === 'flag' ? 'border-red-500/40 bg-red-500/[0.07]' : 'border-amber-400/40 bg-amber-400/[0.06]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => boxRef.current?.selectText(s.text)}
                      className="text-right text-[14px] text-ink-100 leading-relaxed hover:underline"
                      title="סמן בטקסט"
                    >
                      {s.text}
                    </button>
                    {s.reason && (
                      <div className={`mt-1 text-[12px] ${s.tone === 'flag' ? 'text-red-400' : 'text-amber-500'}`}>
                        {s.reason}
                      </div>
                    )}
                    {s.suggestion && s.suggestion !== s.text && (
                      <div className="mt-1.5 text-[13px] text-ink-300">
                        הצעה: <span className="text-forest-500">{s.suggestion}</span>
                      </div>
                    )}
                    <div className="mt-2 flex items-center gap-2 flex-wrap">
                      {s.suggestion && s.suggestion !== s.text && (
                        <IssueBtn
                          onClick={() => {
                            replaceFirst(s.text, s.suggestion);
                            setSentences((l) => l.map((x) => (x.id === s.id ? { ...x, dismissed: true } : x)));
                          }}
                        >
                          <Wand2 size={14} />
                          החלף בהצעה
                        </IssueBtn>
                      )}
                      <IssueBtn onClick={() => boxRef.current?.selectText(s.text)}>
                        <Check size={14} />
                        סמן לתיקון
                      </IssueBtn>
                      <IssueBtn
                        onClick={() =>
                          setSentences((l) => l.map((x) => (x.id === s.id ? { ...x, dismissed: true } : x)))
                        }
                      >
                        <CheckCheck size={14} />
                        זה בסדר
                      </IssueBtn>
                    </div>
                  </div>
                ))}
              </section>
            )}

            {/* Photos */}
            <section>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  void addImages(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="h-11 px-4 rounded-full bg-surface-raised text-[13px] text-ink-100 flex items-center gap-1.5 hover:bg-surface-border/70 transition-colors"
              >
                <Camera size={16} />
                הוסף תמונות
                {uploading > 0 && <Loader2 size={14} className="animate-spin" />}
              </button>
              {images.length > 0 && (
                <div className="mt-3 grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {images.map((im) => (
                    <div key={im.path} className="relative">
                      <VisionImageStatic path={im.path} className="w-full aspect-square object-cover rounded-xl" />
                      <button
                        type="button"
                        onClick={() => setImages((l) => l.filter((x) => x.path !== im.path))}
                        aria-label="הסר תמונה"
                        className="absolute top-1 left-1 w-7 h-7 rounded-full bg-black/55 text-white flex items-center justify-center hover:bg-black/75"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Footer */}
        <footer className="shrink-0 border-t border-surface-border/60 px-5 py-3 pb-safe flex items-center gap-3">
          <p className="flex-1 text-[11.5px] text-ink-500">
            {error ? <span className="text-red-400">{error}</span> : 'הטיוטה נשמרת אוטומטית במכשיר הזה'}
          </p>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!canSave}
            className="h-12 px-7 rounded-full bg-forest-700 text-on-accent text-[15px] font-semibold flex items-center gap-2 hover:bg-forest-600 disabled:opacity-40 transition-colors"
          >
            {saving ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} />}
            שמור ביומן
          </button>
        </footer>
      </div>
    </div>
  );
}

function IssueBtn({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-8 px-3 rounded-full bg-surface-raised text-[12px] text-ink-100 flex items-center gap-1.5 hover:bg-surface-border/70 transition-colors"
    >
      {children}
    </button>
  );
}
