// ============================================================================
// HabitsDesktop — the wide "הרגלים" layout for big screens (mode = 'desktop').
// ----------------------------------------------------------------------------
// One screen, no page scroll. Two columns (RTL, physical right → left):
//
//   ┌──────────────────────────────────────┬────────────────────────────┐
//   │ החלקה שלי — info │ live tree plot      │ נתונים  [השבוע|החודש|השנה] │
//   ├──────────────────────────────────────┤ KPI tiles (4)               │
//   │ ‹ השבוע ›            [שבוע|חודש] [+]  │ cumulative-score chart      │
//   │ ─────────────────────────────────────│ per-habit list │ by weekday │
//   │ habit table: icon · name · 7 days     │ 365-day heatmap            │
//   └──────────────────────────────────────┴────────────────────────────┘
//
// The phone layout (screens/Habits.tsx) is untouched; this view reuses the
// same data, handlers, cells (habitGridParts) and metrics (dataWidgets), so
// the two can never disagree. Each column sizes itself to the viewport; if a
// short screen can't fit everything, only the inner list scrolls — never the
// page.
// ============================================================================
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Plus,
  Rows3,
} from 'lucide-react';
import type { Habit, HabitCellNote, LogStatus, SlotView } from './types';
import { SLOT_INDEXES } from './types';
import { HabitIcon } from './HabitIcon';
import { HabitDescription } from './HabitDescription';
import {
  ArchiveDropZone,
  DayCell,
  MonthCell,
  SortableHabitList,
  computeWeekCells,
  hexWithAlpha,
  type DragHandleListeners,
  type DragHandleRef,
} from './habitGridParts';
import {
  WeekdayBars,
  YearlyHeatmap,
  computeDataMetrics,
  formatStartDate,
  habitSuccessRate,
  type DataRange,
} from './dataWidgets';
import { CumulativeScoreChart } from './CumulativeScoreChart';
import { displayPoints, type CombinedStats } from './scoring2';
import type { UserStats } from './scoring';
import { hebrewDayShort, isFuture, isSameDay, toDateString } from './week';
import { TreeHeroPanel, YoungTree } from '../tree/TreeCard';
import { Emoji } from '../../components/Emoji';
import { CompassLoader } from '../../components/CompassLoader';

type MarkCell = (
  habit: Habit,
  date: string,
  currentMark: LogStatus | undefined,
  currentAmount: number | null | undefined,
) => void;

export type PeriodNavProps = {
  mainLabel: string;
  subLabel: string;
  onPrev: () => void;
  onNext: () => void;
  canNext: boolean;
  prevAriaLabel: string;
  nextAriaLabel: string;
};

type Props = {
  tree: {
    totalScore: number;
    v1Total: number;
    v2Total: number;
    userId: string;
    scoreAnim: { key: number; delta: number } | null;
    ready: boolean;
  };
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  view: 'week' | 'month';
  onViewChange: (v: 'week' | 'month') => void;
  today: Date;
  weekDays: Date[];
  monthDays: Date[];
  weekNav: PeriodNavProps;
  monthNav: PeriodNavProps;
  /** Slots as they were in the visible week (history-true). */
  weekSlots: SlotView[];
  /** The user's current slots (month view + data column). */
  todaySlots: SlotView[];
  stats: UserStats | null;
  combined: CombinedStats | null;
  scoreAdjustment: number;
  treesPlanted: number;
  dataRange: DataRange;
  onDataRangeChange: (r: DataRange) => void;
  canAddHabit: boolean;
  onAddHabit: () => void;
  onShowDetail: (habit: Habit) => void;
  onMarkCell: MarkCell;
  onReorder: (orderedHabitIds: string[]) => Promise<void>;
  onOpenArchive: () => void;
  onArchiveHabit: (habitId: string) => Promise<void>;
  getNote: (habitId: string, date: string) => HabitCellNote | undefined;
  onLongPressCell: (habit: Habit, date: string) => void;
  mutationError: string | null;
};

// Shared column template of the habit table: icon · name · days · drawer.
const TABLE_COLS = '48px minmax(150px, 210px) minmax(0, 1fr) 24px';
const SEVEN_COLS = 'repeat(7, minmax(0, 1fr))';
// Header row height + row vertical padding, used to size the day cells so the
// rows fill the board without overflowing it.
const TABLE_HEADER_H = 42;
const ROW_PAD_Y = 17; // py-2 + 1px divider
// Below this row height the two-line name block no longer fits — switch to
// compact rows (one-line name, smaller tile) so up to 10 habits still fit.
const NORMAL_MIN_ROW = 57;
const DENSE_ROW_PAD_Y = 13; // py-1.5 + 1px divider

