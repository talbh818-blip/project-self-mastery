// ============================================================================
// User screen — personal control center.
// Compact top card (avatar + display name + quick action buttons), the
// settings group (notifications — formerly the "פיצ'רים" tab — and the Google
// Docs journal backup), privacy settings, directory of other active users,
// legal links, and sign-out.
// ============================================================================
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  UserCircle,
  Camera,
  LogOut,
  Pencil,
  HelpCircle,
  Shield,
  FileText,
  ChevronLeft,
  Download,
  RefreshCw,
  Bell,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useCurrentProfile } from '../features/admin/ProfileContext';
import { useInstallPrompt } from '../hooks/useInstallPrompt';
import { forceAppUpdate } from '../lib/appUpdate';
import { updateTheme, uploadAvatar } from '../features/user/mutations';
import { EditDetailsSheet } from '../features/user/EditDetailsSheet';
import { TicketSheet } from '../features/user/TicketSheet';
import { InstallSheet } from '../features/user/InstallSheet';
import { PrivacyInline } from '../features/user/PrivacyInline';
import { UsersDirectory } from '../features/user/UsersDirectory';
import type { Theme } from '../features/admin/types';
import { useFeatureActive } from '../features/settings/featureFlags';
import {
  fetchReminders,
  getCachedReminders,
} from '../features/notifications/reminders';
import { useGoogleDocs } from '../features/journal/gdocs';
import {
  DocsGlyph,
  GoogleDocsSheet,
  relativeTime,
} from '../features/journal/GoogleDocsSheet';

export function User() {
  const { user, signOut } = useAuth();
  const { profile, loading, refresh } = useCurrentProfile();

  const [uploading, setUploading] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [ticketOpen, setTicketOpen] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  // Back from the "connect Google Docs" OAuth round-trip → show its outcome.
  const { sheetRequested, consumeSheetRequest } = useGoogleDocs();
  useEffect(() => {
    if (!sheetRequested) return;
    consumeSheetRequest();
    setDocsOpen(true);
  }, [sheetRequested, consumeSheetRequest]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { canInstall, installed, isIOS, promptInstall } = useInstallPrompt();

  const handleInstall = async () => {
    if (canInstall) {
      const outcome = await promptInstall();
      if (outcome === 'unavailable') setInstallOpen(true);
      return;
    }
    // No native prompt (iOS, already installed, or unsupported) → guidance.
    setInstallOpen(true);
  };

  const handleUpdate = async () => {
    setUpdating(true);
    await forceAppUpdate(); // navigates away (reload); no need to reset state
  };

  const handleAvatarClick = () => fileInputRef.current?.click();

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;
    setUploading(true);
    try {
      await uploadAvatar(user.id, file);
      await refresh();
    } catch (err) {
      console.error('[avatar upload]', err);
    } finally {
      setUploading(false);
    }
  };

  const handleThemeToggle = async () => {
    if (!user || !profile) return;
    const next: Theme = (profile.theme ?? 'dark') === 'dark' ? 'light' : 'dark';
    // Optimistic visual flip.
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('app-theme', next);
    } catch {
      // ignore
    }
    try {
      await updateTheme(user.id, next);
      await refresh();
    } catch (err) {
      console.error('[theme update]', err);
    }
  };

  if (loading || !profile) {
    return (
      <section className="pt-2">
        <p className="text-ink-300 text-sm">טוען…</p>
      </section>
    );
  }

  const avatarUrl = profile.avatar_url;
  const theme: Theme = profile.theme ?? 'dark';
  const fullName =
    [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim() ||
    profile.display_name ||
    profile.email ||
    'משתמש';

  return (
    <section className="-mt-4 pb-6 space-y-4">
      {/* Profile card — one row: avatar + name + edit/theme (right) and the
          stacked app-action buttons on the left. */}
      <div className="bg-surface-card rounded-2xl p-4 flex items-center gap-3">
        <button
          type="button"
          onClick={handleAvatarClick}
          className="relative group shrink-0"
          aria-label="החלף תמונת פרופיל"
          disabled={uploading}
        >
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt=""
              className="w-20 h-20 rounded-full object-cover border-2 border-surface-border"
            />
          ) : (
            <UserCircle size={80} strokeWidth={1.2} className="text-ink-300" />
          )}
          <span className="absolute bottom-0 right-0 w-6 h-6 rounded-full bg-forest-700 flex items-center justify-center border-2 border-surface-card group-hover:bg-forest-600 transition-colors">
            <Camera size={11} className="text-on-accent" />
          </span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleAvatarChange}
          className="hidden"
        />

        <div className="flex-1 min-w-0">
          <p
            className="text-base font-semibold text-ink-100 truncate"
            title={fullName}
          >
            {fullName}
          </p>
          {uploading && (
            <p className="text-[10px] text-ink-300 mt-0.5">מעלה תמונה…</p>
          )}
          <div className="mt-2 flex items-center gap-2">
            <ActionIcon
              onClick={() => setEditOpen(true)}
              icon={<Pencil size={16} />}
              label="ערוך פרטים אישיים"
            />
            <ThemeToggle theme={theme} onToggle={handleThemeToggle} />
          </div>
        </div>

        {/* App actions — stacked labelled buttons on the left (RTL) */}
        <div className="shrink-0 flex flex-col gap-2 w-[36%] max-w-[150px]">
          <AppActionButton
            onClick={handleInstall}
            icon={<Download size={15} />}
            label="התקן אפליקציה"
          />
          <AppActionButton
            onClick={handleUpdate}
            icon={
              <RefreshCw size={15} className={updating ? 'animate-spin' : ''} />
            }
            label="עדכן גרסה"
          />
        </div>
      </div>

      {/* Settings group — phone notifications (their full settings live on
          /user/notifications) + the Google Docs journal backup. Each row shows
          its live status so the user sees at a glance what's on. */}
      <SettingsGroup onOpenDocs={() => setDocsOpen(true)} />

      {/* Thin habits-privacy row (vision is always private, so not shown) */}
      <PrivacyInline />

      {/* Active users directory */}
      <UsersDirectory />

      {/* Footer rows — feedback (opens sheet) + legal links, same style */}
      <div className="bg-surface-card rounded-2xl overflow-hidden">
        <ButtonRow
          onClick={() => setTicketOpen(true)}
          icon={<HelpCircle size={18} />}
          label="פידבק ועזרה"
        />
        <Divider />
        <LinkRow
          to="/privacy"
          icon={<Shield size={18} />}
          label="מדיניות פרטיות"
        />
        <Divider />
        <LinkRow
          to="/terms"
          icon={<FileText size={18} />}
          label="תנאי שימוש"
        />
      </div>

      <button
        type="button"
        onClick={signOut}
        className="w-full bg-surface-card text-red-400 hover:text-red-300 rounded-2xl py-3 flex items-center justify-center gap-2 font-medium transition-colors"
      >
        <LogOut size={18} />
        התנתקות
      </button>

      <EditDetailsSheet open={editOpen} onClose={() => setEditOpen(false)} />
      <TicketSheet open={ticketOpen} onClose={() => setTicketOpen(false)} />
      <GoogleDocsSheet open={docsOpen} onClose={() => setDocsOpen(false)} />
      <InstallSheet
        open={installOpen}
        isIOS={isIOS}
        installed={installed}
        onClose={() => setInstallOpen(false)}
      />
    </section>
  );
}

