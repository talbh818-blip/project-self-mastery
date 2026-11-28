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
//                   vision_entries row) with the Google Docs API:
//                     – ONLY one tab per year, newest year first (no intro
//                       tab); inside a year, entries in writing order
//                       (oldest → newest).
//                   Each entry = a one-line header (full date · kind, 14pt on
//                   "light green 3", the same for every kind) + its text
//                   (10pt). NO heading styles, so
//                   Docs builds no outline clutter. A year tab whose text did
//                   not change is left alone; the rest is rewritten, which is
//                   what keeps the doc a 1:1 mirror.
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
// The period labels/rules mirror src/features/journal/timeline.ts (kept in
// this single file on purpose — Vercel functions are bundled per file).
// Needs the Google Drive API AND the Google Docs API enabled in Cloud.
// ============================================================================
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const DOC_NAME = 'יומן — פרויקט מחויבות לעצמי';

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
    return new DriveError(
      /docs\.googleapis\.com/i.test(text)
        ? 'Google Docs API לא מופעל בפרויקט ב-Google Cloud'
        : 'Google Drive API לא מופעל בפרויקט ב-Google Cloud',
    );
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

/** A new, empty Google Doc in the user's Drive (the Docs API fills it). */
async function createDoc(token: string): Promise<DocInfo> {
  const res = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,webViewLink', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: DOC_NAME, mimeType: GDOC_MIME }),
  });
  if (!res.ok) throw await driveError('create', res);
  const f = (await res.json()) as { id: string; webViewLink?: string };
  return {
    id: f.id,
    url: f.webViewLink ?? `https://docs.google.com/document/d/${f.id}/edit`,
    name: DOC_NAME,
  };
}

async function revoke(refreshToken: string): Promise<void> {
  await fetch(
    `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refreshToken)}`,
    { method: 'POST' },
  ).catch(() => {});
}

// ─── Journal model (server-side cousin of src/features/journal/timeline.ts) ─
// The DOC reads like a diary: one tab per year, entries in writing order
// (oldest → newest inside the year). The app's screen is newest-first; the
// labels/period math below follow the same rules as timeline.ts.

type Scope = 'yearly' | 'monthly' | 'weekly' | 'daily';
type EntryRow = { scope: Scope; period_key: string; icon: string | null; content: unknown };
type Item = {
  scope: Scope;
  icon: string | null;
  content: unknown;
  /** Ascending sort key inside its year. */
  sortKey: string;
  year: number;
  /** Full date, e.g. "יום שישי, 28 בנובמבר 2026". */
  dateLabel: string;
};

const HEB_MONTHS = [
  'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
  'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר',
];
const HEB_WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const KIND_LABEL: Record<Scope, string> = {
  daily: 'journaling',
  weekly: 'חזון שבועי',
  monthly: 'חזון חודשי',
  yearly: 'חזון שנתי',
};

type RGB = { red: number; green: number; blue: number };
const hex = (h: string): RGB => ({
  red: parseInt(h.slice(1, 3), 16) / 255,
  green: parseInt(h.slice(3, 5), 16) / 255,
  blue: parseInt(h.slice(5, 7), 16) / 255,
});
/** Every entry header sits on the same soft green — Google Docs' palette
 *  "light green 3" (owner's call, 28.11.2026: all headers one colour). */
const HEADER_BG = hex('#d9ead3');
const GREY = hex('#6f7a74');

function ymd(key: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  return m ? { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) } : null;
}

/** "שבוע 22–28 בנובמבר 2026" / "שבוע 29 בנובמבר – 5 בדצמבר 2026". */
function weekLabel(key: string): string {
  const s = ymd(key);
  if (!s) return 'שבוע';
  const t = new Date(Date.UTC(s.y, s.m, s.d + 6));
  const e = { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() };
  if (e.y !== s.y) return `שבוע ${s.d} ב${HEB_MONTHS[s.m]} ${s.y} – ${e.d} ב${HEB_MONTHS[e.m]} ${e.y}`;
  if (e.m === s.m) return `שבוע ${s.d}–${e.d} ב${HEB_MONTHS[s.m]} ${s.y}`;
  return `שבוע ${s.d} ב${HEB_MONTHS[s.m]} – ${e.d} ב${HEB_MONTHS[e.m]} ${s.y}`;
}

