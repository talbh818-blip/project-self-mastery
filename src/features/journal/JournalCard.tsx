// ============================================================================
// Journal cards — how one entry looks in the "יומן" timeline.
// ----------------------------------------------------------------------------
// Google-Photos-style grid of equal TILES (owner's call, 28.11.2026):
//   • Every entry — daily, weekly AND monthly — is one tile of the same size;
//     the yearly vision is two tiles wide. The grid (Journal.tsx) sets the
//     tile height; the text preview fills whatever room is left and is cut
//     on a whole line (`useFitLines`).
//   • A tile = an optional photo cover on top (the entry's first image), the
//     date / title, a quiet kind label and the text preview.
//   • Each kind has its own soft FLAT tint (no gradients), so a glance tells
//     journaling from a weekly / monthly / yearly vision.
//   • A star in the corner: filled when the entry is a favourite; on hover
//     (desktop) an outline star appears to add it — like Keep's pin.
// ============================================================================
import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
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

/** The soft per-kind tint behind a card — one flat colour (no gradients:
 *  owner's call, 28.11.2026). `strength` = how much of the kind colour is
 *  mixed into the card surface (0–1). */
export function kindTint(scope: VisionScope, strength = 0.05): string {
  const c = KIND_META[scope].rgb;
  return `color-mix(in srgb, rgb(${c}) ${Math.round(strength * 100)}%, var(--color-surface-card))`;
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
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium ${k.bg} ${k.text}`}
    >
      {k.label}
    </span>
  );
}

function EntryIcon({ icon }: { icon: string | null }) {
  if (!icon) return null;
  return <HabitIcon name={icon} size={17} className="shrink-0 text-ink-300" />;
}

/** Preview line height (px). The tile cuts its preview on whole lines. */
const PREVIEW_LH = 24;

/** How many whole lines fit in `ref`'s box — the flex-1 area left in a
 *  fixed-height tile after the photo, title and label. */
function useFitLines(ref: RefObject<HTMLElement | null>, lineHeight: number): number {
  const [n, setN] = useState(4);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setN(Math.max(1, Math.floor((el.clientHeight + 1) / lineHeight)));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, lineHeight]);
  return n;
}

function Preview({ item, query }: { item: JournalItem; query: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const lines = useFitLines(boxRef, PREVIEW_LH);
  const snippet = query ? snippetAround(item.content, query) : null;
  const text = snippet ?? previewLines(item.content, 16);
  return (
    <div ref={boxRef} className="mt-2 flex-1 min-h-0 overflow-hidden">
      {text && (
        <p
          className="text-[15px] text-ink-100/80 whitespace-pre-line"
          style={{
            lineHeight: `${PREVIEW_LH}px`,
            display: '-webkit-box',
            WebkitLineClamp: lines,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
          }}
        >
          {query ? <Highlighted text={text} query={query} /> : text}
        </p>
      )}
    </div>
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
  tint = 0.05,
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
      className={`@container group relative w-full h-full flex flex-col text-right rounded-2xl overflow-hidden border border-surface-border/70 cursor-pointer transition-[border-color,box-shadow,transform] hover:border-forest-700/45 hover:shadow-lg hover:shadow-black/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest-700/60 active:scale-[0.995] ${className}`}
      style={{ background: kindTint(item.scope, tint) }}
    >
      {cover && (
        <div className="relative shrink-0">
          <VisionImageStatic path={cover} className="block w-full h-28 object-cover" />
          {item.images.length > 1 && (
            <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/45 backdrop-blur-sm px-2 py-0.5 text-[12px] font-medium text-white">
              <Images size={13} />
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
      <div className="flex-1 min-h-0 flex flex-col p-3 @[260px]:p-4">
        {/* Room for the corner star: always where it can appear on hover;
            on touch screens only when the entry is starred. */}
        <div
          className={`flex items-start gap-1.5 @[260px]:gap-2 ${
            item.favorite ? 'pl-8' : 'pointer-fine:pl-8'
          }`}
        >
          <Icon size={17} strokeWidth={2} className={`shrink-0 mt-[3px] ${k.text}`} />
          <span className="min-w-0 line-clamp-2 text-[15px] @[260px]:text-[16.5px] font-semibold text-ink-100 leading-snug">
            {query ? <Highlighted text={item.title} query={query} /> : item.title}
          </span>
          <span className="mt-[3px]">
            <EntryIcon icon={item.icon} />
          </span>
        </div>
        <div className={`mt-1 text-[13px] font-medium ${k.text}`}>{k.label}</div>
        <Preview item={item} query={query} />
      </div>
    </CardShell>
  );
}

/** The yearly vision — two tiles wide, at the top of its year. */
export function YearlyHero({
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
  return (
    <CardShell
      item={item}
      onOpen={onOpen}
      onToggleFavorite={onToggleFavorite}
      tint={0.07}
      className={className}
    >
      <div className="flex-1 min-h-0 flex flex-col p-4">
        <div className="flex items-center gap-2.5 pl-8">
          <span className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center bg-violet-400/15 text-violet-400">
            <Mountain size={20} strokeWidth={1.8} />
          </span>
          <div className="min-w-0">
            <div className="text-[18px] font-bold text-ink-100 flex items-center gap-2 leading-snug">
              {item.title}
              <EntryIcon icon={item.icon} />
            </div>
            <div className="text-[13px] text-ink-300">החזון שלך לשנה</div>
          </div>
        </div>
        <Preview item={item} query={query} />
      </div>
    </CardShell>
  );
}
