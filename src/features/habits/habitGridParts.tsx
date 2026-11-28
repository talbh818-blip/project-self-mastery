// ============================================================================
// habitGridParts — building blocks of the habit grid, shared by the phone
// layout (screens/Habits.tsx) and the desktop layout (HabitsDesktop.tsx):
// the drag-to-reorder list, the archive drop zone, the day cells and the
// per-week cell-state calculation.
// ============================================================================
import { useEffect, useRef } from 'react';
import { Archive } from 'lucide-react';
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { Habit, HabitCellNote, LogStatus, SlotView } from './types';
import { HabitIcon } from './HabitIcon';
import { patternNameOf, patternStyle } from './cellPatterns';
import { periodFillFor, type PeriodFill } from './scoring2';
import { isFuture, isSameDay, toDateString } from './week';

// Type aliases for the drag-handle render-prop threaded through SortableRow →
// SortableHabitList → HabitRow / MonthHabitRow.
export type DragHandleRef = (el: HTMLElement | null) => void;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DragHandleListeners = Record<string, any> | undefined;

// Droppable id used by the archive-on-drag flow. Anything dropped onto a
// dnd-kit droppable with this id is treated as an archive request.
export const ARCHIVE_DROP_ID = 'archive-zone';

// Custom collision detection: prefer the archive zone whenever the user's
// pointer/finger is actually over it. Otherwise fall back to closestCenter
// (the dnd-kit default for vertical sortable lists).
//
// Why: `closestCenter` measures from the dragged ITEM's center, so a tall
// habit row only "collides" with the small archive icon when its center
// has been dragged all the way past it — basically requiring the user to
// pull the whole row up to the top of the screen. `pointerWithin` is what
// matches user intuition ("my finger is on the icon → it's selected") but
// it returns nothing once the pointer leaves any droppable, which would
// break the reorder behavior between rows. We use `pointerWithin` only as
// a priority filter for the archive zone, and let `closestCenter` handle
// the row-to-row reorder logic everywhere else.
export const hybridCollision: CollisionDetection = (args) => {
  const pointerHits = pointerWithin(args);
  const archiveHit = pointerHits.find((c) => c.id === ARCHIVE_DROP_ID);
  if (archiveHit) return [archiveHit];
  return closestCenter(args);
};

// ----------------------------------------------------------------------------
// ArchiveDropZone — the archive icon button, but ALSO a dnd-kit droppable.
// Clicking it opens the ArchiveSheet (browse archived habits); dragging a
// habit onto it archives the habit. While a drag hovers over it, the icon
// turns red so the user sees the drop target light up.
// ----------------------------------------------------------------------------
export function ArchiveDropZone({ onClick }: { onClick: () => void }) {
  const { isOver, setNodeRef } = useDroppable({ id: ARCHIVE_DROP_ID });
  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onClick}
      className={`w-10 sm:w-12 shrink-0 self-center flex items-center justify-center transition-all ${
        isOver
          ? 'text-red-400 scale-125'
          : 'text-ink-500 hover:text-ink-300'
      }`}
      aria-label="ארכיון הרגלים"
      title="ארכיון — גרור הרגל לכאן כדי לארכב"
    >
      <Archive size={16} strokeWidth={1.7} />
    </button>
  );
}

