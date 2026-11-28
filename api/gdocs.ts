// ============================================================================
// api/gdocs — the Google Docs journal mirror (Vercel serverless, Node runtime).
// ----------------------------------------------------------------------------
// POST { action } with `Authorization: Bearer <user's Supabase access token>`:
//   • status      → { connected, docUrl, docName, lastSyncedAt, lastError }
//   • connect     → body.refresh_token (from the OAuth round-trip that added the
//                   drive.file scope) + optional body.doc_id. Stored
//                   server-side, then a first sync fills the doc:
//                     – no doc_id → a NEW doc is created;
//                     – doc_id    → an EXISTING doc the user chose in the
//                                   Google Picker (drive.file grants access to
//                                   exactly that file). Its content is replaced
//                                   by the journal — the app warns about that
//                                   and asks for confirmation first.
//   • sync        → re-render the user's WHOLE journal (every non-empty
//                   vision_entries row) as HTML and replace the doc's content
//                   via a Drive import (HTML → Google Doc conversion). A full
//                   re-render each time is what makes the doc a 1:1 mirror —
//                   edits, deletions and new entries all land identically.
//   • disconnect  → revoke the Google grant + forget it. The doc itself stays
//                   in the user's Drive (it's theirs).
//
// Scope is drive.file: the app can only see/edit files IT created — never the
// rest of the user's Drive.
//
// Secrets (Vercel env): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
// GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET — the SAME OAuth client Supabase's
// Google provider uses (a refresh token is bound to the client that minted it).
//
// The timeline grouping + labels are a PORT of src/features/journal/timeline.ts
// (kept in this single file on purpose — Vercel functions are bundled per
// file). Keep the two in sync so the doc reads exactly like the "יומן" screen.
// ============================================================================
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const DOC_NAME = 'יומן — פרויקט מחויבות לעצמי';
const TZ = 'Asia/Jerusalem';

type Status = {
  connected: boolean;
  docUrl: string | null;
  docName: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  /** false = this deployment isn't configured for Google Docs (env missing). */
  available?: boolean;
};

type LinkRow = {
  user_id: string;
  refresh_token: string;
  doc_id: string | null;
  doc_url: string | null;
  doc_name: string | null;
  last_synced_at: string | null;
  last_error: string | null;
};

const DISCONNECTED: Status = {
  connected: false,
  docUrl: null,
  docName: null,
  lastSyncedAt: null,
  lastError: null,
};

function toStatus(row: LinkRow | null): Status {
  if (!row) return DISCONNECTED;
  return {
    connected: true,
    docUrl: row.doc_url,
    docName: row.doc_name,
    lastSyncedAt: row.last_synced_at,
    lastError: row.last_error,
  };
}

// ─── Google OAuth / Drive ───────────────────────────────────────────────────

class GoogleRevoked extends Error {}

/** A Drive/Docs failure with a message the USER can act on (Hebrew). */
class DriveError extends Error {}

/** Turn a Google API error response into an actionable message. */
async function driveError(where: string, res: Response): Promise<DriveError> {
  const text = await res.text().catch(() => '');
  console.error(`[gdocs] ${where}: ${res.status} ${text.slice(0, 500)}`);
  if (res.status === 403 && /accessNotConfigured|SERVICE_DISABLED|has not been used|is disabled/i.test(text)) {
    return new DriveError('Google Drive API לא מופעל בפרויקט ב-Google Cloud');
  }
  if (res.status === 403 && /insufficient|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(text)) {
    return new DriveError('חסרה הרשאת גישה ל-Drive — נתק וחבר מחדש');
  }
  if (res.status === 429 || res.status >= 500) {
    return new DriveError('Google לא זמין כרגע — ננסה שוב בשמירה הבאה');
  }
  return new DriveError('הסנכרון ל-Google Docs נכשל');
}

async function accessTokenFrom(refreshToken: string): Promise<string> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID ?? '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    error?: string;
  };
  if (json.error === 'invalid_grant') throw new GoogleRevoked('revoked');
  if (!res.ok || !json.access_token) {
    throw new Error(`google token: ${json.error ?? res.status}`);
  }
  return json.access_token;
}