/** "יום שישי, 28 בנובמבר 2026". */
function dayLabel(key: string): string {
  const p = ymd(key);
  if (!p) return 'יום';
  const wd = new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay();
  return `יום ${HEB_WEEKDAYS[wd]}, ${p.d} ב${HEB_MONTHS[p.m]} ${p.y}`;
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
    if (x.type === 'visionImage') {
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
      out.push({ ...r, sortKey: `${key}-00-00`, year: y, dateLabel: key });
    } else if (r.scope === 'monthly') {
      const m = /^(\d{4})-(\d{2})$/.exec(key);
      if (!m) continue;
      const mi = Number(m[2]) - 1;
      // '-00' → the month's vision opens the month.
      out.push({ ...r, sortKey: `${key}-00`, year: Number(m[1]), dateLabel: `${HEB_MONTHS[mi]} ${m[1]}` });
    } else {
      const p = ymd(key);
      if (!p) continue;
      out.push({
        ...r,
        // A week's vision opens its week (before that Sunday's journaling).
        sortKey: `${key}-${r.scope === 'weekly' ? 0 : 1}`,
        year: p.y,
        dateLabel: r.scope === 'weekly' ? weekLabel(key) : dayLabel(key),
      });
    }
  }
  out.sort((a, b) => a.year - b.year || (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
  return out;
}

// ─── Tiptap JSON → plain paragraphs + styles (Docs API) ────────────────────

type Run = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  size?: number;
  color?: RGB;
  bg?: RGB;
};
type Bullet = 'BULLET_DISC_CIRCLE_SQUARE' | 'NUMBERED_DECIMAL_ALPHA_ROMAN';
type Para = {
  runs: Run[];
  bullet?: Bullet;
  /** Paragraphs of ONE list share a group id (each list gets its own bullets). */
  listGroup?: number;
  spaceAbove?: number;
  spaceBelow?: number;
};

type PM = {
  type?: string;
  text?: string;
  marks?: { type?: string; attrs?: Record<string, unknown> }[];
  attrs?: Record<string, unknown>;
  content?: PM[];
};

/** Control chars (incl. newlines) would split paragraphs / break indices. */
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, ' ');

function cssColor(v: unknown): RGB | undefined {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? hex(v) : undefined;
}

/** Inline nodes → lines of runs (a hardBreak starts a new line/paragraph). */
function inlineLines(nodes: PM[] | undefined, base: Partial<Run> = {}): Run[][] {
  const lines: Run[][] = [[]];
  for (const n of nodes ?? []) {
    if (n.type === 'hardBreak') {
      lines.push([]);
    } else if (n.type === 'text' && typeof n.text === 'string') {
      const r: Run = { ...base, text: clean(n.text) };
      for (const m of n.marks ?? []) {
        if (m.type === 'bold') r.bold = true;
        else if (m.type === 'italic') r.italic = true;
        else if (m.type === 'underline') r.underline = true;
        else if (m.type === 'strike') r.strike = true;
        else if (m.type === 'highlight') r.bg = cssColor(m.attrs?.color) ?? hex('#fde68a');
      }
      lines[lines.length - 1].push(r);
    } else if (Array.isArray(n.content)) {
      const sub = inlineLines(n.content, base);
      lines[lines.length - 1].push(...sub[0]);
      lines.push(...sub.slice(1));
    }
  }
  return lines;
}

let listSeq = 0;