// ----------------------------------------------------------------------------
// SortableHabitList — single SortableContext for all habits regardless of
// type. Only the icon tile is the drag activator (long-press it to start a
// drag); the rest of the row stays free for native vertical scrolling on
// mobile, so the user can swipe anywhere on the list to scroll the page.
//
// Optional drag-to-archive: when `onArchive` is provided and the user drops
// a habit on the ARCHIVE_DROP_ID droppable, the habit is archived instead
// of reordered. Pass an `archiveZone` slot (e.g., the day-headers row that
// contains <ArchiveDropZone />) to make sure the droppable lives INSIDE
// the same DndContext as the rows.
// ----------------------------------------------------------------------------
export function SortableHabitList({
  slots,
  onReorder,
  onArchive,
  archiveZone,
  renderRow,
  listClassName = 'space-y-2.5',
}: {
  slots: SlotView[];
  onReorder: (orderedHabitIds: string[]) => Promise<void>;
  onArchive?: (habitId: string) => Promise<void>;
  archiveZone?: React.ReactNode;
  /** Classes on the rows wrapper — the phone stacks cards with a gap, the
   *  desktop table separates rows with hairlines. */
  listClassName?: string;
  renderRow: (
    slot: SlotView,
    dragHandleRef: DragHandleRef,
    dragListeners: DragHandleListeners,
  ) => React.ReactNode;
}) {
  // Explicit Mouse + Touch sensors so drag works on both desktop and mobile.
  // The unified PointerSensor often misses touch activation on iOS Safari /
  // some Android browsers because the page's scroll handler eats the event
  // before the delay elapses. TouchSensor handles touch directly and pairs
  // nicely with `touch-action: none` on the icon tile (the activator).
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: 5 },
    }),
    useSensor(TouchSensor, {
      // Long-press to start drag on mobile. Wider tolerance because finger
      // touches naturally wobble a few px.
      activationConstraint: { delay: 250, tolerance: 8 },
    }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over) return;
    // Drop on the archive zone → archive (skip reorder).
    if (onArchive && over.id === ARCHIVE_DROP_ID) {
      onArchive(String(active.id)).catch(() => {
        /* error surfaces via mutationError in parent on next interaction */
      });
      return;
    }
    if (active.id === over.id) return;
    const oldIndex = slots.findIndex((s) => s.habit!.id === active.id);
    const newIndex = slots.findIndex((s) => s.habit!.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    const reordered = arrayMove(slots, oldIndex, newIndex);
    onReorder(reordered.map((s) => s.habit!.id)).catch(() => {
      /* error surfaces via mutationError in parent on next interaction */
    });
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={hybridCollision}
      onDragEnd={handleDragEnd}
    >
      {/* Rendered inside DndContext so any <useDroppable> in here (e.g.,
          the ArchiveDropZone) is registered against the same context the
          sortable rows belong to. */}
      {archiveZone}
      <SortableContext
        items={slots.map((s) => s.habit!.id)}
        strategy={verticalListSortingStrategy}
      >
        <div className={listClassName}>
          {slots.map((slot) => (
            <SortableRow key={slot.habit!.id} id={slot.habit!.id}>
              {(dragHandleRef, dragListeners) =>
                renderRow(slot, dragHandleRef, dragListeners)
              }
            </SortableRow>
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

// Wraps a habit row with dnd-kit sortable bindings.
// Uses a render-prop so the drag handle (setActivatorNodeRef + listeners) can
// be forwarded to just the icon tile — keeping the rest of the row free for
// native touch scrolling.
//
// When this row is the one being dragged AND it currently hovers over the
// archive drop zone, an absolutely-positioned red overlay is rendered on
// top of the row — signaling "release to archive."
export function SortableRow({
  id,
  children,
}: {
  id: string;
  children: (
    dragHandleRef: DragHandleRef,
    dragListeners: DragHandleListeners,
  ) => React.ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
    over,
  } = useSortable({ id });
  const isOverArchive = isDragging && over?.id === ARCHIVE_DROP_ID;
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    // Slight extra opacity drop when over archive so the dragged row reads
    // as "tagged for removal" on top of the red overlay.
    opacity: isDragging ? (isOverArchive ? 0.85 : 0.6) : 1,
    zIndex: isDragging ? 10 : 'auto',
    // Free up the row for native vertical scrolling on mobile. Only the icon
    // tile (the actual drag handle, child) gets `touchAction: 'none'` so
    // dnd-kit can intercept the long-press there.
    touchAction: 'auto',
  };
  return (
    <div ref={setNodeRef} style={style} {...attributes} className="relative">
      {children(setActivatorNodeRef, listeners)}
      {isOverArchive && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-red-500 bg-red-500/30"
        />
      )}
    </div>
  );
}

export function DayCell({
  habit,
  mark,
  amount,
  completed,
  freqFill,
  isToday,
  disabled,
  streakDepth,
  note,
  onClick,
  onLongPress,
  fill = false,
}: {
  habit: Habit;
  mark: LogStatus | undefined;
  amount: number | null;
  /** Engine verdict — the day is complete per ITS OWN target snapshot
   *  (target_at_log), not the habit's current target. */
  completed: boolean;
  /** Weekly/monthly habits only (null for daily): the period's fill state.
   *  When set, an unmarked cell is coloured by whether the period met its
   *  goal, NOT by a daily missed-streak. */
  freqFill: PeriodFill | null;
  isToday: boolean;
  disabled: boolean;
  /** -1 = before habit creation (render completely empty)
   *   0 = not in a missed streak
   *  1+ = Nth consecutive blank day → progressively redder background */
  streakDepth: number;
  /** The user's per-cell note (long-press), or undefined. */
  note?: HabitCellNote;
  onClick: () => void;
  /** Long-press (500ms) opens the note popup. */
  onLongPress?: () => void;
  /** Desktop table: fill the parent box (a wide rounded rectangle) instead
   *  of the phone's square. */
  fill?: boolean;
}) {
  const isQuant = habit.is_quantitative;

  // Long-press detection (pointer-based). A short tap marks the cell; holding
  // ~500ms without moving opens the note popup and SUPPRESSES the tap-mark. A
  // move > ~10px cancels it, so page scrolling still works.
  const lpTimer = useRef<number | null>(null);
  const lpFired = useRef(false);
  const lpStart = useRef<{ x: number; y: number } | null>(null);
  const clearLp = () => {
    if (lpTimer.current !== null) {
      clearTimeout(lpTimer.current);
      lpTimer.current = null;
    }
  };
  useEffect(() => () => clearLp(), []);
  const onPointerDown = (e: React.PointerEvent) => {
    if (disabled || !onLongPress) return;
    lpFired.current = false;
    lpStart.current = { x: e.clientX, y: e.clientY };
    clearLp();
    lpTimer.current = window.setTimeout(() => {
      lpFired.current = true;
      onLongPress();
    }, 500);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = lpStart.current;
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (dx * dx + dy * dy > 100) clearLp(); // moved > ~10px → cancel
  };
  const handleClick = () => {
    if (lpFired.current) {
      lpFired.current = false;
      return; // the long-press already handled this interaction
    }
    onClick();
  };

  // Days before the habit's start_date: render as a regular muted blank
  // tile (same tint as a fresh post-start day), but with NO red streak
  // tint and NO horizontal dash — the habit didn't exist yet, so it
  // wasn't "missed." Still clickable so the user can backfill if they
  // want to record they did the habit before officially starting it.
  const isPreStart = streakDepth === -1;

  // Red overlay for consecutive blank days. Day 1 = barely visible;
  // day 5+ = clearly red. Interpolates linearly across 5 steps.
  // Pre-start days are explicitly excluded — they never go red.
  const RED_OPACITIES = [0, 0.08, 0.17, 0.27, 0.38, 0.50] as const;
  const redOpacity = isPreStart
    ? 0
    : streakDepth >= 5
      ? RED_OPACITIES[5]
      : RED_OPACITIES[streakDepth] ?? 0;

  // V (or any positive quantitative amount) → solid block of the habit's
  // color. Everything else (blank, X, auto_x) → muted empty tile.
  let style: React.CSSProperties;
  let content: React.ReactNode = null;
  if (isQuant && amount && amount > 0) {
    // Judged by the day's own target snapshot (via the scoring engine), so a
    // later target raise never retroactively dims a day that was complete.
    const reached = completed;
    style = {
      backgroundColor: reached
        ? habit.color
        : hexWithAlpha(habit.color, 0.6),
    };
    content = (
      <span
        className={`text-[11px] leading-none text-cream-50 ${
          reached ? 'font-bold' : 'font-medium'
        }`}
      >
        {amount}
      </span>
    );
  } else if (mark === 'V' || mark === 'V_late') {
    // Full habit color — the screenshot's "filled square" look. 'V_late' is a
    // scoring-neutral backfill but renders identically to a real V.
    style = { backgroundColor: habit.color };
  } else if (freqFill) {
    // Weekly / monthly habit, unmarked day. Colour by the PERIOD's goal
    // state, not a daily missed-streak:
    //   covered → goal already met, this day is "you're covered" → habit
    //             colour at low opacity (clearly fainter than a real V, so
    //             the days you actually did still stand out).
    //   missed  → period is over and the goal wasn't met → red miss + dash.
    //   open    → period still running, goal not met yet → neutral, no red.
    if (freqFill === 'covered') {
      style = { backgroundColor: hexWithAlpha(habit.color, 0.3) };
    } else if (freqFill === 'missed' && !isToday) {
      style = { backgroundColor: 'rgba(220,38,38,0.42)' };
      if (!disabled) {
        content = (
          <span
            style={{
              display: 'block',
              width: '55%',
              height: '2px',
              backgroundColor: 'rgba(255,160,160,0.9)',
              borderRadius: '1px',
            }}
          />
        );
      }
    } else {
      // 'open' (or today) — neutral muted tile.
      style = isToday
        ? {
            backgroundColor: 'rgba(122,160,134,0.18)',
            border: '1px solid rgba(122,160,134,0.45)',
          }
        : { backgroundColor: hexWithAlpha(habit.color, 0.15) };
    }
  } else {
    // blank / X / auto_x — empty tile. Past blanks score as auto_x.
    style = isToday
      ? {
          backgroundColor: 'rgba(122,160,134,0.18)',
          border: '1px solid rgba(122,160,134,0.45)',
        }
      : {
          // Red tint overlaid on the usual muted habit color for missed streaks.
          backgroundColor:
            redOpacity > 0
              ? `rgba(220,38,38,${redOpacity})`
              : hexWithAlpha(habit.color, 0.15),
        };
    // Past blank days (not today, not future, not before creation) get a
    // centered horizontal dash — signals the day was missed. Pre-start
    // days skip this entirely — there was no habit to miss yet.
    if (!disabled && !isToday && !isPreStart && streakDepth >= 0) {
      content = (
        <span
          style={{
            display: 'block',
            width: '55%',
            height: '2px',
            backgroundColor: redOpacity > 0
              ? `rgba(255,160,160,${0.5 + redOpacity * 0.8})`
              : 'rgba(255,255,255,0.5)',
            borderRadius: '1px',
          }}
        />
      );
    }
  }

  // Per-cell note overlays: a note colour overrides the tint, a note symbol
  // replaces the cell's default content, and free text shows a white dot in
  // the corner (mirrors the vision "written" marker).
  if (note?.color) style = { ...style, backgroundColor: note.color };
  // A note symbol is EITHER a white pattern ("pat:…") drawn as an overlay, or
  // an emoji/icon shown centred.
  const patName = patternNameOf(note?.symbol);
  if (patName) {
    content = null; // the pattern fills the cell
  } else if (note?.symbol) {
    content = <HabitIcon name={note.symbol} size={16} className="text-cream-50" />;
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={clearLp}
      onPointerLeave={clearLp}
      onPointerCancel={clearLp}
      onContextMenu={(e) => e.preventDefault()}
      disabled={disabled}
      className={`relative w-full ${
        fill ? 'h-full rounded-lg' : 'aspect-square rounded-md'
      } flex items-center justify-center transition-colors select-none overflow-hidden ${
        disabled ? 'opacity-50 cursor-default' : 'hover:brightness-110'
      }`}
      style={style}
      aria-label="סמן יום"
    >
      {content}
      {patName && (
        <span
          className="absolute inset-0 pointer-events-none"
          style={patternStyle(patName)}
        />
      )}
      {note?.text && (
        <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-white pointer-events-none" />
      )}
    </button>
  );
}

export function MonthCell({
  habit,
  date,
  mark,
  amount,
  isToday,
  future,
  onClick,
  fill = false,
}: {
  habit: Habit;
  date: Date;
  mark: LogStatus | undefined;
  amount: number | null;
  isToday: boolean;
  future: boolean;
  onClick: () => void;
  /** Desktop: fill the parent height instead of a square. */
  fill?: boolean;
}) {
  // Solid colored cell when marked, faint habit-color tint when empty.
  // X / auto_x render the same as a blank cell — past blanks already score
  // as auto_x, so the user doesn't need a visible "X" treatment.
  let bg = hexWithAlpha(habit.color, 0.08);
  let filled = false;
  if (habit.is_quantitative && amount && amount > 0) {
    // Full color ONLY when the engine judged the day complete (mark === 'V',
    // per the day's own target snapshot). Partials scale by the current
    // target but stay visibly below full.
    if (mark === 'V') {
      bg = habit.color;
    } else {
      const target = habit.quantitative_target ?? 10;
      const intensity = Math.min(0.9, amount / target);
      bg = hexWithAlpha(habit.color, 0.4 + intensity * 0.55);
    }
    filled = true;
  } else if (mark === 'V' || mark === 'V_late') {
    // 'V_late' = scoring-neutral backfill; same green tile as a real V.
    bg = habit.color;
    filled = true;
  }

  const border = isToday
    ? '1px solid rgba(212,232,218,0.6)'
    : '1px solid transparent';

  // Day-of-month number inside the cell — intentionally faint, so it reads as
  // a subtle watermark rather than competing with the heatmap color.
  const numColor = filled ? 'rgba(255,255,255,0.35)' : 'rgba(212,232,218,0.2)';

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={future}
      className={`${
        fill ? 'h-full rounded-md' : 'aspect-square rounded-[4px]'
      } flex items-center justify-center transition-opacity ${
        future ? 'opacity-25 cursor-default' : 'hover:brightness-110'
      }`}
      style={{ backgroundColor: bg, border }}
      aria-label={`יום ${date.getDate()}`}
    >
      <span
        className="text-[7px] leading-none font-normal tabular-nums"
        style={{ color: numColor }}
      >
        {date.getDate()}
      </span>
    </button>
  );
}

// Mix a hex color with an alpha to produce an `rgba(...)` string usable by
// inline styles. Accepts "#rrggbb"; ignores any other format.
export function hexWithAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

// ----------------------------------------------------------------------------
// computeWeekCells — the visual state of each day cell in one habit's week
// row. Shared by the phone row and the desktop table row so both colour the
// cells identically.
// ----------------------------------------------------------------------------
export type WeekCellInfo = {
  dateStr: string;
  future: boolean;
  isToday: boolean;
  mark: LogStatus | undefined;
  amount: number | null;
  /** Engine verdict — complete per the day's own target snapshot. */
  completed: boolean;
  /** Weekly / monthly habits only: the period's fill state. */
  freqFill: PeriodFill | null;
  /** -1 = before the habit's start; 0 = not missed; 1+ = Nth missed day. */
  streakDepth: number;
};

export function computeWeekCells({
  slot,
  days,
  today,
  effectiveFor,
}: {
  slot: SlotView;
  days: Date[];
  today: Date;
  effectiveFor: (dateStr: string) => LogStatus | undefined;
}): WeekCellInfo[] {
  const habit = slot.habit!;
  // Pre-compute per-cell info in chronological order (days[0] = earliest,
  // days[6] = latest) so each cell knows how deep it sits in a
  // consecutive-blank streak since the habit was created.
  //   -1 = day is before the habit's start_date → render as blank
  //    0 = not in a streak (has a log, or is future)
  //   1..N = Nth day in the current blank streak
  const habitStart = slot.habitStartDate;
  // Weekly / monthly habits don't follow a daily missed-streak: an unmarked
  // day is fine as long as the PERIOD met its goal. We colour those cells by
  // period state (covered / open / missed) instead of the red streak.
  // `hasV` / `activeOn` let the helper count V's across the whole period (a
  // month spans past the visible week), not just the cells on screen.
  const isPeriodic = habit.frequency_period !== 'daily';
  const hasV = (dateStr: string) => effectiveFor(dateStr) === 'V';
  const activeOn = (dateStr: string) => !habitStart || dateStr >= habitStart;
  // Days BEFORE the habit's start_date — including when the entire visible
  // week predates the habit — render as plain neutral cells (no streak, no
  // dash) but are STILL CLICKABLE so the user can backfill marks. DayCell
  // handles the visual when it sees streakDepth === -1.
  let streakCount = 0;
  return days.map((d) => {
    const dateStr = toDateString(d);
    const future = isFuture(d, today);
    const isToday = isSameDay(d, today);
    const amount = slot.amounts[dateStr] ?? null;
    const effective = effectiveFor(dateStr);
    const mark = effective ?? slot.marks[dateStr];
    // Engine verdict: 'V' means the day is complete per the target
    // snapshotted ON that day (target_at_log). Quantitative cells must render
    // by this — comparing the amount to the CURRENT target would
    // retroactively dim days completed under an older target.
    const completed = effective === 'V';
    const isPreStart = !!(habitStart && dateStr < habitStart);
    // Weekly/monthly fill state — only for periodic habits, and not for
    // pre-start days (the habit didn't exist yet).
    const freqFill: PeriodFill | null =
      isPeriodic && !isPreStart
        ? periodFillFor({ habit, dateStr, today, hasV, activeOn })
        : null;
    const base = { dateStr, future, isToday, mark, amount, completed, freqFill };

    if (isPreStart) {
      streakCount = 0;
      return { ...base, streakDepth: -1 };
    }
    if (future) {
      streakCount = 0;
      return { ...base, streakDepth: 0 };
    }
    if (mark === 'V' || mark === 'X' || mark === 'V_late') {
      // V = success, X = explicit failure, V_late = backfilled note — all
      // three break the red missed-streak run (the cell isn't blank).
      streakCount = 0;
      return { ...base, streakDepth: 0 };
    }
    // Blank (undefined) OR auto_x (virtual, not stored in DB) = missed day →
    // streak grows and cell turns progressively red.
    streakCount++;
    return { ...base, streakDepth: streakCount };
  });
}