type DocInfo = { id: string; url: string; name: string };

const GDOC_MIME = 'application/vnd.google-apps.document';

/** The Google Doc's id + link + title if it still exists, isn't in the trash
 *  and really is a Google Doc — else null. */
async function existingDoc(token: string, docId: string): Promise<DocInfo | null> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(docId)}?fields=id,name,mimeType,trashed,webViewLink`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (res.status === 404) return null;
  if (!res.ok) throw await driveError('get', res);
  const f = (await res.json()) as {
    id: string;
    name?: string;
    mimeType?: string;
    trashed?: boolean;
    webViewLink?: string;
  };
  if (f.trashed || f.mimeType !== GDOC_MIME) return null;
  return {
    id: f.id,
    url: f.webViewLink ?? `https://docs.google.com/document/d/${f.id}/edit`,
    name: f.name || DOC_NAME,
  };
}

async function createDoc(token: string, html: string): Promise<DocInfo> {
  const boundary = `----journal${Date.now().toString(36)}`;
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    JSON.stringify({ name: DOC_NAME, mimeType: GDOC_MIME }) +
    `\r\n--${boundary}\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n` +
    html +
    `\r\n--${boundary}--`;
  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );
  if (!res.ok) throw await driveError('create', res);
  const f = (await res.json()) as { id: string; webViewLink?: string };
  return {
    id: f.id,
    url: f.webViewLink ?? `https://docs.google.com/document/d/${f.id}/edit`,
    name: DOC_NAME,
  };
}

