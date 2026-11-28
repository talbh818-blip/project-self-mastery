// ============================================================================
// GoogleDocsSheet — link the journal to a Google Doc (a live 1:1 backup).
// Opened ONLY from the "יומן" header. The user chooses the target doc:
// a new one (the app creates it) or an existing one (Google Picker), and can
// switch it later. Picking an existing doc asks for an explicit confirmation,
// because its current content is replaced by the journal.
// ============================================================================
import { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  ExternalLink,
  FilePlus,
  FileText,
  FolderOpen,
  Loader2,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  X,
  Zap,
} from 'lucide-react';
import { useGoogleDocs, type PickState } from './gdocs';
import { pickerAvailable } from './picker';

/** "לפני רגע" / "לפני 5 דק׳" / "לפני 3 שעות" / "27.11". */
export function relativeTime(iso: string | null): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  const diff = Date.now() - t;
  if (diff < 60_000) return 'לפני רגע';
  const min = Math.round(diff / 60_000);
  if (min < 60) return `לפני ${min} דק׳`;
  const h = Math.round(min / 60);
  if (h < 24) return h === 1 ? 'לפני שעה' : `לפני ${h} שעות`;
  const d = new Date(t);
  return `${d.getDate()}.${d.getMonth() + 1}.${String(d.getFullYear()).slice(-2)}`;
}

const PRIMARY_BTN =
  'w-full h-12 rounded-2xl bg-forest-700 hover:bg-forest-600 text-on-accent font-medium flex items-center justify-center gap-2 disabled:opacity-60 transition-colors';
const SECONDARY_BTN =
  'w-full h-12 rounded-2xl bg-surface-raised hover:bg-surface-border/60 text-ink-100 font-medium flex items-center justify-center gap-2 disabled:opacity-60 transition-colors';
const QUIET_BTN =
  'w-full text-center text-[12.5px] text-ink-300 hover:text-ink-100 disabled:opacity-50 py-2';

