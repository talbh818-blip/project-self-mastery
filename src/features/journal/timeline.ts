// ============================================================================
// Journal timeline — pure model (no I/O, no React).
// ----------------------------------------------------------------------------
// The "יומן" screen shows EVERYTHING the user ever wrote — yearly / monthly /
// weekly visions and the daily journaling — as one chronological timeline,
// newest first, grouped like a photo library:
//
//   2026                         ← year section
//     [חזון שנתי 2026]           ← the yearly vision, pinned at the top
//     נובמבר                     ← month section
//       [חזון חודשי · נובמבר]     ← the monthly vision, pinned at the top
//       [יום שישי, 27 בנובמבר]    ← weeks + days, newest first
//       [שבוע 22–28 בנובמבר]
//       …
//
// Every row lives in `vision_entries` (one table for all four scopes). Rows are
// created empty the moment a period is opened, so empty documents are dropped.
//
// The Google Docs mirror (api/gdocs.ts) renders the SAME structure — it carries
// a port of `buildJournalTimeline` + the label helpers. Keep the two in sync.
// ============================================================================
import type { VisionScope } from '../vision/period';
import { isVisionContentEmpty, visionPreviewText } from '../vision/content';
import type { JournalEvent } from './events';

export type JournalRow = {
  scope: VisionScope;
  period_key: string;
  icon: string | null;
  content: unknown;
  updated_at: string;
  /** Starred in the reader (migration 0058). */
  is_favorite?: boolean;
};

export type JournalItem = {
  /** Stable id: `${scope}:${period_key}` (the table's natural key). */
  id: string;
  scope: VisionScope;
  periodKey: string;
  icon: string | null;
  content: unknown;
  updatedAt: string;
  /** Sort key inside its month — 'YYYY-MM-DD' (monthly visions sort first). */
  sortKey: string;
  year: number;
  /** 0-indexed month the item is filed under (-1 for a yearly vision). */
  month: number;
  /** Primary label, e.g. "יום שישי, 27 בנובמבר" / "שבוע 22–28 בנובמבר". */
  title: string;
  /** Kind label, e.g. "יומן" / "חזון שבועי". */
  kind: string;
  /** Lower-cased flattened text — the search haystack. */
  searchText: string;
  favorite: boolean;
  /** Storage paths of the entry's images, in document order. */
  images: string[];
};

export type JournalMonth = {
  /** 'YYYY-MM' — doubles as the DOM anchor id for jump-to-date. */
  key: string;
  year: number;
  month: number;
  items: JournalItem[];
  /** Events ("+ אירוע") dated in this month, newest first. */
  events: JournalEvent[];
};

export type JournalYear = {
  year: number;
  yearly: JournalItem | null;
  months: JournalMonth[];
};

export const HEB_MONTHS = [
  'ינואר',
  'פברואר',
  'מרץ',
  'אפריל',
  'מאי',
  'יוני',
  'יולי',
  'אוגוסט',
  'ספטמבר',
  'אוקטובר',
  'נובמבר',
  'דצמבר',
];

const HEB_WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

export const KIND_LABEL: Record<VisionScope, string> = {
  daily: 'יומי · journaling',
  weekly: 'חזון שבועי',
  monthly: 'חזון חודשי',
  yearly: 'חזון שנתי',
};

// Date math on plain Y/M/D integers in UTC — period keys are calendar dates,
// so local-timezone offsets must never shift a day.
function ymd(key: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) };
}

function weekdayOf(y: number, m: number, d: number): number {
  return new Date(Date.UTC(y, m, d)).getUTCDay();
}

