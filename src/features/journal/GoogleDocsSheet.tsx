// ============================================================================
// GoogleDocsSheet — link the journal to a Google Doc (a live 1:1 backup).
// Opened from the "יומן" header and from the "משתמש" screen.
// ============================================================================
import { useEffect } from 'react';
import {
  Check,
  ExternalLink,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import { useGoogleDocs } from './gdocs';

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

export function GoogleDocsSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { status, busy, error, connect, disconnect, syncNow } = useGoogleDocs();

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;

  const connected = status?.connected === true;
  const loading = status === null;
  // Server not configured for Google Docs yet → explain instead of offering a
  // button that would only fail after a whole OAuth round-trip.
  const unavailable = !connected && status?.available === false;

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

          {loading || (busy === 'connecting' && !connected) ? (
            <div className="flex flex-col items-center gap-2 py-6 text-ink-300">
              <Loader2 size={22} className="animate-spin" />
              {busy === 'connecting' && (
                <span className="text-[12.5px]">יוצר את המסמך בדרייב שלך…</span>
              )}
            </div>
          ) : unavailable ? (
            <div className="rounded-2xl border border-surface-border bg-surface-raised/40 px-4 py-4 text-center">
              <div className="text-sm font-medium text-ink-100">בקרוב</div>
              <p className="text-[12.5px] text-ink-300 mt-1 leading-snug">
                הגיבוי ל-Google Docs עוד לא זמין. ברגע שיופעל, אפשר יהיה לחבר
                אותו מכאן בלחיצה אחת.
              </p>
            </div>
          ) : connected ? (
            <>
              <div className="rounded-2xl border border-forest-700/40 bg-forest-700/10 px-4 py-3.5 flex items-center gap-3">
                <span className="w-8 h-8 rounded-full bg-forest-700 text-on-accent flex items-center justify-center shrink-0">
                  <Check size={16} strokeWidth={2.6} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-ink-100">
                    מחובר ומסונכרן
                  </div>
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
                כתיבה ועריכה נעשות כאן, באפליקציה.
              </p>

              <button
                type="button"
                onClick={() => void disconnect()}
                disabled={busy !== null}
                className="mt-3 w-full text-center text-[12.5px] text-red-400 hover:text-red-300 disabled:opacity-50 py-2"
              >
                {busy === 'disconnecting' ? 'מנתק…' : 'נתק את הגיבוי'}
              </button>
            </>
          ) : (
            <>
              <ul className="space-y-2.5 mb-5">
                <Benefit icon={<FileText size={16} />}>
                  כל מה שאי פעם כתבת — מסודר לפי שנים וחודשים, כמו ביומן
                </Benefit>
                <Benefit icon={<Zap size={16} />}>
                  מתעדכן אוטומטית — כל שינוי באפליקציה מופיע גם במסמך
                </Benefit>
                <Benefit icon={<ShieldCheck size={16} />}>
                  גישה רק לקובץ שהאפליקציה יוצרת — לא לשאר הדרייב שלך
                </Benefit>
              </ul>

              <button
                type="button"
                onClick={() => void connect()}
                disabled={busy !== null}
                className="w-full h-12 rounded-2xl bg-forest-700 hover:bg-forest-600 text-on-accent font-medium flex items-center justify-center gap-2 disabled:opacity-60 transition-colors"
              >
                {busy === 'connecting' ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    מתחבר…
                  </>
                ) : (
                  <>
                    <GoogleG />
                    חבר ל-Google Docs
                  </>
                )}
              </button>
              {status?.lastError && (
                <p className="mt-2 text-[12px] text-amber-500 text-center">
                  {status.lastError}
                </p>
              )}
            </>
          )}

          {error && (
            <p className="mt-2 text-[12px] text-red-400 text-center">{error}</p>
          )}
        </div>
      </div>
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

function GoogleG() {
  return (
    <span className="w-6 h-6 rounded-full bg-white flex items-center justify-center">
      <svg width="14" height="14" viewBox="0 0 48 48" aria-hidden="true">
        <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.2l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5Z" />
        <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6Z" />
        <path fill="#FBBC05" d="M10.6 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l8-6.1Z" />
        <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.2 0-11.5-4.1-13.4-9.8l-8 6.1C6.6 42.6 14.6 48 24 48Z" />
      </svg>
    </span>
  );
}