/** Replace the doc's entire content with freshly-converted HTML. */
async function replaceDoc(token: string, docId: string, html: string): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(docId)}?uploadType=media`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'text/html; charset=UTF-8',
      },
      body: html,
    },
  );
  if (!res.ok) throw await driveError('update', res);
}

async function revoke(refreshToken: string): Promise<void> {
  await fetch(
    `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refreshToken)}`,
    { method: 'POST' },
  ).catch(() => {});
}

// ─── Timeline (PORT of src/features/journal/timeline.ts) ────────────────────

type Scope = 'yearly' | 'monthly' | 'weekly' | 'daily';
type EntryRow = { scope: Scope; period_key: string; icon: string | null; content: unknown };
type Item = {
  scope: Scope;
  icon: string | null;
  content: unknown;
  sortKey: string;
  year: number;
  month: number;
  title: string;
};

const HEB_MONTHS = [
  'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
  'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר',
];
const HEB_WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const KIND_LABEL: Record<Scope, string> = {
  daily: 'יומן',
  weekly: 'חזון שבועי',
  monthly: 'חזון חודשי',
  yearly: 'חזון שנתי',
};

function ymd(key: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  return m ? { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) } : null;
}

function weekTitle(key: string): string {
  const s = ymd(key);
  if (!s) return 'שבוע';
  const t = new Date(Date.UTC(s.y, s.m, s.d + 6));
  const e = { m: t.getUTCMonth(), d: t.getUTCDate() };
  if (e.m === s.m) return `שבוע ${s.d}–${e.d} ב${HEB_MONTHS[s.m]}`;
  return `שבוע ${s.d} ב${HEB_MONTHS[s.m]} – ${e.d} ב${HEB_MONTHS[e.m]}`;
}

function dayTitle(key: string): string {
  const p = ymd(key);
  if (!p) return 'יום';
  const wd = new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay();
  return `יום ${HEB_WEEKDAYS[wd]}, ${p.d} ב${HEB_MONTHS[p.m]}`;
}

function isEmpty(content: unknown): boolean {
  let has = false;
  const walk = (n: unknown): void => {
    if (has || !n || typeof n !== 'object') return;
    const x = n as { type?: string; text?: string; content?: unknown[] };
    if (x.type === 'text' && typeof x.text === 'string' && x.text.trim()) {
      has = true;
      return;
    }
    if (Array.isArray(x.content)) x.content.forEach(walk);
  };
  walk(content);
  return !has;
}

function toItems(rows: EntryRow[]): Item[] {
  const out: Item[] = [];
  for (const r of rows) {
    if (isEmpty(r.content)) continue;
    const key = r.period_key;
    if (r.scope === 'yearly') {
      const y = Number(key);
      if (!Number.isFinite(y)) continue;
      out.push({ ...r, sortKey: `${key}-99-99`, year: y, month: -1, title: `חזון שנתי ${key}` });
    } else if (r.scope === 'monthly') {
      const m = /^(\d{4})-(\d{2})$/.exec(key);
      if (!m) continue;
      const mi = Number(m[2]) - 1;
      out.push({ ...r, sortKey: `${key}-99`, year: Number(m[1]), month: mi, title: `חזון חודשי · ${HEB_MONTHS[mi]}` });
    } else {
      const p = ymd(key);
      if (!p) continue;
      out.push({
        ...r,
        sortKey: key,
        year: p.y,
        month: p.m,
        title: r.scope === 'weekly' ? weekTitle(key) : dayTitle(key),
      });
    }
  }
  out.sort((a, b) => {
    if (a.year !== b.year) return b.year - a.year;
    if (a.sortKey !== b.sortKey) return a.sortKey < b.sortKey ? 1 : -1;
    return a.scope === 'daily' ? -1 : 1;
  });
  return out;
}

// ─── Tiptap JSON → HTML (RTL) ───────────────────────────────────────────────

type PM = {
  type?: string;
  text?: string;
  marks?: { type?: string; attrs?: Record<string, unknown> }[];
  attrs?: Record<string, unknown>;
  content?: PM[];
};

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const P = 'dir="rtl" style="direction:rtl;text-align:right;"';

function inline(nodes: PM[] | undefined): string {
  if (!Array.isArray(nodes)) return '';
  return nodes
    .map((n) => {
      if (n.type === 'hardBreak') return '<br>';
      if (n.type === 'text' && typeof n.text === 'string') {
        let h = esc(n.text);
        for (const m of n.marks ?? []) {
          if (m.type === 'bold') h = `<b>${h}</b>`;
          else if (m.type === 'italic') h = `<i>${h}</i>`;
          else if (m.type === 'underline') h = `<u>${h}</u>`;
          else if (m.type === 'strike') h = `<s>${h}</s>`;
          else if (m.type === 'highlight') {
            const c = typeof m.attrs?.color === 'string' ? m.attrs.color : '#fde68a';
            h = `<span style="background-color:${esc(c)};">${h}</span>`;
          }
        }
        return h;
      }
      return inline(n.content);
    })
    .join('');
}

function block(n: PM): string {
  switch (n.type) {
    case 'paragraph': {
      const h = inline(n.content);
      return `<p ${P}>${h || '&nbsp;'}</p>`;
    }
    case 'heading':
      return `<p ${P}><b>${inline(n.content)}</b></p>`;
    case 'bulletList':
    case 'orderedList': {
      const tag = n.type === 'bulletList' ? 'ul' : 'ol';
      const items = (n.content ?? [])
        .map((li) => `<li ${P}>${(li.content ?? []).map((b) => inline(b.content)).join('<br>')}</li>`)
        .join('');
      return `<${tag} dir="rtl">${items}</${tag}>`;
    }
    case 'taskList':
      return (n.content ?? [])
        .map(
          (li) =>
            `<p ${P}>${li.attrs?.checked === true ? '☑' : '☐'} ${(li.content ?? [])
              .map((b) => inline(b.content))
              .join(' ')}</p>`,
        )
        .join('');
    case 'visionQuestion':
      return typeof n.attrs?.text === 'string'
        ? `<p ${P}><b><i>${esc(n.attrs.text)}</i></b></p>`
        : '';
    case 'visionImage':
      return `<p ${P}><i>[תמונה]</i></p>`;
    default:
      return Array.isArray(n.content) ? `<p ${P}>${inline(n.content)}</p>` : '';
  }
}

function contentHtml(content: unknown): string {
  const doc = content as PM | null;
  if (!doc || !Array.isArray(doc.content)) return '';
  return doc.content.map(block).join('');
}

/** A raw emoji icon is worth carrying into the doc; a Lucide icon NAME isn't. */
function iconPrefix(icon: string | null): string {
  if (!icon || /^[A-Za-z0-9]+$/.test(icon)) return '';
  return `${esc(icon)} `;
}

function entryHtml(it: Item, level: 'h2' | 'h3'): string {
  return (
    `<${level} ${P}>${iconPrefix(it.icon)}${esc(it.title)}</${level}>` +
    `<p ${P}><span style="color:#7a8a80;font-size:9pt;">${KIND_LABEL[it.scope]}</span></p>` +
    contentHtml(it.content) +
    `<p ${P}>&nbsp;</p>`
  );
}

function renderJournalHtml(rows: EntryRow[]): string {
  const items = toItems(rows);
  const stamp = new Intl.DateTimeFormat('he-IL', {
    timeZone: TZ,
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(new Date());

  let body =
    `<h1 ${P}>${esc(DOC_NAME)}</h1>` +
    `<p ${P}><span style="color:#7a8a80;">גיבוי אוטומטי מהאפליקציה · עודכן ${esc(stamp)}</span></p>` +
    `<p ${P}><span style="color:#7a8a80;">המסמך הזה הוא שכפול של היומן באפליקציה ומתעדכן אוטומטית. שינויים שנעשים כאן יוחלפו בסנכרון הבא — כתוב באפליקציה.</span></p>`;

  if (items.length === 0) {
    body += `<p ${P}>עוד לא נכתב כלום ביומן.</p>`;
  }

  let year: number | null = null;
  let month: number | null = null;
  for (const it of items) {
    if (it.year !== year) {
      year = it.year;
      month = null;
      body += `<h1 ${P}>${year}</h1>`;
    }
    if (it.scope === 'yearly') {
      body += entryHtml(it, 'h2');
      continue;
    }
    if (it.month !== month) {
      month = it.month;
      body += `<h2 ${P}>${HEB_MONTHS[it.month]} ${it.year}</h2>`;
    }
    body += entryHtml(it, 'h3');
  }

  return `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"></head><body dir="rtl" style="direction:rtl;">${body}</body></html>`;
}