function plusDays(y: number, m: number, d: number, n: number) {
  const t = new Date(Date.UTC(y, m, d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() };
}

/** "שבוע 22–28 בנובמבר" / "שבוע 29 בנובמבר – 5 בדצמבר". */
export function weekTitle(sundayKey: string): string {
  const s = ymd(sundayKey);
  if (!s) return 'שבוע';
  const e = plusDays(s.y, s.m, s.d, 6);
  if (e.m === s.m) return `שבוע ${s.d}–${e.d} ב${HEB_MONTHS[s.m]}`;
  return `שבוע ${s.d} ב${HEB_MONTHS[s.m]} – ${e.d} ב${HEB_MONTHS[e.m]}`;
}

/** "יום שישי, 27 בנובמבר". */
export function dayTitle(dayKey: string): string {
  const p = ymd(dayKey);
  if (!p) return 'יום';
  return `יום ${HEB_WEEKDAYS[weekdayOf(p.y, p.m, p.d)]}, ${p.d} ב${HEB_MONTHS[p.m]}`;
}

function toItem(row: JournalRow): JournalItem | null {
  const { scope, period_key: key } = row;
  let year: number;
  let month: number;
  let sortKey: string;
  let title: string;

  if (scope === 'yearly') {
    year = Number(key);
    if (!Number.isFinite(year)) return null;
    month = -1;
    sortKey = `${key}-99-99`;
    title = `חזון שנתי ${key}`;
  } else if (scope === 'monthly') {
    const m = /^(\d{4})-(\d{2})$/.exec(key);
    if (!m) return null;
    year = Number(m[1]);
    month = Number(m[2]) - 1;
    // '99' day → the monthly vision sorts to the TOP of its month (newest-first).
    sortKey = `${key}-99`;
    title = `חזון חודשי · ${HEB_MONTHS[month]}`;
  } else {
    const p = ymd(key);
    if (!p) return null;
    year = p.y;
    month = p.m;
    sortKey = key;
    title = scope === 'weekly' ? weekTitle(key) : dayTitle(key);
  }

  return {
    id: `${scope}:${key}`,
    scope,
    periodKey: key,
    icon: row.icon,
    content: row.content,
    updatedAt: row.updated_at,
    sortKey,
    year,
    month,
    title,
    kind: KIND_LABEL[scope],
    searchText: `${title} ${visionPreviewText(row.content, 1_000_000)}`.toLowerCase(),
    favorite: row.is_favorite === true,
    images: imagePaths(row.content),
  };
}

/** A title that stands on its own (with the year) — for the history log. */
export function fullTitle(it: Pick<JournalItem, 'scope' | 'title' | 'year'>): string {
  return it.scope === 'yearly' ? it.title : `${it.title} ${it.year}`;
}

/** Every `visionImage` storage path in a Tiptap document, in order. */
export function imagePaths(content: unknown): string[] {
  const out: string[] = [];
  const walk = (n: unknown): void => {
    if (!n || typeof n !== 'object') return;
    const x = n as { type?: string; attrs?: { path?: unknown }; content?: unknown[] };
    if (x.type === 'visionImage' && typeof x.attrs?.path === 'string') out.push(x.attrs.path);
    if (Array.isArray(x.content)) x.content.forEach(walk);
  };
  walk(content);
  return out;
}

/** All written rows → flat item list, newest first (same order the screen and
 *  the reader's prev/next use). Empty documents are dropped. */
export function toJournalItems(rows: JournalRow[]): JournalItem[] {
  const items: JournalItem[] = [];
  for (const r of rows) {
    // A photo-only entry (e.g. a scanned notebook page) still counts.
    if (isVisionContentEmpty(r.content) && imagePaths(r.content).length === 0) continue;
    const it = toItem(r);
    if (it) items.push(it);
  }
  // Year desc, then (yearly first), then sortKey desc; daily before weekly on
  // the same date (a Sunday's diary sits above the week that opens with it).
  items.sort((a, b) => {
    if (a.year !== b.year) return b.year - a.year;
    if (a.sortKey !== b.sortKey) return a.sortKey < b.sortKey ? 1 : -1;
    return a.scope === 'daily' ? -1 : 1;
  });
  return items;
}

/** Group a (sorted) item list — and the events — into year → month sections,
 *  newest first. A month (or year) with only an event still gets its section. */
export function groupJournal(items: JournalItem[], events: JournalEvent[] = []): JournalYear[] {
  const years = new Map<number, JournalYear>();
  const months = new Map<string, JournalMonth>();
  const yearOf = (y: number) => {
    let Y = years.get(y);
    if (!Y) {
      Y = { year: y, yearly: null, months: [] };
      years.set(y, Y);
    }
    return Y;
  };
  const monthOf = (y: number, m: number) => {
    const key = `${y}-${String(m + 1).padStart(2, '0')}`;
    let M = months.get(key);
    if (!M) {
      M = { key, year: y, month: m, items: [], events: [] };
      months.set(key, M);
      yearOf(y).months.push(M);
    }
    return M;
  };
  for (const it of items) {
    if (it.scope === 'yearly') yearOf(it.year).yearly = it;
    else monthOf(it.year, it.month).items.push(it);
  }
  for (const ev of events) {
    const p = /^(\d{4})-(\d{2})-\d{2}$/.exec(ev.event_date);
    if (p) monthOf(Number(p[1]), Number(p[2]) - 1).events.push(ev);
  }
  const out = [...years.values()].sort((a, b) => b.year - a.year);
  for (const Y of out) {
    Y.months.sort((a, b) => b.month - a.month);
    for (const M of Y.months) {
      M.events.sort((a, b) =>
        a.event_date !== b.event_date
          ? a.event_date < b.event_date
            ? 1
            : -1
          : a.created_at < b.created_at
            ? 1
            : -1,
      );
    }
  }
  return out;
}

/** One month's content in screen order: runs of tiles, with each event in
 *  between on its date. An event opens a period, so the writing from its day
 *  on sits ABOVE it (newest first) and older writing below it. The monthly
 *  vision always heads the month. */
export type MonthBlock =
  | { t: 'tiles'; items: JournalItem[] }
  | { t: 'event'; event: JournalEvent };

export function monthBlocks(m: JournalMonth): MonthBlock[] {
  const tiles = [
    ...m.items.filter((it) => it.scope === 'monthly'),
    ...m.items.filter((it) => it.scope !== 'monthly'),
  ];
  const out: MonthBlock[] = [];
  let run: JournalItem[] = [];
  let ei = 0;
  const flush = () => {
    if (run.length) out.push({ t: 'tiles', items: run });
    run = [];
  };
  for (const it of tiles) {
    while (ei < m.events.length && it.sortKey < m.events[ei].event_date) {
      flush();
      out.push({ t: 'event', event: m.events[ei++] });
    }
    run.push(it);
  }
  flush();
  while (ei < m.events.length) out.push({ t: 'event', event: m.events[ei++] });
  return out;
}

/** The DOM id of a month section — the jump-to-date / scrubber target. */
export function monthAnchorId(key: string): string {
  return `journal-m-${key}`;
}

export function yearAnchorId(year: number): string {
  return `journal-y-${year}`;
}

/** The DOM id of an event's banner. */
export function eventAnchorId(id: string): string {
  return `journal-ev-${id}`;
}
