// ============================================================================
// Journal cards — how one entry looks in the "יומן" timeline.
// ----------------------------------------------------------------------------
// Google-Keep-style notes inside a Google-Photos-style timeline:
//   • A card = an optional photo cover on top (the entry's first image), the
//     date / title, a quiet kind label and a generous text preview that fades
//     out — so a column of cards reads like a wall of notes.
//   • Each kind has its own soft tint (brand colours, very low alpha), so a
//     glance tells journaling from a weekly / monthly / yearly vision.
//   • A star in the corner: filled when the entry is a favourite; on hover
//     (desktop) an outline star appears to add it — like Keep's pin.
// The yearly vision is a wider "hero" card pinned to the top of its year.
// ============================================================================
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import {
  CalendarDays,
  CalendarRange,
  Images,
  Mountain,
  NotebookPen,
  Star,
  type LucideIcon,
} from 'lucide-react';
import type { VisionScope } from '../vision/period';
import { visionParagraphs, visionPreviewText } from '../vision/content';
import { VisionImageStatic } from '../vision/VisionImageStatic';
import { HabitIcon } from '../habits/HabitIcon';
import type { JournalItem } from './timeline';

export const KIND_META: Record<
  VisionScope,
  { icon: LucideIcon; text: string; bg: string; label: string; rgb: string }
> = {
  daily: {
    icon: NotebookPen,
    text: 'text-forest-500',
    bg: 'bg-forest-700/15',
    label: 'יומי · journaling',
    rgb: '51,204,138',
  },
  weekly: { icon: CalendarRange, text: 'text-sky-500', bg: 'bg-sky-500/12', label: 'חזון שבועי', rgb: '14,165,233' },
  monthly: { icon: CalendarDays, text: 'text-amber-500', bg: 'bg-amber-500/12', label: 'חזון חודשי', rgb: '245,158,11' },
  yearly: { icon: Mountain, text: 'text-violet-400', bg: 'bg-violet-400/12', label: 'חזון שנתי', rgb: '167,139,250' },
};

/** The soft per-kind tint behind a card. */
export function kindTint(scope: VisionScope, strength = 0.09): string {
  const c = KIND_META[scope].rgb;
  return `linear-gradient(165deg, rgba(${c},${strength}), rgba(${c},0.015) 62%), var(--color-surface-card)`;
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
  if (!text) return null;
  return (
    <p
      className="mt-2 text-[13px] leading-relaxed text-ink-300 whitespace-pre-line"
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

/** Corner star: shown when starred, or on hover to add (desktop). */
function StarToggle({
  on,
  onToggle,
  floating,
}: {
  on: boolean;
  onToggle: () => void;
  /** Over a photo → a dark glass chip so it stays readable. */
  floating?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={(e: MouseEvent) => {
        e.stopPropagation();
        onToggle();
      }}
      aria-label={on ? 'הסר ממועדפים' : 'הוסף למועדפים'}
      title={on ? 'הסר ממועדפים' : 'הוסף למועדפים'}
      aria-pressed={on}
      className={`absolute top-2 left-2 z-[1] w-8 h-8 rounded-full flex items-center justify-center transition-opacity ${
        floating ? 'bg-black/35 backdrop-blur-sm' : 'hover:bg-surface-raised/70'
      } ${on ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
    >
      <Star
        size={16}
        className={on ? 'fill-amber-400 text-amber-400' : floating ? 'text-white' : 'text-ink-300'}
      />
    </button>
  );
}

function CardShell({
  item,
  onOpen,
  onToggleFavorite,
  children,
  className = '',
  tint = 0.09,
}: {
  item: JournalItem;
  onOpen: () => void;
  onToggleFavorite: () => void;
  children: ReactNode;
  className?: string;
  tint?: number;
}) {
  const cover = item.images[0];
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      className={`group relative w-full text-right rounded-2xl overflow-hidden border border-surface-border/70 cursor-pointer transition-[border-color,box-shadow,transform] hover:border-forest-700/45 hover:shadow-lg hover:shadow-black/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest-700/60 active:scale-[0.995] ${className}`}
      style={{ background: kindTint(item.scope, tint) }}
    >
      {cover && (
        <div className="relative">
          <VisionImageStatic path={cover} className="block w-full h-44 object-cover" />
          {item.images.length > 1 && (
            <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/45 backdrop-blur-sm px-2 py-0.5 text-[11px] font-medium text-white">
              <Images size={12} />
              {item.images.length}
            </span>
          )}
        </div>
      )}
      <StarToggle on={item.favorite} onToggle={onToggleFavorite} floating={!!cover} />
      {children}
    </div>
  );
}

export function JournalCard({
  item,
  query,
  onOpen,
  onToggleFavorite,
  className,
}: {
  item: JournalItem;
  query: string;
  onOpen: () => void;
  onToggleFavorite: () => void;
  className?: string;
}) {
  const k = KIND_META[item.scope];
  const Icon = k.icon;
  return (
    <CardShell item={item} onOpen={onOpen} onToggleFavorite={onToggleFavorite} className={className}>
      <div className="p-3.5 pl-10">
        <div className="flex items-center gap-1.5">
          <Icon size={14} strokeWidth={2} className={`shrink-0 ${k.text}`} />
          <span className="text-[14px] font-semibold text-ink-100 leading-snug">
            {query ? <Highlighted text={item.title} query={query} /> : item.title}
          </span>
          <EntryIcon icon={item.icon} />
        </div>
        <div className={`mt-0.5 text-[11px] font-medium ${k.text} opacity-90`}>{k.label}</div>
        <Preview item={item} query={query} lines={item.images.length ? 5 : 9} />
      </div>
    </CardShell>
  );
}

/** The yearly vision — a wider, calmer hero at the top of its year. */
export function YearlyHero({
  item,
  query,
  onOpen,
  onToggleFavorite,
}: {
  item: JournalItem;
  query: string;
  onOpen: () => void;
  onToggleFavorite: () => void;
}) {
  return (
    <CardShell item={item} onOpen={onOpen} onToggleFavorite={onToggleFavorite} tint={0.12} className="rounded-3xl">
      <div className="p-5 pl-12">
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
      </div>
    </CardShell>
  );
}

/** Rough rendered height — used to balance the masonry columns. */
export function estimateCardHeight(item: JournalItem): number {
  const chars = visionPreviewText(item.content, 700).length;
  const lines = Math.min(item.images.length ? 5 : 9, Math.ceil(chars / 34));
  return 64 + lines * 21 + (item.images.length ? 176 : 0);
}
