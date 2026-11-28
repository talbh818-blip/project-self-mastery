// ============================================================================
// Google Docs mirror — client side.
// ----------------------------------------------------------------------------
// The user can link their journal to ONE Google Doc in their own Drive. From
// then on the doc is a 1:1 mirror of the "יומן" screen: every time a vision /
// journal entry is saved, the app asks the server (api/gdocs.ts) to re-render
// the whole journal and replace the doc's content. Edits happen in the app
// only, so "re-render on every save" is what keeps the two identical (an entry
// that's emptied in the app disappears from the doc too).
//
// Connecting = a Google OAuth round-trip that ADDS the `drive.file` scope
// (access only to files this app creates or the user picks — never the rest
// of the Drive), with offline access so Google hands back a refresh token. The
// token goes straight to the server and is stored in a table no browser can
// read (see migration 0055); the app only ever reads status (connected / doc
// link + name / last sync).
//
// The user chooses WHICH doc is the backup (Journal screen only):
//   • mode 'new'  → the server creates a fresh doc on the first sync.
//   • mode 'pick' → after the round-trip the Google Picker (picker.ts) opens
//     on their Docs; they pick one, confirm that its content will be REPLACED
//     by the journal, and only then is the link stored. Until confirmed, the
//     tokens live in memory only.
//
// Round-trip details:
//   • redirectTo is the bare ORIGIN — the same URL the normal login uses, so it
//     is guaranteed to be on Supabase's redirect allow-list. Where to go back to
//     (the screen the user started from) is remembered in sessionStorage and
//     applied in-app by `useGoogleDocsReturn` (mounted in the Layout).
//   • `login_hint` pins Google's account picker to the signed-in user's email
//     so the round-trip can't silently switch app accounts; if it still comes
//     back as a different user, we refuse to link and say so.
// ============================================================================
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../../lib/supabase';
import { openDocPicker, type PickedDoc } from './picker';

const API = '/api/gdocs';
/** Thrown by `call` when /api/gdocs isn't there at all (non-JSON answer). */
const NO_API = 'השרת לא זמין';
const STATUS_ERR = 'לא הצלחנו לבדוק את מצב הגיבוי — נסה שוב בעוד רגע';
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const PENDING_KEY = 'gdocs:connect-pending';
const CONNECTED_KEY = 'gdocs:connected';
const SYNC_DEBOUNCE_MS = 6000;
/** A pending round-trip older than this is stale (user abandoned it). */
const PENDING_MAX_AGE_MS = 15 * 60_000;

export type GdocsStatus = {
  connected: boolean;
  docUrl: string | null;
  /** Title of the linked doc (null until the first sync names it). */
  docName?: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  /** false = the server isn't configured for Google Docs yet (feature off). */
  available?: boolean;
};

export type ConnectMode = 'new' | 'pick';

type Pending = { uid: string; returnTo: string; at: number; mode?: ConnectMode };

/** "Choose an existing doc" flow, after the OAuth round-trip came back. */
export type PickState =
  | { stage: 'choose' } // waiting for the user to open the Picker
  | { stage: 'confirm'; doc: PickedDoc }; // picked — confirm the overwrite

type State = {
  status: GdocsStatus | null; // null = not loaded yet
  busy: 'connecting' | 'picking' | 'syncing' | 'disconnecting' | null;
  error: string | null;
  pick: PickState | null;
  /** Set when returning from the OAuth round-trip: the screen we came back to
   *  should open the Google Docs sheet to show the outcome. */
  sheetRequested: boolean;
  /** Where to navigate after the round-trip (consumed by the Layout). */
  returnTo: string | null;
};

const INITIAL: State = {
  status: null,
  busy: null,
  error: null,
  pick: null,
  sheetRequested: false,
  returnTo: null,
};

/** Google tokens from a 'pick' round-trip, held IN MEMORY ONLY until the user
 *  confirms a doc (then the refresh token goes to the server) or cancels. */
let pickTokens: { refresh: string; access: string } | null = null;

// ─── Tiny shared store (Journal header dot + sheet read the same state) ─────

let state: State = INITIAL;
const listeners = new Set<() => void>();
function setState(patch: Partial<State>) {
  state = { ...state, ...patch };
  if (patch.status) {
    try {
      localStorage.setItem(CONNECTED_KEY, patch.status.connected ? '1' : '0');
    } catch {
      /* storage blocked — sync pings just won't be gated */
    }
  }
  listeners.forEach((l) => l());
}

function useStore(): State {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return state;
}

