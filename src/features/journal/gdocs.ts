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
// (access only to files this app creates — never the rest of the Drive), with
// offline access so Google hands back a refresh token. The token goes straight
// to the server and is stored in a table no browser can read (see migration
// 0055); the browser only ever sees status (connected / doc link / last sync).
// ============================================================================
import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../../lib/supabase';

const API = '/api/gdocs';
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const PENDING_KEY = 'gdocs:connect-pending';
const CONNECTED_KEY = 'gdocs:connected';
const SYNC_DEBOUNCE_MS = 6000;

export type GdocsStatus = {
  connected: boolean;
  docUrl: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
};

type State = {
  status: GdocsStatus | null; // null = not loaded yet
  busy: 'connecting' | 'syncing' | 'disconnecting' | null;
  error: string | null;
};

// ─── Tiny shared store (User row + Journal sheet read the same state) ──────

let state: State = { status: null, busy: null, error: null };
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

export function useGoogleDocs() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    if (state.status === null && !loadingStatus) void refreshGoogleDocsStatus();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return {
    ...state,
    connect: startGoogleDocsConnect,
    disconnect: disconnectGoogleDocs,
    syncNow: () => syncGoogleDocsNow(true),
    refresh: refreshGoogleDocsStatus,
  };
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
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

/** Sign-out: forget the previous user's link state. */
export function resetGoogleDocsState(): void {
  state = { status: null, busy: null, error: null };
  try {
    localStorage.removeItem(CONNECTED_KEY);
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

let loadingStatus = false;
export async function refreshGoogleDocsStatus(): Promise<void> {
  loadingStatus = true;
  try {
    const status = await call<GdocsStatus>('status');
    setState({ status });
  } catch (err) {
    // Server not configured / offline — show "not connected" rather than spin.
    setState({
      status: state.status ?? {
        connected: false,
        docUrl: null,
        lastSyncedAt: null,
        lastError: null,
      },
      error: state.status ? state.error : String((err as Error).message ?? err),
    });
  } finally {
    loadingStatus = false;
  }
}

/** Kick off the OAuth round-trip that grants `drive.file` + offline access.
 *  Lands back on /journal, where the session handler below finishes it. */
export async function startGoogleDocsConnect(): Promise<void> {
  setState({ busy: 'connecting', error: null });
  try {
    sessionStorage.setItem(PENDING_KEY, '1');
  } catch {
    /* ignore */
  }
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${window.location.origin}/journal`,
      scopes: DRIVE_FILE_SCOPE,
      // offline + consent → Google returns a refresh token every time.
      queryParams: { access_type: 'offline', prompt: 'consent' },
    },
  });
  if (error) setState({ busy: null, error: error.message });
}

/**
 * Called with every session the auth layer sees. If we're returning from the
 * "connect Google Docs" round-trip, hand the provider refresh token to the
 * server (once) and create + fill the doc.
 */
export function handleAuthSessionForGoogleDocs(session: Session | null): void {
  let pending = false;
  try {
    pending = sessionStorage.getItem(PENDING_KEY) === '1';
  } catch {
    /* ignore */
  }
  if (!pending || !session) return;
  const refreshToken = session.provider_refresh_token;
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    /* ignore */
  }
  if (!refreshToken) {
    setState({
      busy: null,
      error: 'Google לא החזיר הרשאת גישה. נסה שוב.',
    });
    return;
  }
  setState({ busy: 'connecting', error: null });
  void call<GdocsStatus>('connect', { refresh_token: refreshToken })
    .then((status) => setState({ status, busy: null }))
    .catch((err) =>
      setState({ busy: null, error: String((err as Error).message ?? err) }),
    );
}

export async function disconnectGoogleDocs(): Promise<void> {
  setState({ busy: 'disconnecting', error: null });
  try {
    const status = await call<GdocsStatus>('disconnect');
    setState({ status, busy: null });
  } catch (err) {
    setState({ busy: null, error: String((err as Error).message ?? err) });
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
    .catch((err) =>
      setState({ busy: null, error: String((err as Error).message ?? err) }),
    )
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
// survives the page being hidden / closed) so the doc never misses the last
// sentence written.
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