export function HabitsDesktop(props: Props) {
  const { tree } = props;
  return (
    <div
      className="mx-auto w-full max-w-[1480px] grid gap-5 grid-cols-[minmax(0,1.3fr)_minmax(380px,1fr)]"
      // Fills the viewport between the top padding and the bottom nav (see
      // Layout: pt-5 + pb-[80px] for this screen) — so the page never scrolls.
      style={{ height: 'calc(100dvh - 100px)', minHeight: 560 }}
    >
      {/* ── Main column (right): the plot + the habit board ───────────── */}
      <div className="min-h-0 flex flex-col gap-4">
        <div className="shrink-0" style={{ height: 'clamp(208px, 27vh, 260px)' }}>
          <TreeHeroPanel
            totalScore={tree.totalScore}
            v1Total={tree.v1Total}
            v2Total={tree.v2Total}
            userId={tree.userId}
            scoreAnim={tree.scoreAnim}
            ready={tree.ready}
          />
        </div>
        <HabitsBoard {...props} />
      </div>

      {/* ── Data column (left) ─────────────────────────────────────────── */}
      <DataColumn {...props} />
    </div>
  );
}

// ----------------------------------------------------------------------------
// Small shared controls
// ----------------------------------------------------------------------------
function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: { value: T; label: string; icon?: ReactNode }[];
  onChange: (v: T) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex h-9 items-center gap-0.5 rounded-xl border border-surface-border bg-surface-base/50 p-0.5 shrink-0"
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={`h-full px-3 rounded-[10px] inline-flex items-center gap-1.5 text-[13px] transition-colors ${
              active
                ? 'bg-forest-700 text-on-accent font-semibold'
                : 'text-ink-300 hover:text-ink-100'
            }`}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function PeriodNav({
  mainLabel,
  subLabel,
  onPrev,
  onNext,
  canNext,
  prevAriaLabel,
  nextAriaLabel,
}: PeriodNavProps) {
  return (
    <div className="flex items-center gap-1 shrink-0">
      <button
        type="button"
        onClick={onPrev}
        className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-300 hover:text-ink-100 hover:bg-surface-raised transition-colors"
        aria-label={prevAriaLabel}
      >
        <ChevronRight size={18} />
      </button>
      <div className="min-w-[124px] text-center leading-tight px-1">
        <div className="text-[15px] font-semibold text-ink-100 whitespace-nowrap">
          {mainLabel}
        </div>
        <div className="text-[11px] text-ink-300 mt-0.5 whitespace-nowrap">
          {subLabel}
        </div>
      </div>
      <button
        type="button"
        onClick={() => canNext && onNext()}
        disabled={!canNext}
        className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-300 hover:text-ink-100 hover:bg-surface-raised transition-colors disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent"
        aria-label={nextAriaLabel}
      >
        <ChevronLeft size={18} />
      </button>
    </div>
  );
}

/** Vertical scroll area with the app's slim green scrollbar on the RIGHT
 *  (outer dir=ltr puts the bar on the right; inner dir=rtl keeps the text). */
function ScrollY({
  children,
  className = '',
  innerClassName = '',
  scrollRef,
}: {
  children: ReactNode;
  className?: string;
  innerClassName?: string;
  scrollRef?: React.Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={scrollRef}
      dir="ltr"
      className={`overflow-y-auto overflow-x-hidden vision-feed-scroll ${className}`}
    >
      <div dir="rtl" className={innerClassName}>
        {children}
      </div>
    </div>
  );
}

