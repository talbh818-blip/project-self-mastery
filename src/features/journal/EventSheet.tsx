// ============================================================================
// EventSheet — "+ אירוע": add (or edit) an event in the journal.
// ----------------------------------------------------------------------------
// An event marks a period of life ("תחילת קורס X"). Same popup look as
// "+ כתיבה" (a card over the blurred journal):
//   • A name, a date (the same plain digits-only date box — `maskDate`), a
//     colour from the habits palette (HABIT_COLORS — owner's call: "the app's
//     colours, like the habit picker"), a few photos and an optional note.
//   • Photos three ways: paste (Ctrl+V anywhere in the window), drag & drop
//     onto the window, or "בחר תמונות" (file picker, several at once). Each
//     uploads right away (resized, private bucket); ✕ removes one.
//   • Close with unsaved changes → asks first. Photos uploaded here and never
//     saved are removed again.
// ============================================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Flag, ImagePlus, Loader2, Trash2, X } from 'lucide-react';
import { HABIT_COLORS } from '../habits/types';
import { removeVisionImages, uploadVisionImage } from '../vision/storage';
import { VisionImageStatic } from '../vision/VisionImageStatic';
import { useKeyboardTracking } from '../vision/useKeyboardTracking';
import { maskDate, parseDateInput } from './AddWritingSheet';
import { dayTitle } from './timeline';
import {
  DEFAULT_EVENT_COLOR,
  parseEventDate,
  saveJournalEvent,
  toDateKey,
  type EventImage,
  type JournalEvent,
} from './events';

/** Plenty for "5 to 10, sometimes more". */
const MAX_PICS = 40;

type Pic = {
  key: string;
  /** Storage path once uploaded. */
  path?: string;
  /** Local preview while (and after) uploading from this device. */
  local?: string;
  w: number;
  h: number;
  status: 'up' | 'ok' | 'err';
};

type Props = {
  open: boolean;
  uid: string;
  /** null → a new event. */
  event: JournalEvent | null;
  onClose: () => void;
  onSaved: (saved: JournalEvent, before: JournalEvent | null) => void;
  onDelete: (ev: JournalEvent) => void;
};

export function EventSheet(props: Props) {
  // Mounted only while open → every opening starts fresh from `event`.
  return props.open ? <EventPopup {...props} /> : null;
}

function keyToText(key: string): string {
  const p = parseEventDate(key);
  return p ? `${String(p.d).padStart(2, '0')}/${String(p.m + 1).padStart(2, '0')}/${p.y}` : '';
}

let seq = 0;
const newKey = () => `pic-${Date.now()}-${seq++}`;

/** Image files from a paste / drop. */
function imageFiles(list: DataTransferItemList | FileList | null | undefined): File[] {
  if (!list) return [];
  const out: File[] = [];
  for (const x of Array.from(list as ArrayLike<DataTransferItem | File>)) {
    const f = x instanceof File ? x : x.kind === 'file' ? x.getAsFile() : null;
    if (f && f.type.startsWith('image/')) out.push(f);
  }
  return out;
}