export function GoogleDocsSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const {
    status,
    busy,
    error,
    pick,
    connect,
    choosePickedDoc,
    confirmPickedDoc,
    cancelPick,
    disconnect,
    syncNow,
    refresh,
  } = useGoogleDocs();
  // Connected user asked to point the backup at a different doc.
  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    if (!open) {
      setSwitching(false);
      return;
    }
    // Re-check every time the sheet opens — a status read from before the
    // server was ready must never stick for the whole visit.
    void refresh();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open, refresh]);

  if (!open) return null;

  const connected = status?.connected === true;
  const loading = status === null;
  // Server not configured for Google Docs yet → explain instead of offering a
  // button that would only fail after a whole OAuth round-trip.
  const unavailable = !connected && status?.available === false;

  let body: React.ReactNode;
  if (loading || busy === 'connecting') {
    body = (
      <div className="flex flex-col items-center gap-2 py-6 text-ink-300">
        <Loader2 size={22} className="animate-spin" />
        {busy === 'connecting' && (
          <span className="text-[12.5px]">מחבר את הגיבוי…</span>
        )}
      </div>
    );
  } else if (pick) {
    body = (
      <PickFlow
        pick={pick}
        picking={busy === 'picking'}
        onChoose={() => void choosePickedDoc()}
        onConfirm={confirmPickedDoc}
        onCancel={cancelPick}
      />
    );
  } else if (unavailable) {
    body = (
      <div className="rounded-2xl border border-surface-border bg-surface-raised/40 px-4 py-4 text-center">
        <div className="text-sm font-medium text-ink-100">בקרוב</div>
        <p className="text-[12.5px] text-ink-300 mt-1 leading-snug">
          הגיבוי ל-Google Docs עוד לא זמין. ברגע שיופעל, אפשר יהיה לחבר
          אותו מכאן בלחיצה אחת.
        </p>
      </div>
    );
  } else if (connected && !switching) {
    body = (
      <>
        <div className="rounded-2xl border border-forest-700/40 bg-forest-700/10 px-4 py-3.5 flex items-center gap-3">
          <span className="w-8 h-8 rounded-full bg-forest-700 text-on-accent flex items-center justify-center shrink-0">
            <Check size={16} strokeWidth={2.6} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-ink-100">מחובר ומסונכרן</div>
            {status.docName && (
              <div className="text-[12px] text-ink-100/90 truncate" title={status.docName}>
                המסמך: {status.docName}
              </div>
            )}
            <div className="text-[11.5px] text-ink-300">
              {busy === 'syncing'
                ? 'מסנכרן עכשיו…'
                : status.lastSyncedAt
                  ? `עודכן ${relativeTime(status.lastSyncedAt)}`
                  : 'ממתין לסנכרון ראשון'}
            </div>
          </div>
        </div>

        {status.lastError && (
          <p className="mt-2 text-[12px] text-red-400">{status.lastError}</p>
        )}

        <div className="mt-3 grid grid-cols-2 gap-2">
          <a
            href={status.docUrl ?? '#'}
            target="_blank"
            rel="noopener noreferrer"
            aria-disabled={!status.docUrl}
            className={`h-11 rounded-2xl bg-forest-700 text-on-accent text-sm font-medium flex items-center justify-center gap-2 hover:bg-forest-600 transition-colors ${
              status.docUrl ? '' : 'pointer-events-none opacity-50'
            }`}
          >
            <ExternalLink size={16} />
            פתח את המסמך
          </a>
          <button
            type="button"
            onClick={() => void syncNow()}
            disabled={busy !== null}
            className="h-11 rounded-2xl bg-surface-raised text-ink-100 text-sm font-medium flex items-center justify-center gap-2 hover:bg-surface-border/60 disabled:opacity-60 transition-colors"
          >
            <RefreshCw size={16} className={busy === 'syncing' ? 'animate-spin' : ''} />
            סנכרן עכשיו
          </button>
        </div>

        <p className="mt-4 text-[11.5px] text-ink-300 leading-relaxed text-center">
          המסמך מתעדכן אוטומטית אחרי כל שמירה. הוא שכפול של האפליקציה —
          כתיבה ועריכה נעשות כאן, באפליקציה. שינוי שנעשה במסמך עצמו יוחלף בסנכרון הבא.
        </p>

        <div className="mt-3 flex items-center justify-center gap-6">
          <button
            type="button"
            onClick={() => setSwitching(true)}
            disabled={busy !== null}
            className="text-[12.5px] text-ink-300 hover:text-ink-100 disabled:opacity-50 py-2 flex items-center gap-1.5"
          >
            <ArrowRightLeft size={14} />
            החלף מסמך
          </button>
          <button
            type="button"
            onClick={() => void disconnect()}
            disabled={busy !== null}
            className="text-[12.5px] text-red-400 hover:text-red-300 disabled:opacity-50 py-2"
          >
            {busy === 'disconnecting' ? 'מנתק…' : 'נתק את הגיבוי'}
          </button>
        </div>
      </>
    );
  } else {
    body = (
      <>
        {switching ? (
          <p className="text-[13px] text-ink-100 text-center mb-4 leading-snug">
            לאיזה מסמך לגבות מעכשיו? המסמך הנוכחי יישאר בדרייב שלך, אבל
            יפסיק להתעדכן.
          </p>
        ) : (
          <ul className="space-y-2.5 mb-5">
            <Benefit icon={<FileText size={16} />}>
              כל מה שאי פעם כתבת — מסודר לפי שנים וחודשים, כמו ביומן
            </Benefit>
            <Benefit icon={<Zap size={16} />}>
              מתעדכן אוטומטית — כל שינוי באפליקציה מופיע גם במסמך
            </Benefit>
            <Benefit icon={<ShieldCheck size={16} />}>
              גישה רק למסמך של הגיבוי — לא לשאר הדרייב שלך
            </Benefit>
          </ul>
        )}

        <div className="space-y-2">
          <button
            type="button"
            onClick={() => void connect('new')}
            disabled={busy !== null}
            className={PRIMARY_BTN}
          >
            <FilePlus size={18} />
            צור מסמך חדש
          </button>
          {pickerAvailable && (
            <>
              <button
                type="button"
                onClick={() => void connect('pick')}
                disabled={busy !== null}
                className={SECONDARY_BTN}
              >
                <FolderOpen size={18} />
                בחר מסמך קיים
              </button>
              <p className="text-[11.5px] text-amber-500 text-center leading-snug">
                במסמך קיים — מה שכתוב בו עכשיו יוחלף בתוכן היומן.
              </p>
            </>
          )}
        </div>

        {switching && (
          <button
            type="button"
            onClick={() => setSwitching(false)}
            className={`${QUIET_BTN} mt-2`}
          >
            ביטול
          </button>
        )}

        {status?.lastError && (
          <p className="mt-2 text-[12px] text-amber-500 text-center">
            {status.lastError}
          </p>
        )}
      </>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm animate-modal-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="גיבוי ל-Google Docs"
    >
      <div
        className="w-full sm:max-w-md bg-surface-card rounded-t-3xl sm:rounded-3xl shadow-xl animate-modal-rise-in pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-end px-5 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-ink-300 hover:text-ink-100"
            aria-label="סגור"
          >
            <X size={20} />
          </button>
        </header>

        <div className="px-5 pb-5 -mt-2">
          <div className="flex flex-col items-center text-center mb-5">
            <DocsGlyph />
            <h2 className="text-lg font-semibold text-ink-100 mt-3">
              גיבוי ל-Google Docs
            </h2>
            <p className="text-[13px] text-ink-300 mt-1 leading-snug max-w-xs">
              עותק חי של כל היומן — כל החזונות וכל הכתיבה היומית — במסמך אחד
              בדרייב שלך.
            </p>
          </div>

          {body}

          {error && (
            <p className="mt-2 text-[12px] text-red-400 text-center">{error}</p>
          )}
        </div>
      </div>
    </div>
  );
}