/** Live height of an element (ResizeObserver). */
function useHeight(ref: React.RefObject<HTMLElement | null>): number {
  const [h, setH] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setH(el.clientHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return h;
}

function sortedFilledSlots(slots: SlotView[]): SlotView[] {
  return SLOT_INDEXES.map((i) => slots.find((s) => s.slot_index === i))
    .filter((s): s is SlotView => !!s?.habit)
    .sort((a, b) => (a.habit!.sort_order ?? 0) - (b.habit!.sort_order ?? 0));
}

const EMPTY_HABITS = (
  <div className="m-4 rounded-2xl border border-dashed border-surface-border bg-surface-card/40 px-4 py-10 text-center text-ink-300 text-sm">
    עוד אין הרגלים. לחץ על "+ הרגל" למעלה כדי להתחיל.
  </div>
);

// ----------------------------------------------------------------------------
// HabitsBoard — toolbar + the week table / month table.
// ----------------------------------------------------------------------------
function HabitsBoard(props: Props) {
  const {
    status,
    error,
    view,
    onViewChange,
    weekNav,
    monthNav,
    canAddHabit,
    onAddHabit,
    mutationError,
  } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const boxH = useHeight(scrollRef);

  return (
    <section
      className="flex-1 min-h-0 rounded-3xl border border-surface-border bg-surface-card flex flex-col overflow-hidden"
      aria-label="ההרגלים שלי"
    >
      {/* Toolbar: period (right) · view switch + add habit (left) */}
      <header className="shrink-0 flex items-center gap-3 px-4 py-2.5 border-b border-surface-border/60">
        <PeriodNav {...(view === 'week' ? weekNav : monthNav)} />
        <div className="flex-1" />
        <Segmented
          ariaLabel="תצוגת הרגלים"
          value={view}
          onChange={onViewChange}
          options={[
            { value: 'week', label: 'שבוע', icon: <Rows3 size={15} strokeWidth={2} /> },
            { value: 'month', label: 'חודש', icon: <LayoutGrid size={15} strokeWidth={2} /> },
          ]}
        />
        <button
          type="button"
          onClick={onAddHabit}
          disabled={!canAddHabit}
          className="shrink-0 h-9 rounded-xl border border-surface-border bg-surface-card px-3.5 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-100 hover:bg-surface-raised transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          title="הוסף הרגל"
        >
          <span className="w-5 h-5 rounded-full border-2 border-current flex items-center justify-center">
            <Plus size={12} strokeWidth={3} />
          </span>
          הרגל
        </button>
      </header>

      <ScrollY scrollRef={scrollRef} className="flex-1 min-h-0">
        {status === 'error' && (
          <div className="m-4 rounded-xl border border-red-500/30 bg-red-500/10 text-red-400 light:text-red-700 text-sm px-4 py-3">
            שגיאה: {error}
          </div>
        )}
        {status === 'loading' && (
          <div className="py-16">
            <CompassLoader size="md" />
          </div>
        )}
        {status === 'ready' &&
          (view === 'week' ? (
            <WeekTable {...props} boxH={boxH} />
          ) : (
            <MonthTable {...props} boxH={boxH} />
          ))}
      </ScrollY>

      {mutationError && (
        <div className="shrink-0 mx-4 mb-3 rounded-xl border border-red-500/30 bg-red-500/10 text-red-400 light:text-red-700 text-sm px-4 py-2">
          {mutationError}
        </div>
      )}
    </section>
  );
}

// ----------------------------------------------------------------------------
// Week table
// ----------------------------------------------------------------------------
function WeekTable({
  weekSlots,
  weekDays: days,
  today,
  stats,
  combined,
  onShowDetail,
  onMarkCell,
  onReorder,
  onOpenArchive,
  onArchiveHabit,
  getNote,
  onLongPressCell,
  boxH,
}: Props & { boxH: number }) {
  const slots = sortedFilledSlots(weekSlots);
  if (slots.length === 0) return EMPTY_HABITS;

  const effectiveFor = (habitId: string, dateStr: string): LogStatus | undefined => {
    const s = stats?.byHabit.get(habitId)?.effectiveByDate.get(dateStr);
    return s === 'blank' || s === undefined ? undefined : s;
  };

  // Day cells grow with the free height (rows fill the board) but stay
  // between a comfortable minimum and a calm maximum.
  const perRow = boxH > 0 ? Math.floor((boxH - TABLE_HEADER_H - 12) / slots.length) : 60;
  const dense = perRow < NORMAL_MIN_ROW;
  const cellH = dense
    ? Math.max(28, Math.min(40, perRow - DENSE_ROW_PAD_Y))
    : Math.max(34, Math.min(54, perRow - ROW_PAD_Y));
  const todayIdx = days.findIndex((d) => isSameDay(d, today));

  return (
    <div className="relative pb-2">
      {/* Today's column — a soft band behind every row. */}
      {todayIdx >= 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 grid gap-x-3 px-4"
          style={{ gridTemplateColumns: TABLE_COLS }}
        >
          <span />
          <span />
          <div className="grid gap-1.5" style={{ gridTemplateColumns: SEVEN_COLS }}>
            <div
              className="rounded-xl bg-forest-500/[0.08] -mx-[3px]"
              style={{ gridColumnStart: todayIdx + 1 }}
            />
          </div>
        </div>
      )}

      <SortableHabitList
        slots={slots}
        onReorder={onReorder}
        onArchive={onArchiveHabit}
        listClassName="divide-y divide-surface-border/50"
        archiveZone={
          <div
            className="grid items-end gap-x-3 px-4 pt-2 pb-1.5"
            style={{ gridTemplateColumns: TABLE_COLS, height: TABLE_HEADER_H }}
          >
            <ArchiveDropZone onClick={onOpenArchive} />
            <span className="text-[11px] text-ink-500 pb-1">הרגל</span>
            <div className="grid gap-1.5" style={{ gridTemplateColumns: SEVEN_COLS }}>
              {days.map((d, i) => (
                <DayHeader key={i} day={d} isToday={isSameDay(d, today)} />
              ))}
            </div>
            <span />
          </div>
        }
        renderRow={(slot, dragHandleRef, dragListeners) => (
          <WeekRow
            slot={slot}
            days={days}
            today={today}
            cellH={cellH}
            dense={dense}
            effectiveFor={(date) => effectiveFor(slot.habit!.id, date)}
            currentStreak={stats?.byHabit.get(slot.habit!.id)?.currentStreak ?? 0}
            totalPoints={displayPoints(
              combined?.flooredPointsByHabit.get(slot.habit!.id) ?? 0,
            )}
            onShowDetail={() => onShowDetail(slot.habit!)}
            onMarkCell={onMarkCell}
            getNote={getNote}
            onLongPressCell={onLongPressCell}
            dragHandleRef={dragHandleRef}
            dragListeners={dragListeners}
          />
        )}
      />
    </div>
  );
}