export function useGoogleDocs() {
  const s = useStore();
  useEffect(() => {
    if (state.status === null && !loadingStatus) void refreshGoogleDocsStatus();
  }, []);
  return {
    ...s,
    connect: startGoogleDocsConnect,
    choosePickedDoc,
    confirmPickedDoc,
    cancelPick,
    disconnect: disconnectGoogleDocs,
    syncNow: () => syncGoogleDocsNow(true),
    refresh: refreshGoogleDocsStatus,
    /** Acknowledge a `sheetRequested` (the screen opened the sheet). */
    consumeSheetRequest: () => setState({ sheetRequested: false }),
  };
}

/** Mounted once inside the router (Layout): after the OAuth round-trip lands
 *  on the origin, take the user back to the screen they connected from. */
export function useGoogleDocsReturn(): void {
  const navigate = useNavigate();
  const { returnTo } = useStore();
  useEffect(() => {
    if (!returnTo) return;
    setState({ returnTo: null });
    if (window.location.pathname !== returnTo) navigate(returnTo, { replace: true });
  }, [returnTo, navigate]);
}

// ─── Server calls ───────────────────────────────────────────────────────────

async function call<T>(
  action: string,
  body: Record<string, unknown> = {},
  keepalive = false,
): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('not signed in');
  const res = await fetch(API, {
    method: 'POST',
    keepalive,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ action, ...body }),
  });
  // No API behind this URL (e.g. local `vite` dev) answers with the SPA's
  // index.html — treat anything that isn't JSON as "unavailable".
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) {
    throw new Error(NO_API);
  }
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

const errMsg = (err: unknown) => String((err as Error)?.message ?? err);

/** Sign-out: forget the previous user's link state and any pending sync. */
export function resetGoogleDocsState(): void {
  if (syncTimer !== null) {
    window.clearTimeout(syncTimer);
    syncTimer = null;
  }
  syncAgain = false;
  pickTokens = null;
  state = INITIAL;
  try {
    localStorage.removeItem(CONNECTED_KEY);
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

let loadingStatus = false;
export async function refreshGoogleDocsStatus(): Promise<void> {
  if (loadingStatus) return;
  loadingStatus = true;
  try {
    const status = await call<GdocsStatus>('status');
    // A connect/disconnect in flight owns the outcome — a status read that
    // raced it (e.g. fired on mount right after the OAuth return) must not
    // overwrite the fresher result.
    if (state.busy === 'connecting' || state.busy === 'disconnecting') return;
    setState({ status, error: state.error === STATUS_ERR ? null : state.error });
  } catch (err) {
    if (state.status) return; // keep the last good status
    // No API behind /api/gdocs (non-JSON) → the feature isn't there: "בקרוב".
    // Any other failure is a real error → say so (and the sheet re-checks
    // every time it opens) instead of pretending the feature is off.
    const noApi = errMsg(err) === NO_API;
    setState({
      status: {
        connected: false,
        docUrl: null,
        lastSyncedAt: null,
        lastError: null,
        available: noApi ? false : undefined,
      },
      error: noApi ? null : STATUS_ERR,
    });
  } finally {
    loadingStatus = false;
  }
}

/** Kick off the OAuth round-trip that grants `drive.file` + offline access.
 *  Lands back on the origin; the session handler below finishes it.
 *  mode 'new' → a new doc; 'pick' → the user then chooses an existing doc. */
export async function startGoogleDocsConnect(mode: ConnectMode = 'new'): Promise<void> {
  pickTokens = null;
  setState({ busy: 'connecting', error: null, pick: null });
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  if (!user) {
    setState({ busy: null, error: 'צריך להיות מחובר כדי לחבר גיבוי' });
    return;
  }
  const pending: Pending = {
    uid: user.id,
    returnTo: window.location.pathname,
    at: Date.now(),
    mode,
  };
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch {
    /* ignore — the return just won't be recognised */
  }
  const queryParams: Record<string, string> = {
    // offline + consent → Google returns a refresh token every time.
    access_type: 'offline',
    prompt: 'consent',
  };
  if (user.email) queryParams.login_hint = user.email;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin,
      scopes: DRIVE_FILE_SCOPE,
      queryParams,
    },
  });
  if (error) setState({ busy: null, error: error.message });
}

function readPending(): Pending | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Pending;
    if (!p || typeof p.uid !== 'string' || typeof p.at !== 'number') return null;
    return p;
  } catch {
    return null;
  }
}

/**
 * Called with every session the auth layer sees. If we're returning from the
 * "connect Google Docs" round-trip: mode 'new' → hand the provider refresh
 * token to the server (once), which creates + fills a new doc; mode 'pick' →
 * keep the tokens in memory and let the sheet open the Google Picker.
 */