function blockParas(n: PM): Para[] {
  switch (n.type) {
    case 'paragraph':
      return inlineLines(n.content).map((runs) => ({ runs }));
    case 'heading':
      return inlineLines(n.content, { bold: true }).map((runs) => ({ runs }));
    case 'bulletList':
    case 'orderedList': {
      const bullet: Bullet =
        n.type === 'bulletList' ? 'BULLET_DISC_CIRCLE_SQUARE' : 'NUMBERED_DECIMAL_ALPHA_ROMAN';
      const listGroup = ++listSeq;
      const out: Para[] = [];
      for (const li of n.content ?? []) {
        for (const b of li.content ?? []) {
          if (b.type === 'bulletList' || b.type === 'orderedList') {
            out.push(...blockParas(b)); // nested list → its own (flat) list
          } else {
            for (const runs of inlineLines(b.content)) out.push({ runs, bullet, listGroup });
          }
        }
      }
      return out;
    }
    case 'taskList':
      return (n.content ?? []).map((li) => {
        const runs: Run[] = [{ text: li.attrs?.checked === true ? '☑ ' : '☐ ' }];
        for (const b of li.content ?? []) runs.push(...inlineLines(b.content).flat());
        return { runs };
      });
    case 'visionQuestion':
      return typeof n.attrs?.text === 'string'
        ? [{ runs: [{ text: clean(n.attrs.text), bold: true, italic: true }] }]
        : [];
    case 'visionImage':
      return [{ runs: [{ text: '[תמונה]', italic: true, color: GREY }] }];
    default:
      if (!Array.isArray(n.content)) return [];
      // Block containers (blockquote …) → their blocks; inline-only → a line.
      return n.content.some((c) => c.type === 'paragraph' || c.type?.endsWith('List'))
        ? n.content.flatMap(blockParas)
        : inlineLines(n.content).map((runs) => ({ runs }));
  }
}

const paraText = (p: Para) => p.runs.map((r) => r.text).join('');

/** Entry body: no leading/trailing blank lines, at most one blank in a row. */
function contentParas(content: unknown): Para[] {
  const doc = content as PM | null;
  const all = Array.isArray(doc?.content) ? doc.content.flatMap(blockParas) : [];
  const out: Para[] = [];
  for (const p of all) {
    const blank = paraText(p).trim() === '' && !p.bullet;
    if (blank && (out.length === 0 || paraText(out[out.length - 1]).trim() === '')) continue;
    out.push(blank ? { runs: [] } : p);
  }
  while (out.length && paraText(out[out.length - 1]).trim() === '') out.pop();
  return out;
}

/** A raw emoji icon is worth carrying into the doc; a Lucide icon NAME isn't. */
function iconPrefix(icon: string | null): string {
  if (!icon || /^[A-Za-z0-9]+$/.test(icon)) return '';
  return `${clean(icon)} `;
}

/** Only used while the journal is still empty (a doc needs one tab). */
const EMPTY_TAB_TITLE = 'יומן';
const EMPTY_PARAS: Para[] = [
  { runs: [{ text: DOC_NAME, bold: true, size: 18 }], spaceBelow: 6 },
  { runs: [{ text: 'עוד לא נכתב כלום ביומן.', color: GREY }] },
];

function yearParas(year: number, items: Item[]): Para[] {
  const paras: Para[] = [{ runs: [{ text: String(year), bold: true, size: 20 }], spaceBelow: 4 }];
  for (const it of items) {
    const bg = HEADER_BG;
    paras.push({
      runs: [
        { text: ` ${iconPrefix(it.icon)}${it.dateLabel}`, bold: true, size: 14, bg },
        { text: ` · ${KIND_LABEL[it.scope]} `, size: 14, bg },
      ],
      spaceAbove: 18,
      spaceBelow: 6,
    });
    paras.push(...contentParas(it.content));
  }
  return paras;
}

// ─── Google Docs API: one intro tab + one tab per year ─────────────────────