function DayHeader({ day, isToday }: { day: Date; isToday: boolean }) {
  return (
    <div
      className={`flex flex-col items-center leading-none pb-1 ${
        isToday ? 'text-forest-500' : 'text-ink-300'
      }`}
    >
      <span className={`text-[11px] ${isToday ? 'font-bold' : ''}`}>
        {isToday ? 'היום' : hebrewDayShort(day)}
      </span>
      <span className={`text-[13px] mt-1 tabular-nums ${isToday ? 'font-bold' : 'font-medium'}`}>
        {day.getDate()}
      </span>
    </div>
  );
}

function IconTile({
  habit,
  size,
  onClick,
  dragHandleRef,
  dragListeners,
}: {
  habit: Habit;
  /** Tile edge in px — follows the row's cell height on short screens. */
  size: number;
  onClick: () => void;
  dragHandleRef?: DragHandleRef;
  dragListeners?: DragHandleListeners;
}) {
  // The icon tile is the DRAG HANDLE (press-and-move to reorder, drop on the
  // archive icon to archive); a plain click opens the habit's details.
  return (
    <button
      ref={dragHandleRef}
      type="button"
      onClick={onClick}
      className="rounded-xl flex items-center justify-center shrink-0 hover:opacity-80 transition-opacity cursor-grab active:cursor-grabbing"
      style={{
        width: size,
        height: size,
        backgroundColor: hexWithAlpha(habit.color, 0.14),
        color: habit.color,
        touchAction: 'none',
      }}
      aria-label="פרטי הרגל"
      title="לחיצה: פרטים · גרירה: שינוי סדר"
      {...dragListeners}
    >
      <HabitIcon name={habit.icon} size={Math.round(size * 0.55)} strokeWidth={1.8} />
    </button>
  );
}