/** "Choose an existing doc": open the Picker, then confirm the overwrite. */
function PickFlow({
  pick,
  picking,
  onChoose,
  onConfirm,
  onCancel,
}: {
  pick: PickState;
  picking: boolean;
  onChoose: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (pick.stage === 'choose') {
    return (
      <div className="space-y-2">
        <p className="text-[13px] text-ink-100 text-center mb-3 leading-snug">
          עכשיו בחר מהדרייב את המסמך שאליו נגבה את היומן.
        </p>
        <button type="button" onClick={onChoose} disabled={picking} className={PRIMARY_BTN}>
          {picking ? (
            <>
              <Loader2 size={18} className="animate-spin" />
              פותח…
            </>
          ) : (
            <>
              <FolderOpen size={18} />
              בחר מסמך מהדרייב
            </>
          )}
        </button>
        <button type="button" onClick={onCancel} disabled={picking} className={QUIET_BTN}>
          ביטול
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3.5 flex items-start gap-3 mb-3">
        <TriangleAlert size={18} className="text-amber-500 shrink-0 mt-0.5" />
        <div className="min-w-0 text-[12.5px] text-ink-100 leading-snug">
          <div className="font-semibold truncate" title={pick.doc.name}>
            {pick.doc.name}
          </div>
          <p className="mt-1 text-ink-300">
            כל מה שכתוב במסמך הזה עכשיו יימחק ויוחלף בתוכן היומן. מעכשיו הוא
            יתעדכן אוטומטית.
          </p>
        </div>
      </div>
      <button type="button" onClick={onConfirm} disabled={picking} className={PRIMARY_BTN}>
        <Check size={18} />
        כן, גבה לתוך המסמך הזה
      </button>
      <button type="button" onClick={onChoose} disabled={picking} className={SECONDARY_BTN}>
        {picking ? <Loader2 size={18} className="animate-spin" /> : <FolderOpen size={18} />}
        בחר מסמך אחר
      </button>
      <button type="button" onClick={onCancel} disabled={picking} className={QUIET_BTN}>
        ביטול
      </button>
    </div>
  );
}

function Benefit({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 text-[13px] text-ink-100 leading-snug">
      <span className="mt-0.5 w-7 h-7 shrink-0 rounded-lg bg-forest-700/15 text-forest-500 flex items-center justify-center">
        {icon}
      </span>
      <span className="pt-1">{children}</span>
    </li>
  );
}

/** A plain Docs-style page mark (blue sheet, folded corner, text lines). */
export function DocsGlyph({ size = 56 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path d="M12 4h17l9 9v29a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" fill="#4285F4" />
      <path d="M29 4v7a2 2 0 0 0 2 2h7Z" fill="#A1C2FA" />
      <rect x="16" y="22" width="16" height="2.4" rx="1.2" fill="#fff" />
      <rect x="16" y="28" width="16" height="2.4" rx="1.2" fill="#fff" />
      <rect x="16" y="34" width="11" height="2.4" rx="1.2" fill="#fff" />
    </svg>
  );
}
