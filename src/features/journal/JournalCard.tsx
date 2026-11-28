// ============================================================================
// Journal cards — how one entry looks in the "יומן" timeline.
// ----------------------------------------------------------------------------
// Daily entries read like a diary page: a big date on the start edge, the text
// beside it. Visions (weekly / monthly) carry a small kind tile instead; the
// yearly vision is a wider "hero" card pinned to the top of its year.
// Colours stay quiet — one soft accent per kind so a glance tells them apart.
// ============================================================================
import type { ReactNode } from 'react';
import {
  CalendarDays,
  CalendarRange,
  Mountain,
  NotebookPen,
  type LucideIcon,
} from 'lucide-react';
import type { VisionScope } from '../vision/period';
import { visionParagraphs, visionPreviewText } from '../vision/content';
import { HabitIcon } from '../habits/HabitIcon';
import type { JournalItem } from './timeline';

export const KIND_META: Record<
  VisionScope,
  { icon: LucideIcon; text: string; bg: string; label: string }
> = {
  daily: { icon: NotebookPen, text: 'text-forest-500', bg: 'bg-forest-700/15', label: 'יומן' },
  weekly: { icon: CalendarRange, text: 'text-sky-500', bg: 'bg-sky-500/12', label: 'חזון שבועי' },
  monthly: { icon: CalendarDays, text: 'text-amber-500', bg: 'bg-amber-500/12', label: 'חזון חודשי' },
  yearly: { icon: Mountain, text: 'text-violet-400', bg: 'bg-violet-400/12', label: 'חזון שנתי' },
};

const WEEKDAY_SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const WEEKDAY_FULL = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

function dayParts(key: string) {
  const [y, m, d] = key.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return { day: d, wdShort: WEEKDAY_SHORT[wd], wdFull: WEEKDAY_FULL[wd] };
}

/** The first few written lines (keeps the writer's line breaks). */
function previewLines(content: unknown, max: number): string {
  return visionParagraphs(content)
    .filter((l) => l !== '')
    .slice(0, max)
    .join('\n');
}

/** A ~140-char window of the text around the first match of `query`. */
function snippetAround(content: unknown, query: string): string | null {
  const text = visionPreviewText(content, 1_000_000);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const at = text.toLowerCase().indexOf(words[0]);
  if (at < 0) return null;
  const start = Math.max(0, at - 50);
  const end = Math.min(text.length, at + 90);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

/** Wrap every occurrence of the query words in a soft highlight. */
export function Highlighted({ text, query }: { text: string; query: string }) {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return <>{text}</>;
  const re = new RegExp(
    `(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
    'gi',
  );
  const parts = text.split(re);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="bg-amber-400/35 text-ink-100 rounded-[3px] px-0.5">
            {p}
          </mark>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

export function KindPill({ scope }: { scope: VisionScope }) {
  const k = KIND_META[scope];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${k.bg} ${k.text}`}
    >
      {k.label}
    </span>
  );
}

function EntryIcon({ icon }: { icon: string | null }) {
  if (!icon) return null;
  return <HabitIcon name={icon} size={15} className="shrink-0 text-ink-300" />;
}

function Preview({
  item,
  query,
  lines,
}: {
  item: JournalItem;
  query: string;
  lines: number;
}) {
  const snippet = query ? snippetAround(item.content, query) : null;
  const text = snippet ?? previewLines(item.content, lines);
  return (
    <p
      className="mt-1.5 text-[13px] leading-relaxed text-ink-300 whitespace-pre-line"
      style={{
        display: '-webkit-box',
        WebkitLineClamp: lines,
        WebkitBoxOrient: 'vertical',
        overflow: 'hidden',
      }}
    >
      {query ? <Highlighted text={text} query={query} /> : text}
    </p>
  );
}

function CardShell({
  onOpen,
  children,
  className = '',
}: {
  onOpen: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`group w-full text-right rounded-2xl bg-surface-card border border-surface-border/70 p-4 flex gap-3.5 transition-colors hover:border-forest-700/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest-700/60 active:scale-[0.995] ${className}`}
    >
      {children}
    </button>
  );
}

export function JournalCard({
  item,
  query,
  onOpen,
  className,
}: {
  item: JournalItem;
  query: string;
  onOpen: () => void;
  className?: string;
}) {
  if (item.scope === 'daily') {
    const p = dayParts(item.periodKey);
    return (
      <CardShell onOpen={onOpen} className={className}>
        {/* Date column — the anchor the eye scans while scrolling. */}
        <div className="w-10 shrink-0 text-center pt-0.5">
          <div className="text-[22px] font-bold leading-none tabular-nums text-ink-100">
            {p.day}
          </div>
          <div className="text-[11px] text-ink-300 mt-1">{p.wdShort}</div>
        </div>
        <div className="flex-1 min-w-0 border-r border-surface-border/70 pr-3.5">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-semibold text-ink-100 truncate">
              יום {p.wdFull}
            </span>
            <EntryIcon icon={item.icon} />
          </div>
          <Preview item={item} query={query} lines={4} />
        </div>
      </CardShell>
    );
  }

  const k = KIND_META[item.scope];
  const Icon = k.icon;
  return (
    <CardShell onOpen={onOpen} className={className}>
      <span
        className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center ${k.bg} ${k.text}`}
      >
        <Icon size={19} strokeWidth={1.8} />
      </span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[14px] font-semibold text-ink-100">
            {query ? <Highlighted text={item.title} query={query} /> : item.title}
          </span>
          <EntryIcon icon={item.icon} />
        </div>
        <div className="mt-1">
          <KindPill scope={item.scope} />
        </div>
        <Preview item={item} query={query} lines={3} />
      </div>
    </CardShell>
  );
}

/** The yearly vision — a wider, calmer hero at the top of its year. */
export function YearlyHero({
  item,
  query,
  onOpen,
}: {
  item: JournalItem;
  query: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full text-right rounded-3xl border border-violet-400/25 p-5 transition-colors hover:border-violet-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50"
      style={{
        background:
          'linear-gradient(160deg, rgba(167,139,250,0.10), rgba(167,139,250,0.02) 55%), var(--color-surface-card)',
      }}
    >
      <div className="flex items-center gap-2.5">
        <span className="w-9 h-9 rounded-xl flex items-center justify-center bg-violet-400/15 text-violet-400">
          <Mountain size={18} strokeWidth={1.8} />
        </span>
        <div className="min-w-0">
          <div className="text-[15px] font-bold text-ink-100 flex items-center gap-2">
            {item.title}
            <EntryIcon icon={item.icon} />
          </div>
          <div className="text-[11px] text-ink-300">החזון שלך לשנה</div>
        </div>
      </div>
      <Preview item={item} query={query} lines={5} />
    </button>
  );
}