function WeekRow({
  slot,
  days,
  today,
  cellH,
  dense,
  effectiveFor,
  currentStreak,
  totalPoints,
  onShowDetail,
  onMarkCell,
  getNote,
  onLongPressCell,
  dragHandleRef,
  dragListeners,
}: {
  slot: SlotView;
  days: Date[];
  today: Date;
  cellH: number;
  /** Compact row (many habits / short screen). */
  dense: boolean;
  effectiveFor: (dateStr: string) => LogStatus | undefined;
  currentStreak: number;
  totalPoints: number;
  onShowDetail: () => void;
  onMarkCell: MarkCell;
  getNote: (habitId: string, date: string) => HabitCellNote | undefined;
  onLongPressCell: (habit: Habit, date: string) => void;
  dragHandleRef?: DragHandleRef;
  dragListeners?: DragHandleListeners;
}) {
  const habit = slot.habit!;
  const cells = computeWeekCells({ slot, days, today, effectiveFor });

  // Period-target progress (daily habits show none): weekly counts V's in the
  // visible week, monthly counts V's across the calendar month of the week.
  let periodText: string | null = null;
  let periodShort: string | null = null;
  if (habit.frequency_period === 'weekly') {
    const done = cells.filter((c) => c.completed).length;
    periodText = `יעד שבועי ${done}/${habit.frequency_target}`;
    periodShort = `${done}/${habit.frequency_target}`;
  } else if (habit.frequency_period === 'monthly') {
    const ref = days[Math.floor(days.length / 2)] ?? today;
    const y = ref.getFullYear();
    const m = ref.getMonth();
    const n = new Date(y, m + 1, 0).getDate();
    let done = 0;
    for (let d = 1; d <= n; d++) {
      if (effectiveFor(toDateString(new Date(y, m, d))) === 'V') done++;
    }
    periodText = `יעד חודשי ${done}/${habit.frequency_target}`;
    periodShort = `${done}/${habit.frequency_target}`;
  }

  return (
    <HabitRowShell
      habit={habit}
      tileSize={dense ? Math.max(28, Math.min(34, cellH)) : Math.max(36, Math.min(44, cellH))}
      dense={dense}
      denseMeta={periodShort}
      onShowDetail={onShowDetail}
      dragHandleRef={dragHandleRef}
      dragListeners={dragListeners}
      meta={
        <>
          {periodText && <span>{periodText}</span>}
          {currentStreak > 3 && (
            <span className="text-amber-400 inline-flex items-center gap-0.5">
              <Emoji emoji="🔥" size={11} /> {currentStreak}
            </span>
          )}
          <span
            className={
              totalPoints > 0
                ? 'text-forest-500'
                : totalPoints < 0
                  ? 'text-red-400'
                  : 'text-ink-300'
            }
          >
            {totalPoints > 0 ? `+${totalPoints}` : totalPoints} נק׳
          </span>
        </>
      }
    >
      <div className="grid gap-1.5" style={{ gridTemplateColumns: SEVEN_COLS, height: cellH }}>
        {cells.map((c, i) => (
          <DayCell
            key={i}
            fill
            habit={habit}
            mark={c.mark}
            amount={c.amount}
            completed={c.completed}
            freqFill={c.freqFill}
            isToday={c.isToday}
            disabled={c.future}
            streakDepth={c.streakDepth}
            note={getNote(habit.id, c.dateStr)}
            onClick={() => onMarkCell(habit, c.dateStr, c.mark, c.amount)}
            onLongPress={() => onLongPressCell(habit, c.dateStr)}
          />
        ))}
      </div>
    </HabitRowShell>
  );
}

/** A table row: icon tile · name + meta line · the cells · a details drawer
 *  (type, difficulty, description — remembered per habit, like the phone). */