function SettingsGroup({ onOpenDocs }: { onOpenDocs: () => void }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const uid = user?.id ?? null;
  const notifOn = useFeatureActive('notifications');
  const gdocs = useGoogleDocs();

  // How many reminders are switched on — painted from the session cache, then
  // revalidated, so the subtitle is meaningful ("3 תזכורות פעילות").
  const [activeReminders, setActiveReminders] = useState<number | null>(() => {
    const c = uid ? getCachedReminders(uid) : null;
    return c ? c.filter((r) => r.enabled).length : null;
  });
  useEffect(() => {
    let cancelled = false;
    fetchReminders()
      .then((list) => {
        if (!cancelled) setActiveReminders(list.filter((r) => r.enabled).length);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const notifSubtitle = !notifOn
    ? 'תזכורות יזומות להרגלים — ימים ושעות לבחירתך'
    : activeReminders === null
      ? 'פעיל'
      : activeReminders === 0
        ? 'פעיל · עוד אין תזכורות'
        : activeReminders === 1
          ? 'תזכורת אחת פעילה'
          : `${activeReminders} תזכורות פעילות`;

  const docsConnected = gdocs.status?.connected === true;
  const docsSubtitle = docsConnected
    ? gdocs.status?.lastError
      ? gdocs.status.lastError
      : gdocs.status?.lastSyncedAt
        ? `מגובה · עודכן ${relativeTime(gdocs.status.lastSyncedAt)}`
        : 'מחובר'
    : gdocs.status?.available === false
      ? 'בקרוב'
      : 'עותק חי של כל היומן במסמך בדרייב שלך';

  return (
    <div className="bg-surface-card rounded-2xl overflow-hidden">
      <SettingRow
        onClick={() => navigate('/user/notifications')}
        icon={
          <span className="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-500 flex items-center justify-center">
            <Bell size={18} />
          </span>
        }
        label="התראות לטלפון"
        subtitle={notifSubtitle}
        on={notifOn}
      />
      <Divider />
      <SettingRow
        onClick={onOpenDocs}
        icon={
          <span className="w-9 h-9 rounded-xl bg-[#4285F4]/12 flex items-center justify-center">
            <DocsGlyph size={20} />
          </span>
        }
        label="גיבוי יומן ל-Google Docs"
        subtitle={docsSubtitle}
        on={docsConnected}
      />
    </div>
  );
}

function SettingRow({
  onClick,
  icon,
  label,
  subtitle,
  on,
}: {
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  subtitle: string;
  on: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center gap-3 px-4 py-3 text-right hover:bg-surface-raised/40 transition-colors"
    >
      <span className="shrink-0">{icon}</span>
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2">
          <span className="text-sm font-medium text-ink-100">{label}</span>
          <span
            className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
              on ? 'bg-forest-700/20 text-forest-400' : 'bg-surface-raised text-ink-300'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${on ? 'bg-forest-400' : 'bg-ink-300/70'}`}
            />
            {on ? 'פעיל' : 'כבוי'}
          </span>
        </span>
        <span className="block text-[11.5px] text-ink-300 mt-0.5 truncate">
          {subtitle}
        </span>
      </span>
      <ChevronLeft size={16} className="text-ink-500 shrink-0" />
    </button>
  );
}

function ThemeToggle({
  theme,
  onToggle,
}: {
  theme: Theme;
  onToggle: () => void;
}) {
  const isLight = theme === 'light';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isLight}
      onClick={onToggle}
      aria-label={isLight ? 'עבור למצב כהה' : 'עבור למצב בהיר'}
      title={isLight ? 'מצב בהיר' : 'מצב כהה'}
      dir="ltr"
      className="relative h-7 w-12 rounded-full shrink-0 border border-surface-border bg-surface-raised transition-colors"
    >
      {/* Sliding yellow knob — full circle = sun, crescent = moon */}
      <span
        className={`absolute top-1 left-1 w-5 h-5 rounded-full overflow-hidden shadow-sm transition-transform duration-300 ${
          isLight ? 'translate-x-5' : 'translate-x-0'
        }`}
      >
        {/* Yellow disc (emoji-like) */}
        <span
          className={`absolute inset-0 rounded-full ${
            isLight ? 'bg-amber-400' : 'bg-amber-300'
          }`}
        />
        {/* Carve a crescent in dark mode by overlaying a track-colored disc */}
        {!isLight && (
          <span className="absolute top-0 left-[7px] w-5 h-5 rounded-full bg-surface-raised" />
        )}
      </span>
    </button>
  );
}

function ActionIcon({
  onClick,
  icon,
  label,
}: {
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="w-9 h-9 shrink-0 rounded-full bg-surface-raised text-ink-300 hover:bg-forest-700 hover:text-on-accent flex items-center justify-center transition-colors"
    >
      {icon}
    </button>
  );
}

// Labelled app-action button (install / update) — icon + text with a subtle
// ring; lives inside the profile card.
function AppActionButton({
  onClick,
  icon,
  label,
}: {
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="bg-surface-raised ring-1 ring-surface-border rounded-xl py-2 px-2 flex items-center justify-center gap-1.5 text-[11px] font-medium text-ink-100 hover:ring-forest-700/50 transition-colors"
    >
      <span className="text-forest-500 shrink-0">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}

// Footer row that fires an action (e.g. open a sheet) but looks exactly like
// a LinkRow so feedback sits flush with the legal links.
function ButtonRow({
  onClick,
  icon,
  label,
}: {
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center justify-between px-5 py-3.5 text-ink-100 hover:bg-surface-raised/40 transition-colors"
    >
      <span className="flex items-center gap-3">
        <span className="text-ink-300">{icon}</span>
        <span className="text-sm">{label}</span>
      </span>
      <ChevronLeft size={16} className="text-ink-500" />
    </button>
  );
}

function LinkRow({
  to,
  icon,
  label,
}: {
  to: string;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <Link
      to={to}
      className="w-full flex items-center justify-between px-5 py-3.5 text-ink-100 hover:bg-surface-raised/40 transition-colors"
    >
      <span className="flex items-center gap-3">
        <span className="text-ink-300">{icon}</span>
        <span className="text-sm">{label}</span>
      </span>
      <ChevronLeft size={16} className="text-ink-500" />
    </Link>
  );
}

function Divider() {
  return <div className="h-px bg-surface-border mx-5" />;
}