function EventPopup({ uid, event, onClose, onSaved, onDelete }: Props) {
  const init = useMemo(
    () => ({
      title: event?.title ?? '',
      dateText: event ? keyToText(event.event_date) : '',
      color: event?.color ?? DEFAULT_EVENT_COLOR,
      note: event?.note ?? '',
      pics: (event?.images ?? []).map<Pic>((im) => ({ key: im.path, path: im.path, w: im.w, h: im.h, status: 'ok' })),
    }),
    [event],
  );
  const [title, setTitle] = useState(init.title);
  const [dateText, setDateText] = useState(init.dateText);
  const [color, setColor] = useState(init.color);
  const [note, setNote] = useState(init.note);
  const [pics, setPics] = useState<Pic[]>(init.pics);
  const [dragOver, setDragOver] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'discard' | 'delete' | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  /** Paths uploaded in this window — removed again unless saved. */
  const uploaded = useRef<string[]>([]);
  const saved = useRef(false);

  useKeyboardTracking();

  const date = useMemo(() => parseDateInput(dateText), [dateText]);
  const dateBad = dateText.length >= 8 && !date;
  const uploading = pics.filter((p) => p.status === 'up').length;
  const ready = pics.filter((p) => p.status === 'ok' && p.path);
  const canSave = !!title.trim() && !!date && uploading === 0 && !saving;

  const dirty =
    title !== init.title ||
    dateText !== init.dateText ||
    color !== init.color ||
    note !== init.note ||
    pics.map((p) => p.path ?? p.key).join('|') !== init.pics.map((p) => p.path).join('|');

  // ── Photos ────────────────────────────────────────────────────────────
  const picsRef = useRef(pics);
  picsRef.current = pics;
  const addFiles = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      setError(null);
      const cur = picsRef.current;
      const room = MAX_PICS - cur.length;
      if (room <= 0) {
        setError(`אפשר עד ${MAX_PICS} תמונות באירוע`);
        return;
      }
      const take = files.slice(0, room);
      if (files.length > room) setError(`נוספו ${room} — אפשר עד ${MAX_PICS} תמונות באירוע`);
      const fresh = take.map<Pic>((f) => ({
        key: newKey(),
        local: URL.createObjectURL(f),
        w: 0,
        h: 0,
        status: 'up',
      }));
      // A second paste before the re-render must see these too.
      picsRef.current = [...cur, ...fresh];
      setPics((ps) => [...ps, ...fresh]);
      fresh.forEach((pic, i) => {
        uploadVisionImage(uid, take[i])
          .then((r) => {
            uploaded.current.push(r.path);
            setPics((ps) =>
              ps.map((p) =>
                p.key === pic.key ? { ...p, path: r.path, w: r.width, h: r.height, status: 'ok' } : p,
              ),
            );
          })
          .catch((err) => {
            console.error('[event] upload failed', err);
            setPics((ps) => ps.map((p) => (p.key === pic.key ? { ...p, status: 'err' } : p)));
          });
      });
    },
    [uid],
  );

  const removePic = (key: string) => setPics((ps) => ps.filter((p) => p.key !== key));

  // Paste an image anywhere in the window (text still pastes as usual).
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = imageFiles(e.clipboardData?.items);
      if (files.length === 0) return;
      e.preventDefault();
      addFiles(files);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [addFiles]);

  // Local previews are released when the window goes away; photos uploaded
  // here and never saved are deleted again.
  useEffect(
    () => () => {
      for (const p of picsRef.current) if (p.local) URL.revokeObjectURL(p.local);
      if (!saved.current) void removeVisionImages(uploaded.current);
    },
    [],
  );

  // ── Close / save / delete ─────────────────────────────────────────────
  const close = () => {
    if (dirty && !saved.current) setConfirm('discard');
    else onClose();
  };

  const save = async () => {
    if (!canSave || !date) return;
    setSaving(true);
    setError(null);
    try {
      const images: EventImage[] = ready.map((p) => ({ path: p.path as string, w: p.w, h: p.h }));
      const row = await saveJournalEvent(
        uid,
        { title, event_date: toDateKey(date), color, note, images },
        event?.id,
      );
      saved.current = true;
      // Uploaded here but removed before saving → never used anywhere.
      const keep = new Set(images.map((i) => i.path));
      void removeVisionImages(uploaded.current.filter((p) => !keep.has(p)));
      onSaved(row, event);
    } catch (err) {
      console.error('[event] save failed', err);
      setError('השמירה נכשלה — בדוק את החיבור ונסה שוב');
      setSaving(false);
    }
  };

  // Esc closes (asks if there are changes), Ctrl/⌘+Enter saves.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirm) setConfirm(null);
        else close();
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void save();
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

  // ── Drag & drop (the whole window is the drop target) ─────────────────
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  const dnd = {
    onDragEnter: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current++;
      setDragOver(true);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragOver(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDragOver(false);
      addFiles(imageFiles(e.dataTransfer.files));
    },
  };

  const statusLine = error ? (
    <span className="text-red-400">{error}</span>
  ) : uploading > 0 ? (
    <span className="inline-flex items-center gap-1.5 text-ink-300">
      <Loader2 size={13} className="animate-spin" />
      {uploading === 1 ? 'מעלה תמונה…' : `מעלה ${uploading} תמונות…`}
    </span>
  ) : !title.trim() && (dateText || pics.length) ? (
    <span className="text-ink-500">חסר שם לאירוע</span>
  ) : title.trim() && !date && !dateBad ? (
    <span className="text-ink-500">חסר תאריך</span>
  ) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/[0.12] backdrop-blur-md animate-modal-fade-in"
      onClick={close}
      {...dnd}
      role="dialog"
      aria-modal="true"
      aria-label={event ? 'עריכת אירוע' : 'אירוע חדש'}
    >
      <div
        className="relative flex flex-col w-full sm:max-w-xl h-[calc(100dvh-var(--vision-kb,0px))] sm:h-auto sm:max-h-[90vh] bg-surface-card sm:rounded-3xl shadow-2xl border border-surface-border/60 animate-modal-rise-in overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── Header ─────────────────────────────────────────────────── */}
        <header className="flex items-center gap-2 px-4 sm:px-5 py-3 border-b border-surface-border/60 shrink-0">
          <span
            className="w-9 h-9 shrink-0 rounded-xl flex items-center justify-center transition-colors"
            style={{ backgroundColor: `color-mix(in srgb, ${color} 22%, transparent)`, color }}
          >
            <Flag size={18} strokeWidth={2.2} />
          </span>
          <h2 className="flex-1 text-[17px] font-bold text-ink-100">{event ? 'עריכת אירוע' : 'אירוע חדש'}</h2>
          {event && (
            <button
              type="button"
              onClick={() => setConfirm('delete')}
              aria-label="מחק את האירוע"
              title="מחק את האירוע"
              className="w-9 h-9 rounded-full flex items-center justify-center text-ink-300 hover:text-red-400 hover:bg-red-500/10 transition-colors"
            >
              <Trash2 size={18} />
            </button>
          )}
          <button
            type="button"
            onClick={close}
            aria-label="סגור"
            title="סגור"
            className="w-9 h-9 rounded-full flex items-center justify-center text-ink-300 hover:text-ink-100 hover:bg-surface-raised transition-colors"
          >
            <X size={20} />
          </button>
        </header>

        {/* ── Body ───────────────────────────────────────────────────── */}
        <div dir="ltr" className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden vision-feed-scroll">
          <div dir="rtl" className="px-4 sm:px-6 py-4 space-y-5">
            {/* Name */}
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="שם האירוע — למשל: תחילת קורס צילום"
              aria-label="שם האירוע"
              maxLength={200}
              autoFocus={!event}
              className="w-full h-12 bg-transparent border-b-2 border-surface-border text-[20px] font-bold text-ink-100 placeholder:text-[17px] placeholder:font-medium placeholder:text-ink-500 focus:outline-none transition-colors"
              style={title ? { borderColor: color } : undefined}
            />

            {/* Date */}
            <section>
              <Label>תאריך</Label>
              <div className="flex items-center gap-3 flex-wrap">
                <input
                  value={dateText}
                  onChange={(e) => setDateText(maskDate(e.target.value))}
                  onFocus={(e) => e.target.select()}
                  placeholder="15/09/2021"
                  aria-label="תאריך"
                  inputMode="numeric"
                  dir="ltr"
                  className={`w-[8.5rem] h-10 rounded-xl bg-surface-base/60 border px-2 text-center text-[16px] font-semibold tabular-nums tracking-wide text-ink-100 placeholder:font-normal placeholder:text-ink-500 focus:outline-none transition-colors ${
                    dateBad ? 'border-amber-500/70' : 'border-surface-border focus:border-forest-700/60'
                  }`}
                />
                <span className={`text-[13.5px] ${dateBad ? 'text-amber-500' : 'text-ink-300'}`}>
                  {date
                    ? `${dayTitle(toDateKey(date))} ${date.getFullYear()}`
                    : dateBad
                      ? 'התאריך לא תקין — יום/חודש/שנה'
                      : 'יום/חודש/שנה'}
                </span>
              </div>
            </section>

            {/* Colour — the habits palette */}
            <section>
              <Label>צבע</Label>
              <div className="grid grid-cols-7 gap-2 max-w-[22rem]">
                {HABIT_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setColor(c.hex)}
                    title={c.name}
                    aria-label={c.name}
                    aria-pressed={color === c.hex}
                    className={`aspect-square rounded-xl transition-transform ${
                      color === c.hex ? 'ring-2 ring-ink-100 ring-offset-2 ring-offset-surface-card scale-95' : 'hover:scale-105'
                    }`}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>
            </section>

            {/* Photos */}
            <section>
              <Label>
                תמונות
                {pics.length > 0 && <span className="mr-1.5 font-normal text-ink-500 tabular-nums">{pics.length}</span>}
              </Label>
              {pics.length === 0 ? (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="w-full h-32 rounded-2xl border-2 border-dashed border-surface-border hover:border-forest-700/50 flex flex-col items-center justify-center gap-1.5 text-ink-300 hover:text-ink-100 transition-colors"
                >
                  <ImagePlus size={26} strokeWidth={1.7} />
                  <span className="text-[14.5px] font-semibold">בחר תמונות</span>
                  <span className="hidden pointer-fine:block text-[12.5px] text-ink-500">
                    או גרור לכאן, או הדבק (Ctrl+V)
                  </span>
                </button>
              ) : (
                <>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                    {pics.map((p) => (
                      <Thumb key={p.key} pic={p} onRemove={() => removePic(p.key)} />
                    ))}
                    {pics.length < MAX_PICS && (
                      <button
                        type="button"
                        onClick={() => fileRef.current?.click()}
                        aria-label="הוסף תמונות"
                        title="הוסף תמונות"
                        className="aspect-square rounded-xl border-2 border-dashed border-surface-border hover:border-forest-700/50 flex flex-col items-center justify-center gap-1 text-ink-300 hover:text-ink-100 transition-colors"
                      >
                        <ImagePlus size={22} strokeWidth={1.7} />
                        <span className="text-[12.5px] font-medium">הוסף</span>
                      </button>
                    )}
                  </div>
                  <p className="hidden pointer-fine:block mt-1.5 text-[12px] text-ink-500">
                    אפשר גם לגרור לכאן או להדביק (Ctrl+V)
                  </p>
                </>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  addFiles(imageFiles(e.target.files));
                  e.target.value = '';
                }}
              />
            </section>

            {/* Note */}
            <section>
              <Label>
                כמה מילים <span className="font-normal text-ink-500">(לא חובה)</span>
              </Label>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                placeholder="מה קרה, איך הרגשת…"
                aria-label="כמה מילים על האירוע"
                className="w-full rounded-xl bg-surface-base/60 border border-surface-border focus:border-forest-700/60 px-3 py-2.5 text-[15px] leading-relaxed text-ink-100 placeholder:text-ink-500 focus:outline-none resize-y transition-colors"
              />
            </section>
          </div>
        </div>

        {/* ── Bottom ─────────────────────────────────────────────────── */}
        <div className="shrink-0 px-4 sm:px-5 pt-2.5 pb-3 pb-safe flex items-center gap-2 border-t border-surface-border/40">
          <p className="flex-1 min-w-0 text-[13px] truncate">{statusLine}</p>
          <button
            type="button"
            onClick={close}
            className="h-11 px-4 rounded-full text-[14px] font-medium text-ink-300 hover:text-ink-100 hover:bg-surface-raised transition-colors"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!canSave}
            title="שמור (Ctrl+Enter)"
            className="h-11 px-6 rounded-full bg-forest-700 text-on-accent text-[15px] font-semibold flex items-center gap-1.5 shadow-md shadow-forest-900/20 hover:bg-forest-600 disabled:opacity-40 disabled:shadow-none transition-colors"
          >
            {saving && <Loader2 size={17} className="animate-spin" />}
            שמור
          </button>
        </div>

        {/* Drop overlay */}
        {dragOver && (
          <div
            className="pointer-events-none absolute inset-2 z-10 rounded-[1.25rem] border-2 border-dashed flex flex-col items-center justify-center gap-2 bg-surface-card/90 animate-modal-fade-in"
            style={{ borderColor: color }}
          >
            <ImagePlus size={34} strokeWidth={1.6} style={{ color }} />
            <span className="text-[16px] font-semibold text-ink-100">שחרר כדי להוסיף את התמונות</span>
          </div>
        )}

        {confirm && (
          <div
            className="absolute inset-0 z-20 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-[2px] animate-modal-fade-in"
            onClick={() => setConfirm(null)}
          >
            <div
              role="alertdialog"
              aria-modal="true"
              aria-label={confirm === 'delete' ? 'מחיקת האירוע' : 'סגירה בלי לשמור'}
              className="w-full sm:max-w-sm m-0 sm:m-4 rounded-t-3xl sm:rounded-3xl bg-surface-card border border-surface-border p-5 shadow-2xl animate-modal-rise-in pb-safe"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-[16px] font-bold text-ink-100">
                {confirm === 'delete' ? 'למחוק את האירוע?' : 'לסגור בלי לשמור?'}
              </h3>
              <p className="mt-1 text-[13px] text-ink-300 leading-relaxed">
                {confirm === 'delete'
                  ? 'האירוע והתמונות שלו יוסרו מהיומן. אפשר להחזיר מיד עם ״בטל״.'
                  : 'מה ששינית כאן לא יישמר.'}
              </p>
              <div className="mt-5 flex items-center gap-2">
                <button
                  type="button"
                  autoFocus
                  onClick={() => setConfirm(null)}
                  className="flex-1 h-11 rounded-full bg-surface-raised text-[14px] font-medium text-ink-100 hover:bg-surface-border/70 transition-colors"
                >
                  {confirm === 'delete' ? 'ביטול' : 'המשך לערוך'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (confirm === 'delete' && event) onDelete(event);
                    else onClose();
                  }}
                  className="flex-1 h-11 rounded-full bg-red-500 text-[14px] font-semibold text-white hover:bg-red-600 transition-colors"
                >
                  {confirm === 'delete' ? 'מחק' : 'סגור בלי לשמור'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-2 text-[13.5px] font-semibold text-ink-300">{children}</h3>;
}

function Thumb({ pic, onRemove }: { pic: Pic; onRemove: () => void }) {
  return (
    <div className="relative aspect-square rounded-xl overflow-hidden bg-surface-raised">
      {pic.local ? (
        <img src={pic.local} alt="" draggable={false} className="w-full h-full object-cover" />
      ) : pic.path ? (
        <VisionImageStatic path={pic.path} className="w-full h-full object-cover" />
      ) : null}
      {pic.status === 'up' && (
        <span className="absolute inset-0 bg-black/40 flex items-center justify-center">
          <Loader2 size={22} className="animate-spin text-white" />
        </span>
      )}
      {pic.status === 'err' && (
        <span className="absolute inset-0 bg-red-900/60 flex items-center justify-center text-[12.5px] font-semibold text-white">
          ההעלאה נכשלה
        </span>
      )}
      <button
        type="button"
        onClick={onRemove}
        aria-label="הסר תמונה"
        title="הסר תמונה"
        className="absolute top-1.5 left-1.5 w-7 h-7 rounded-full bg-black/55 backdrop-blur-sm text-white flex items-center justify-center hover:bg-black/75 transition-colors"
      >
        <X size={15} />
      </button>
    </div>
  );
}