function HabitRowShell({
  habit,
  tileSize = 44,
  dense = false,
  denseMeta = null,
  meta,
  children,
  onShowDetail,
  dragHandleRef,
  dragListeners,
}: {
  habit: Habit;
  tileSize?: number;
  /** Compact row: one-line name (+ `denseMeta`), the meta line is hidden. */
  dense?: boolean;
  denseMeta?: ReactNode;
  meta: ReactNode;
  children: ReactNode;
  onShowDetail: () => void;
  dragHandleRef?: DragHandleRef;
  dragListeners?: DragHandleListeners;
}) {
  const descKey = `habit-desc-open-${habit.id}`;
  const [open, setOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(descKey) === '1';
    } catch {
      return false;
    }
  });
  const toggle = () =>
    setOpen((prev) => {
      const next = !prev;
      try {
        if (next) localStorage.setItem(descKey, '1');
        else localStorage.removeItem(descKey);
      } catch {
        /* ignore storage failures */
      }
      return next;
    });
  const hasDescription = !!habit.description && habit.description.trim().length > 0;

  return (
    <div className="hover:bg-ink-100/[0.025] transition-colors">
      <div
        className={`grid items-center gap-x-3 px-4 ${dense ? 'py-1.5' : 'py-2'}`}
        style={{ gridTemplateColumns: TABLE_COLS }}
      >
        <IconTile
          habit={habit}
          size={tileSize}
          onClick={onShowDetail}
          dragHandleRef={dragHandleRef}
          dragListeners={dragListeners}
        />
        <button
          type="button"
          onClick={onShowDetail}
          className="min-w-0 text-right hover:opacity-80 transition-opacity"
          aria-label="פרטי הרגל"
        >
          {dense ? (
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[13px] leading-5 font-medium text-ink-100 truncate">
                {habit.name}
              </span>
              {denseMeta && (
                <span className="shrink-0 text-[11px] text-ink-300 tabular-nums">{denseMeta}</span>
              )}
            </div>
          ) : (
          <>
          <div className="text-sm leading-5 font-medium text-ink-100 truncate">{habit.name}</div>
          <div className="mt-0.5 flex items-center gap-x-2 text-[11px] text-ink-300 whitespace-nowrap overflow-hidden [&>*+*]:before:content-['·'] [&>*+*]:before:me-2 [&>*+*]:before:text-ink-500">
            {meta}
          </div>
          </>
          )}
        </button>
        {children}
        <button
          type="button"
          onClick={toggle}
          className="w-6 h-6 rounded-md flex items-center justify-center text-ink-500 hover:text-ink-100 hover:bg-surface-raised transition-colors"
          aria-label={open ? 'הסתר פרטים' : 'הצג פרטים'}
          aria-expanded={open}
        >
          <ChevronDown
            size={15}
            className={open ? 'rotate-180' : ''}
            style={{ transition: 'transform 360ms cubic-bezier(0.65, 0, 0.35, 1)' }}
          />
        </button>
      </div>

      {/* Drawer — same smooth grid-rows open/close as the phone row. */}
      <div
        className="grid"
        style={{
          gridTemplateRows: open ? '1fr' : '0fr',
          transition: 'grid-template-rows 360ms cubic-bezier(0.65, 0, 0.35, 1)',
        }}
      >
        <div className="overflow-hidden min-h-0" style={{ opacity: open ? 1 : 0, transition: 'opacity 300ms' }}>
          <div className="ps-[76px] pe-12 pb-3 flex flex-col gap-2">
            <div className="flex items-center gap-2 text-[11px]">
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full border ${
                  habit.type === 'positive'
                    ? 'border-forest-500/60 text-forest-700'
                    : 'border-red-500/60 text-red-400'
                }`}
              >
                {habit.type === 'positive' ? 'הרגל' : 'התמכרות'}
              </span>
              <span className="inline-flex items-center gap-1 text-ink-300">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    habit.difficulty === 'easy'
                      ? 'bg-green-400'
                      : habit.difficulty === 'medium'
                        ? 'bg-yellow-400'
                        : 'bg-red-500'
                  }`}
                />
                {habit.difficulty === 'easy' ? 'קל' : habit.difficulty === 'medium' ? 'בינוני' : 'קשה'}
              </span>
            </div>
            {hasDescription && (
              <HabitDescription description={habit.description!} format={habit.description_format} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------
// Month table — one row per habit, the month as two compact lines of days.
// ----------------------------------------------------------------------------
function MonthTable({
  todaySlots,
  monthDays: days,
  today,
  stats,
  onShowDetail,
  onMarkCell,
  onReorder,
  boxH,
}: Props & { boxH: number }) {
  const slots = sortedFilledSlots(todaySlots);
  if (slots.length === 0) return EMPTY_HABITS;
  // Two lines of days per habit; like the week view, the lines grow with the
  // free height of the board (within calm limits).
  const perRow = boxH > 0 ? Math.floor((boxH - 12) / slots.length) : 60;
  const dense = perRow < NORMAL_MIN_ROW;
  const lineH = dense
    ? Math.max(13, Math.min(18, Math.floor((perRow - DENSE_ROW_PAD_Y - 3) / 2)))
    : Math.max(18, Math.min(26, Math.floor((perRow - ROW_PAD_Y - 3) / 2)));
  return (
    <div className="pt-1 pb-2">
      <SortableHabitList
        slots={slots}
        onReorder={onReorder}
        listClassName="divide-y divide-surface-border/50"
        renderRow={(slot, dragHandleRef, dragListeners) => {
          const habit = slot.habit!;
          const hs = stats?.byHabit.get(habit.id) ?? null;
          const done = days.reduce(
            (n, d) => (hs?.effectiveByDate.get(toDateString(d)) === 'V' ? n + 1 : n),
            0,
          );
          const streak = hs?.currentStreak ?? 0;
          return (
            <HabitRowShell
              habit={habit}
              tileSize={dense ? 30 : 40}
              dense={dense}
              denseMeta={`${done}/${days.length}`}
              onShowDetail={() => onShowDetail(habit)}
              dragHandleRef={dragHandleRef}
              dragListeners={dragListeners}
              meta={
                <>
                  <span>
                    {done}/{days.length} ימים
                  </span>
                  {streak >= 3 && (
                    <span className="text-amber-400 inline-flex items-center gap-0.5">
                      <Emoji emoji="🔥" size={11} /> {streak}
                    </span>
                  )}
                </>
              }
            >
              <div
                className="grid gap-[3px]"
                style={{ gridTemplateColumns: 'repeat(16, minmax(0, 1fr))', gridAutoRows: lineH }}
              >
                {days.map((d, i) => {
                  const dateStr = toDateString(d);
                  const s = hs?.effectiveByDate.get(dateStr);
                  const mark: LogStatus | undefined = s && s !== 'blank' ? s : undefined;
                  const amount = hs?.amountByDate.get(dateStr) ?? null;
                  const future = isFuture(d, today);
                  return (
                    <MonthCell
                      key={i}
                      fill
                      habit={habit}
                      date={d}
                      mark={mark}
                      amount={amount}
                      isToday={isSameDay(d, today)}
                      future={future}
                      onClick={() => !future && onMarkCell(habit, dateStr, mark, amount)}
                    />
                  );
                })}
              </div>
            </HabitRowShell>
          );
        }}
      />
    </div>
  );
}

// ----------------------------------------------------------------------------
// Data column
// ----------------------------------------------------------------------------
function DataColumn({
  todaySlots,
  stats,
  combined,
  today,
  status,
  dataRange,
  onDataRangeChange,
  scoreAdjustment,
  treesPlanted,
  onShowDetail,
}: Props) {
  const m = useMemo(
    () =>
      computeDataMetrics({
        slots: todaySlots,
        stats,
        combined,
        range: dataRange,
        today,
        scoreAdjustment,
      }),
    [todaySlots, stats, combined, dataRange, today, scoreAdjustment],
  );

  return (
    <aside className="min-h-0 flex flex-col gap-2.5" aria-label="נתונים">
      <div className="shrink-0 h-9 flex items-center justify-between">
        <h2 className="text-base font-semibold text-ink-100">נתונים</h2>
        <Segmented
          ariaLabel="טווח נתונים"
          value={dataRange}
          onChange={onDataRangeChange}
          options={[
            { value: '7d', label: 'השבוע' },
            { value: '30d', label: 'החודש' },
            { value: '365d', label: 'השנה' },
          ]}
        />
      </div>

      {status !== 'ready' ? (
        <div className="flex-1 rounded-3xl border border-surface-border bg-surface-card/40" />
      ) : m.habits.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-surface-border bg-surface-card/40 px-4 py-10 text-center text-ink-300 text-sm">
          הנתונים יופיעו כאן אחרי שתוסיף הרגל ותתחיל לסמן.
        </div>
      ) : (
        <ScrollY className="flex-1 min-h-0" innerClassName="h-full min-h-fit flex flex-col gap-2.5">
          {/* KPI tiles */}
          <div className="shrink-0 grid grid-cols-4 gap-2.5">
            <KpiTile
              icon={<img src="/logo.png?v=5" alt="" className="w-6 h-6 object-contain" />}
              label="במסע כבר"
              value={m.daysSinceStart}
              suffix={m.daysSinceStart === 1 ? 'יום' : 'ימים'}
            />
            <KpiTile icon={<Emoji emoji="✨" size={20} />} label="ימים מושלמים" value={m.perfectDays} />
            <KpiTile
              icon={<Emoji emoji="🔥" size={20} />}
              label="הרצף הכי ארוך"
              value={m.bestStreak}
              suffix={m.bestStreak === 1 ? 'יום' : 'ימים'}
            />
            <KpiTile
              icon={
                <span className="w-6 h-6 block">
                  <YoungTree />
                </span>
              }
              label="עצים שנשתלו"
              value={treesPlanted}
            />
          </div>

          {/* Cumulative score — takes whatever height is left */}
          <div className="flex-1 min-h-[100px]">
            <CumulativeScoreChart fill points={m.cumulativePoints} baseOffset={m.chartBaseOffset} />
          </div>

          {/* Per habit · by weekday. The row is as tall as the habit list
              needs (up to 6 habits; more scroll inside); the weekday bars
              stretch to match. */}
          <div className="shrink-0 grid grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-2.5">
            <HabitStatsList
              habits={m.orderedHabits}
              metrics={m}
              combined={combined}
              today={today}
              onShowDetail={onShowDetail}
            />
            <WeekdayBars fill title="לפי יום בשבוע" counts={m.weekdayVCount} />
          </div>

          <YearlyHeatmap
            className="shrink-0"
            activeStats={m.activeStats}
            today={today}
            habitCount={m.habits.length}
          />
        </ScrollY>
      )}
    </aside>
  );
}

function KpiTile({
  icon,
  label,
  value,
  suffix,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  suffix?: string;
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-surface-border bg-surface-card px-3 py-2.5">
      <div className="flex items-center gap-2">
        <span className="w-6 h-6 shrink-0 flex items-center justify-center" aria-hidden="true">
          {icon}
        </span>
        <span className="text-lg font-bold leading-none text-ink-100 whitespace-nowrap">
          <span className="tabular-nums">{value}</span>
          {suffix && <span className="text-[10px] font-normal text-ink-300 ms-1">{suffix}</span>}
        </span>
      </div>
      <div className="text-[11px] text-ink-300 mt-1.5 truncate">{label}</div>
    </div>
  );
}

function HabitStatsList({
  habits,
  metrics,
  combined,
  today,
  onShowDetail,
}: {
  habits: Habit[];
  metrics: ReturnType<typeof computeDataMetrics>;
  combined: CombinedStats | null;
  today: Date;
  onShowDetail: (habit: Habit) => void;
}) {
  // Σ(habit rows) vs the chart total — the gap is the admin adjustment plus
  // points from archived habits (same reconciliation line as the phone view).
  const rowsSum = habits.reduce(
    (s, h) => s + Math.round(combined?.flooredPointsByHabit.get(h.id) ?? 0),
    0,
  );
  const gap = Math.round(metrics.trueTotal) - rowsSum;

  return (
    <div className="rounded-2xl border border-surface-border bg-surface-card p-3 flex flex-col">
      <h3 className="text-[11px] uppercase tracking-wider text-ink-100 mb-1.5">לפי הרגל</h3>
      <ScrollY className="max-h-[232px]" innerClassName="space-y-0.5">
        {habits.map((habit) => {
          const v = metrics.vCountInRangeByHabit.get(habit.id) ?? 0;
          const start = metrics.startDateByHabit.get(habit.id) ?? null;
          const rate = habitSuccessRate(v, start, today, metrics.rangeDays);
          const pts = Math.round(combined?.flooredPointsByHabit.get(habit.id) ?? 0);
          return (
            <button
              key={habit.id}
              type="button"
              onClick={() => onShowDetail(habit)}
              className="w-full flex items-center gap-2.5 rounded-xl px-1.5 py-1 hover:bg-surface-raised/60 transition-colors text-right"
              title={`סומן ${v} ${v === 1 ? 'פעם' : 'פעמים'}${start ? ` · מ-${formatStartDate(start)}` : ''}`}
            >
              <span
                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                style={{ backgroundColor: hexWithAlpha(habit.color, 0.16), color: habit.color }}
              >
                <HabitIcon name={habit.icon} size={16} strokeWidth={1.8} />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-[12px] font-medium text-ink-100 truncate leading-tight">
                  {habit.name}
                </span>
                <span className="mt-1 block h-1 rounded-full bg-surface-raised overflow-hidden">
                  <span
                    className="block h-full rounded-full"
                    style={{ width: `${Math.min(100, rate)}%`, backgroundColor: habit.color }}
                  />
                </span>
              </span>
              <span className="shrink-0 text-left leading-none">
                <span className="block text-[13px] font-bold text-ink-100 tabular-nums">{rate}%</span>
                <span
                  className={`block mt-1 text-[10px] tabular-nums ${
                    pts > 0 ? 'text-forest-500' : pts < 0 ? 'text-red-400' : 'text-ink-300'
                  }`}
                >
                  {pts > 0 ? `+${pts}` : pts}
                </span>
              </span>
            </button>
          );
        })}
      </ScrollY>
      {gap !== 0 && (
        <p className="shrink-0 mt-1.5 text-[10px] text-ink-300 leading-snug">
          + התאמת אדמין / הרגלים ישנים:{' '}
          <span className={`tabular-nums font-medium ${gap > 0 ? 'text-forest-500' : 'text-red-400'}`}>
            {gap > 0 ? '+' : ''}
            {gap}
          </span>{' '}
          נק׳
        </p>
      )}
    </div>
  );
}