type DocTab = {
  tabProperties: { tabId: string; title?: string };
  childTabs?: DocTab[];
  documentTab?: {
    body?: {
      content?: {
        endIndex?: number;
        paragraph?: {
          elements?: {
            textRun?: {
              content?: string;
              textStyle?: { backgroundColor?: { color?: { rgbColor?: Partial<RGB> } } };
            };
          }[];
        };
      }[];
    };
  };
};

const DOCS_API = 'https://docs.googleapis.com/v1/documents';

async function getDocTabs(token: string, docId: string): Promise<DocTab[]> {
  const res = await fetch(`${DOCS_API}/${encodeURIComponent(docId)}?includeTabsContent=true`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw await driveError('docs get', res);
  return ((await res.json()) as { tabs?: DocTab[] }).tabs ?? [];
}

type BatchReply = { addDocumentTab?: { tabProperties?: { tabId?: string } } };

async function batchUpdate(token: string, docId: string, requests: unknown[]): Promise<BatchReply[]> {
  if (requests.length === 0) return [];
  const res = await fetch(`${DOCS_API}/${encodeURIComponent(docId)}:batchUpdate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }),
  });
  if (!res.ok) throw await driveError('docs update', res);
  return ((await res.json()) as { replies?: BatchReply[] }).replies ?? [];
}

/** End index of a tab's body (an empty tab is a lone "\n" → 2). */
function tabEnd(t: DocTab): number {
  const c = t.documentTab?.body?.content ?? [];
  return c.length ? (c[c.length - 1].endIndex ?? 2) : 2;
}

/** A tab's current plain text (to skip rewriting years that didn't change). */
function tabText(t: DocTab): string {
  let s = '';
  for (const el of t.documentTab?.body?.content ?? []) {
    for (const e of el.paragraph?.elements ?? []) s += e.textRun?.content ?? '';
  }
  return s;
}

const toHex = (c: Partial<RGB>) =>
  `#${[c.red, c.green, c.blue].map((v) => Math.round((v ?? 0) * 255).toString(16).padStart(2, '0')).join('')}`;

/** The background colours used in a tab — so a style change (e.g. the header
 *  colour) still rewrites a year whose TEXT didn't change. */
function tabBgs(t: DocTab): string {
  const set = new Set<string>();
  for (const el of t.documentTab?.body?.content ?? []) {
    for (const e of el.paragraph?.elements ?? []) {
      const c = e.textRun?.textStyle?.backgroundColor?.color?.rgbColor;
      if (c && (e.textRun?.content ?? '').trim()) set.add(toHex(c));
    }
  }
  return [...set].sort().join(',');
}

/** The last paragraph must carry text so whole-tab ranges reach it. */
function trimTail(paras: Para[]): Para[] {
  const list = [...paras];
  while (list.length && paraText(list[list.length - 1]) === '') list.pop();
  return list;
}

const parasText = (paras: Para[]) => trimTail(paras).map(paraText).join('\n');

const parasBgs = (paras: Para[]) =>
  [
    ...new Set(
      trimTail(paras).flatMap((p) => p.runs.filter((r) => r.bg && r.text.trim()).map((r) => toHex(r.bg as RGB))),
    ),
  ]
    .sort()
    .join(',');

/** Replace a tab's whole content with `paras`, styled. */
function tabRequests(tabId: string, endIndex: number, paras: Para[]): unknown[] {
  const list = trimTail(paras);
  const reqs: unknown[] = [];
  if (endIndex - 1 > 1) {
    reqs.push({ deleteContentRange: { range: { tabId, startIndex: 1, endIndex: endIndex - 1 } } });
  }
  const text = parasText(list);
  if (!text) return reqs;
  reqs.push({ insertText: { location: { tabId, index: 1 }, text } });

  const whole = { tabId, startIndex: 1, endIndex: 1 + text.length };
  // Reset everything (old headings → normal text, so Docs builds no outline).
  reqs.push({ deleteParagraphBullets: { range: whole } });
  reqs.push({
    updateParagraphStyle: {
      range: whole,
      paragraphStyle: {
        namedStyleType: 'NORMAL_TEXT',
        direction: 'RIGHT_TO_LEFT',
        alignment: 'START',
        lineSpacing: 115,
        spaceAbove: { magnitude: 0, unit: 'PT' },
        spaceBelow: { magnitude: 2, unit: 'PT' },
      },
      fields: 'namedStyleType,direction,alignment,lineSpacing,spaceAbove,spaceBelow',
    },
  });
  reqs.push({
    updateTextStyle: {
      range: whole,
      textStyle: { bold: false, italic: false, underline: false, strikethrough: false, fontSize: { magnitude: 10, unit: 'PT' } },
      fields: 'bold,italic,underline,strikethrough,fontSize,backgroundColor,foregroundColor',
    },
  });

  let at = 1;
  const bullets: { bullet: Bullet; group: number; start: number; end: number }[] = [];
  for (const p of list) {
    const len = paraText(p).length;
    const start = at;
    if (p.spaceAbove !== undefined || p.spaceBelow !== undefined) {
      const style: Record<string, unknown> = {};
      const fields: string[] = [];
      if (p.spaceAbove !== undefined) {
        style.spaceAbove = { magnitude: p.spaceAbove, unit: 'PT' };
        fields.push('spaceAbove');
      }
      if (p.spaceBelow !== undefined) {
        style.spaceBelow = { magnitude: p.spaceBelow, unit: 'PT' };
        fields.push('spaceBelow');
      }
      reqs.push({
        updateParagraphStyle: {
          range: { tabId, startIndex: start, endIndex: start + Math.max(len, 1) },
          paragraphStyle: style,
          fields: fields.join(','),
        },
      });
    }
    for (const r of p.runs) {
      const s = at;
      at += r.text.length;
      if (!r.text) continue;
      const style: Record<string, unknown> = {};
      const fields: string[] = [];
      if (r.bold) (style.bold = true), fields.push('bold');
      if (r.italic) (style.italic = true), fields.push('italic');
      if (r.underline) (style.underline = true), fields.push('underline');
      if (r.strike) (style.strikethrough = true), fields.push('strikethrough');
      if (r.size) (style.fontSize = { magnitude: r.size, unit: 'PT' }), fields.push('fontSize');
      if (r.color) (style.foregroundColor = { color: { rgbColor: r.color } }), fields.push('foregroundColor');
      if (r.bg) (style.backgroundColor = { color: { rgbColor: r.bg } }), fields.push('backgroundColor');
      if (fields.length) {
        reqs.push({
          updateTextStyle: { range: { tabId, startIndex: s, endIndex: at }, textStyle: style, fields: fields.join(',') },
        });
      }
    }
    if (p.bullet && p.listGroup !== undefined && len > 0) {
      const last = bullets[bullets.length - 1];
      if (last && last.group === p.listGroup && last.end + 1 === start) last.end = start + len;
      else bullets.push({ bullet: p.bullet, group: p.listGroup, start, end: start + len });
    }
    at += 1; // the paragraph's "\n"
  }
  // Bullets last — they never shift indices (no leading tabs in our text).
  for (const b of bullets) {
    reqs.push({
      createParagraphBullets: { range: { tabId, startIndex: b.start, endIndex: b.end }, bulletPreset: b.bullet },
    });
  }
  return reqs;
}

/** Make the doc = [newest year, …, oldest year] — one tab per year, nothing
 *  else (the old "יומן" intro tab is removed; owner's call, 28.11.2026).
 *  Years whose text AND colours didn't change are left alone. */
async function renderDoc(token: string, docId: string, items: Item[]): Promise<void> {
  listSeq = 0;
  const tabs = await getDocTabs(token, docId);
  if (tabs.length === 0) throw new DriveError('המסמך ב-Google Docs לא נמצא');
  const years = [...new Set(items.map((i) => i.year))].sort((a, b) => b - a);
  const byYear = new Map(years.map((y) => [y, items.filter((i) => i.year === y)]));

  // A doc must keep one tab: with nothing written yet, tab 1 says so.
  if (years.length === 0) {
    const first = tabs[0];
    const structure: unknown[] = [];
    if (first.tabProperties.title !== EMPTY_TAB_TITLE) {
      structure.push({
        updateDocumentTabProperties: {
          tabProperties: { tabId: first.tabProperties.tabId, title: EMPTY_TAB_TITLE },
          fields: 'title',
        },
      });
    }
    for (const c of first.childTabs ?? []) structure.push({ deleteTab: { tabId: c.tabProperties.tabId } });
    for (const t of tabs.slice(1)) structure.push({ deleteTab: { tabId: t.tabProperties.tabId } });
    await batchUpdate(token, docId, structure);
    await batchUpdate(token, docId, tabRequests(first.tabProperties.tabId, tabEnd(first), EMPTY_PARAS));
    return;
  }

  // 1) Structure: keep one tab per year, add the missing years in place, THEN
  //    drop everything else (the old intro tab, a new doc's blank first tab,
  //    duplicates, child tabs) — adding first means a tab always remains.
  const kept = new Map<number, DocTab>();
  const drop: string[] = [];
  /** Top-level tabs in order, as they'll be while years are being added. */
  const order: (number | null)[] = [];
  for (const t of tabs) {
    const title = (t.tabProperties.title ?? '').trim();
    const y = /^\d{4}$/.test(title) ? Number(title) : NaN;
    if (byYear.has(y) && !kept.has(y)) {
      kept.set(y, t);
      order.push(y);
    } else {
      drop.push(t.tabProperties.tabId);
      order.push(null);
    }
    for (const c of t.childTabs ?? []) drop.push(c.tabProperties.tabId);
  }
  const structure: unknown[] = [];
  const added: number[] = [];
  for (const y of years) {
    if (kept.has(y)) continue;
    // Right before the first (older) year tab; else at the end.
    let index = order.findIndex((o) => o !== null && o < y);
    if (index < 0) index = order.length;
    order.splice(index, 0, y);
    structure.push({ addDocumentTab: { tabProperties: { title: String(y), index } } });
    added.push(y);
  }
  // Child tabs before their parent, so no id is deleted twice.
  const parents = new Set(tabs.map((t) => t.tabProperties.tabId));
  for (const id of [...drop.filter((d) => !parents.has(d)), ...drop.filter((d) => parents.has(d))]) {
    structure.push({ deleteTab: { tabId: id } });
  }
  const replies = await batchUpdate(token, docId, structure);
  const newTabId = new Map<number, string>();
  let ai = 0;
  for (const r of replies) {
    const id = r?.addDocumentTab?.tabProperties?.tabId;
    if (id && ai < added.length) newTabId.set(added[ai++], id);
  }

  // 2) Content.
  const content: unknown[] = [];
  for (const y of years) {
    const paras = yearParas(y, byYear.get(y) ?? []);
    const old = kept.get(y);
    if (old) {
      const same = tabText(old) === `${parasText(paras)}\n` && tabBgs(old) === parasBgs(paras);
      if (same) continue; // unchanged year
      content.push(...tabRequests(old.tabProperties.tabId, tabEnd(old), paras));
    } else {
      const id = newTabId.get(y);
      if (id) content.push(...tabRequests(id, 2, paras));
    }
  }
  await batchUpdate(token, docId, content);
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
  const items = toItems((rows ?? []) as EntryRow[]);

  // Re-use the doc if it's still there; recreate it if the user deleted it.
  let doc = link.doc_id ? await existingDoc(token, link.doc_id) : null;
  if (!doc) doc = await createDoc(token);
  await renderDoc(token, doc.id, items);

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