export function handleAuthSessionForGoogleDocs(session: Session | null): void {
  const pending = readPending();
  if (!pending || !session) return;
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    /* ignore */
  }
  if (Date.now() - pending.at > PENDING_MAX_AGE_MS) return; // abandoned long ago

  setState({ returnTo: pending.returnTo || '/', sheetRequested: true });

  if (session.user.id !== pending.uid) {
    setState({
      busy: null,
      error:
        'החיבור נעשה עם חשבון Google אחר מזה שמחובר לאפליקציה. התנתק, התחבר עם החשבון הנכון ונסה שוב.',
    });
    return;
  }
  const refreshToken = session.provider_refresh_token;
  if (!refreshToken) {
    setState({ busy: null, error: 'החיבור ל-Google לא הושלם. נסה שוב.' });
    return;
  }
  if (pending.mode === 'pick') {
    const access = session.provider_token;
    if (!access) {
      setState({ busy: null, error: 'החיבור ל-Google לא הושלם. נסה שוב.' });
      return;
    }
    pickTokens = { refresh: refreshToken, access };
    setState({ busy: null, error: null, pick: { stage: 'choose' } });
    return;
  }
  sendConnect(refreshToken);
}

function sendConnect(refreshToken: string, docId?: string): void {
  setState({ busy: 'connecting', error: null });
  const body: Record<string, unknown> = { refresh_token: refreshToken };
  if (docId) body.doc_id = docId;
  void call<GdocsStatus>('connect', body)
    .then((status) => setState({ status, busy: null, pick: null }))
    .catch((err) => {
      setState({ busy: null, error: errMsg(err), pick: null });
      // A status read may have been skipped while connecting — re-read it so
      // the sheet never sits on a spinner.
      void refreshGoogleDocsStatus();
    });
}

/** Open the Google Picker (after a 'pick' round-trip). Picking a doc moves to
 *  the confirm step; closing the Picker leaves the user on the choose step. */
export async function choosePickedDoc(): Promise<void> {
  if (!pickTokens) {
    setState({ pick: null, error: 'פג תוקף הבחירה — התחל שוב' });
    return;
  }
  setState({ busy: 'picking', error: null });
  try {
    const doc = await openDocPicker(pickTokens.access);
    setState({ busy: null, pick: doc ? { stage: 'confirm', doc } : { stage: 'choose' } });
  } catch (err) {
    setState({ busy: null, error: errMsg(err) });
  }
}

/** The user confirmed: this doc becomes the backup (its content is replaced). */
export function confirmPickedDoc(): void {
  const pick = state.pick;
  if (!pickTokens || !pick || pick.stage !== 'confirm') return;
  const { refresh } = pickTokens;
  pickTokens = null;
  sendConnect(refresh, pick.doc.id);
}

/** Abandon the "choose an existing doc" flow — nothing was stored. */
export function cancelPick(): void {
  pickTokens = null;
  setState({ pick: null, busy: null, error: null });
}

export async function disconnectGoogleDocs(): Promise<void> {
  setState({ busy: 'disconnecting', error: null });
  try {
    const status = await call<GdocsStatus>('disconnect');
    setState({ status, busy: null });
  } catch (err) {
    setState({ busy: null, error: errMsg(err) });
  }
}

let syncTimer: number | null = null;
let syncInFlight: Promise<void> | null = null;
let syncAgain = false;

export async function syncGoogleDocsNow(manual = false): Promise<void> {
  if (syncTimer !== null) {
    window.clearTimeout(syncTimer);
    syncTimer = null;
  }
  // Coalesce: one request at a time; a save during a sync schedules one more.
  if (syncInFlight) {
    syncAgain = true;
    return syncInFlight;
  }
  if (manual) setState({ busy: 'syncing', error: null });
  syncInFlight = call<GdocsStatus>('sync')
    .then((status) => setState({ status, busy: null }))
    .catch((err) => setState({ busy: null, error: manual ? errMsg(err) : state.error }))
    .finally(() => {
      syncInFlight = null;
      if (syncAgain) {
        syncAgain = false;
        requestGoogleDocsSync();
      }
    });
  return syncInFlight;
}

function isConnectedHint(): boolean {
  if (state.status) return state.status.connected;
  try {
    return localStorage.getItem(CONNECTED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Debounced "the journal changed" ping — called after every vision write.
 *  A no-op for users who never linked a doc (no network round-trip). */
export function requestGoogleDocsSync(): void {
  if (typeof window === 'undefined' || !isConnectedHint()) return;
  if (syncTimer !== null) window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => {
    syncTimer = null;
    void syncGoogleDocsNow();
  }, SYNC_DEBOUNCE_MS);
}

// Leaving the app with a sync still pending → flush it now (keepalive fetch
// survives the page being hidden) so the doc never misses the last sentence.
if (typeof window !== 'undefined') {
  const flush = () => {
    if (syncTimer === null) return;
    window.clearTimeout(syncTimer);
    syncTimer = null;
    void call('sync', {}, true).catch(() => {});
  };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}
