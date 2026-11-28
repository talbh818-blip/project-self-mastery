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

/** Group a (sorted) item list into year → month sections. */
export function groupJournal(items: JournalItem[]): JournalYear[] {
  const years: JournalYear[] = [];
  let cy: JournalYear | null = null;
  let cm: JournalMonth | null = null;
  for (const it of items) {
    if (!cy || cy.year !== it.year) {
      cy = { year: it.year, yearly: null, months: [] };
      years.push(cy);
      cm = null;
    }
    if (it.scope === 'yearly') {
      cy.yearly = it;
      continue;
    }
    if (!cm || cm.month !== it.month) {
      cm = {
        key: `${it.year}-${String(it.month + 1).padStart(2, '0')}`,
        year: it.year,
        month: it.month,
        items: [],
      };
      cy.months.push(cm);
    }
    cm.items.push(it);
  }
  return years;
}

/** The DOM id of a month section — the jump-to-date / scrubber target. */
export function monthAnchorId(key: string): string {
  return `journal-m-${key}`;
}

export function yearAnchorId(year: number): string {
  return `journal-y-${year}`;
}