// ─── Actions ────────────────────────────────────────────────────────────────

async function loadLink(db: SupabaseClient, userId: string): Promise<LinkRow | null> {
  const { data, error } = await db
    .from('google_docs_links')
    .select('user_id, refresh_token, doc_id, doc_url, doc_name, last_synced_at, last_error')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return (data as LinkRow | null) ?? null;
}

async function sync(db: SupabaseClient, link: LinkRow): Promise<Status> {
  let token: string;
  try {
    token = await accessTokenFrom(link.refresh_token);
  } catch (err) {
    if (err instanceof GoogleRevoked) {
      // The user removed the app's access in their Google account → forget the
      // link so the UI offers to reconnect.
      await db.from('google_docs_links').delete().eq('user_id', link.user_id);
      return { ...DISCONNECTED, lastError: 'הגישה ל-Google בוטלה — חבר מחדש' };
    }
    throw err;
  }

  const { data: rows, error } = await db
    .from('vision_entries')
    .select('scope, period_key, icon, content')
    .eq('user_id', link.user_id);
  if (error) throw error;
  const html = renderJournalHtml((rows ?? []) as EntryRow[]);

  // Re-use the doc if it's still there; recreate it if the user deleted it.
  let doc = link.doc_id ? await existingDoc(token, link.doc_id) : null;
  if (doc) await replaceDoc(token, doc.id, html);
  else doc = await createDoc(token, html);

  const now = new Date().toISOString();
  await db
    .from('google_docs_links')
    .update({
      doc_id: doc.id,
      doc_url: doc.url,
      doc_name: doc.name,
      last_synced_at: now,
      last_error: null,
    })
    .eq('user_id', link.user_id);
  return {
    connected: true,
    docUrl: doc.url,
    docName: doc.name,
    lastSyncedAt: now,
    lastError: null,
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method not allowed' });
    return;
  }
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const configured = !!(
    url &&
    serviceKey &&
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET
  );
  if (!configured) {
    // Not set up yet: `status` answers normally (so the UI can say "בקרוב"
    // instead of offering a button that can only fail); everything else 503s.
    const action = (req.body as { action?: string } | undefined)?.action;
    if (action === 'status') res.status(200).json({ ...DISCONNECTED, available: false });
    else res.status(503).json({ error: 'הגיבוי ל-Google Docs עוד לא זמין' });
    return;
  }
  if (!url || !serviceKey) return; // narrowed above — keeps TS happy
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });

  // Authenticate the caller from THEIR Supabase session — every action is
  // scoped to that user id; a body can never name another user.
  const jwt = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth, error: authErr } = await db.auth.getUser(jwt);
  if (authErr || !auth.user) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }
  const userId = auth.user.id;
  const body = (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {}) as {
    action?: string;
    refresh_token?: string;
    doc_id?: string;
  };

  try {
    switch (body.action) {
      case 'status': {
        res.status(200).json(toStatus(await loadLink(db, userId)));
        return;
      }
      case 'connect': {
        const refreshToken = body.refresh_token;
        if (typeof refreshToken !== 'string' || !refreshToken) {
          res.status(400).json({ error: 'missing refresh_token' });
          return;
        }
        // Prove the token works before storing it.
        const token = await accessTokenFrom(refreshToken);
        // The user picked an existing doc → it must be a live Google Doc this
        // grant can reach (drive.file: only files the user picked / we made).
        let chosen: DocInfo | null = null;
        if (typeof body.doc_id === 'string' && body.doc_id) {
          try {
            chosen = await existingDoc(token, body.doc_id);
          } catch {
            chosen = null;
          }
          if (!chosen) {
            res.status(400).json({ error: 'לא הצלחנו לפתוח את המסמך שנבחר — נסה לבחור שוב' });
            return;
          }
        }
        const { error } = await db.from('google_docs_links').upsert(
          {
            user_id: userId,
            refresh_token: refreshToken,
            // The user's explicit choice: the picked doc, or none → the first
            // sync creates a NEW doc.
            doc_id: chosen?.id ?? null,
            doc_url: chosen?.url ?? null,
            doc_name: chosen?.name ?? null,
            connected_at: new Date().toISOString(),
            last_synced_at: null,
            last_error: null,
          },
          { onConflict: 'user_id' },
        );
        if (error) throw error;
        const link = (await loadLink(db, userId)) as LinkRow;
        try {
          res.status(200).json(await sync(db, link));
        } catch (err) {
          // Linked, but the first doc couldn't be written (e.g. Drive API off).
          // Keep the link and surface why — the next save / "סנכרן עכשיו"
          // retries once the cause is fixed.
          if (!(err instanceof DriveError)) console.error('[gdocs] first sync', err);
          const msg = err instanceof DriveError ? err.message : 'יצירת המסמך נכשלה';
          await db.from('google_docs_links').update({ last_error: msg }).eq('user_id', userId);
          res.status(200).json({ ...toStatus(link), lastError: msg });
        }
        return;
      }
      case 'sync': {
        const link = await loadLink(db, userId);
        if (!link) {
          res.status(200).json(DISCONNECTED);
          return;
        }
        try {
          res.status(200).json(await sync(db, link));
        } catch (err) {
          if (!(err instanceof DriveError)) console.error('[gdocs] sync', err);
          const msg = err instanceof DriveError ? err.message : 'הסנכרון האחרון נכשל';
          await db.from('google_docs_links').update({ last_error: msg }).eq('user_id', userId);
          res.status(200).json({ ...toStatus(link), lastError: msg });
        }
        return;
      }
      case 'disconnect': {
        const link = await loadLink(db, userId);
        if (link) {
          await revoke(link.refresh_token);
          await db.from('google_docs_links').delete().eq('user_id', userId);
        }
        res.status(200).json(DISCONNECTED);
        return;
      }
      default:
        res.status(400).json({ error: 'unknown action' });
    }
  } catch (err) {
    if (err instanceof GoogleRevoked) {
      res.status(400).json({ error: 'Google דחה את ההרשאה — נסה להתחבר שוב' });
      return;
    }
    console.error('[gdocs]', err);
    res.status(500).json({ error: 'שגיאה בחיבור ל-Google Docs' });
  }
}
