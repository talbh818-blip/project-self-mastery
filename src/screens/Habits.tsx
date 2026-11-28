import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  LayoutGrid,
  Plus,
  Rows3,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import {
  addMonths,
  addWeeks,
  formatMonthLong,
  formatRangeShort,
  getMonthRange,
  getWeekRange,
  hebrewDayShort,
  isFuture,
  isSameDay,
  relativeMonthLabel,
  relativeWeekLabel,
  toDateString,
} from '../features/habits/week';
import {
  SLOT_INDEXES,
  type Habit,
  type HabitCellNote,
  type LogStatus,
  type SlotIndex,
  type SlotView,
} from '../features/habits/types';
import { HabitIcon } from '../features/habits/HabitIcon';
import { HabitDescription } from '../features/habits/HabitDescription';
import { HabitPickerSheet } from '../features/habits/HabitPickerSheet';
import { HabitDetailSheet } from '../features/habits/HabitDetailSheet';
import { ArchiveSheet } from '../features/habits/ArchiveSheet';
import { CellNoteSheet } from '../features/habits/CellNoteSheet';
import { useCellNotes } from '../features/habits/useCellNotes';
import type { CellNoteInput } from '../features/habits/cellNotes';
import {
  displayPoints,
  isDateLockedV2,
  type CombinedStats,
} from '../features/habits/scoring2';
import {
  nextAmountInCycle,
  nextMarkInCycle,
} from '../features/habits/mutations';
import { useHabitData } from '../features/habits/useHabitData';
import {
  type HabitScoreResult,
  type UserStats,
} from '../features/habits/scoring';
import { CumulativeScoreChart } from '../features/habits/CumulativeScoreChart';
import {
  ArchiveDropZone,
  DayCell,
  MonthCell,
  SortableHabitList,
  computeWeekCells,
  hexWithAlpha,
  type DragHandleListeners,
  type DragHandleRef,
} from '../features/habits/habitGridParts';
import {
  DATA_RANGE_DAYS,
  DATA_RANGE_LABEL,
  HabitDataCard,
  KpiCard,
  WeekdayBars,
  YearlyHeatmap,
  computeDataMetrics,
  type DataRange,
} from '../features/habits/dataWidgets';
import { HabitsDesktop } from '../features/habits/HabitsDesktop';
import { useVisionLayoutPref } from '../features/vision/useVisionLayoutPref';
import { TreeCard, YoungTree } from '../features/tree/TreeCard';
import { Emoji } from '../components/Emoji';
import { CompassLoader } from '../components/CompassLoader';
import { useCurrentProfile } from '../features/admin/ProfileContext';

type ViewMode = 'week' | 'month' | 'data';

export function Habits() {
  const { user } = useAuth();
  const { profile, loading: profileLoading } = useCurrentProfile();
  // Wide screens in "מחשב" mode get the one-screen desktop dashboard
  // (HabitsDesktop); phones — and "נייד" mode — keep the layout below as is.
  const { mode: layoutMode } = useVisionLayoutPref();
  const isDesktop = layoutMode === 'desktop';
  const today = useMemo(() => new Date(), []);
  const tomorrow = useMemo(() => {
    const t = new Date(today);
    t.setDate(t.getDate() + 1);
    return t;
  }, [today]);
  const maxWeekStart = useMemo(() => getWeekRange(tomorrow).start, [tomorrow]);

  const [viewMode, setViewMode] = useState<ViewMode>('week');
  const [weekAnchor, setWeekAnchor] = useState<Date>(today);
  const [monthAnchor, setMonthAnchor] = useState<Date>(today);
  const [dataRange, setDataRange] = useState<DataRange>('30d');

  const weekRange = useMemo(() => getWeekRange(weekAnchor), [weekAnchor]);
  const monthRange = useMemo(() => getMonthRange(monthAnchor), [monthAnchor]);

  const canGoNextWeek =
    toDateString(getWeekRange(addWeeks(weekAnchor, 1)).start) <= toDateString(maxWeekStart);
  const canGoNextMonth =
    monthAnchor.getFullYear() * 12 + monthAnchor.getMonth() <
    today.getFullYear() * 12 + today.getMonth();

  // Single source of truth for the user's habit data. Mutations are optimistic
  // — UI updates immediately and persists in the background. No refetching.
  const data = useHabitData(user?.id ?? null);

  // Per-cell notes (long-press a day cell). Isolated from useHabitData so a
  // failure here can never break the grid — see useCellNotes / cellNotes.ts.
  const cellNotes = useCellNotes(user?.id ?? null);

  // Derive slots for the visible week and for today (used by + button +
  // monthly heatmap which always shows the user's CURRENT habits).
  const weekSlots = useMemo(
    () => data.slotsForRange(weekRange),
    [data, weekRange],
  );
  const todayWeekRange = useMemo(() => getWeekRange(today), [today]);
  const todaySlots = useMemo(
    () => data.slotsForRange(todayWeekRange),
    [data, todayWeekRange],
  );

  const [pickerSlot, setPickerSlot] = useState<SlotIndex | null>(null);
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const [detailHabit, setDetailHabit] = useState<Habit | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);
  // The cell whose note popup is open (long-press target), or null.
  const [noteTarget, setNoteTarget] = useState<{ habit: Habit; date: string } | null>(null);

  const handleCellClick = async (
    habit: Habit,
    date: string,
    currentMark: LogStatus | undefined,
    currentAmount: number | null | undefined,
  ) => {
    if (!user) return;
    // Accidental-unmark undo: re-tapping a now-blank cell that was unmarked in
    // the last hour restores its EXACT prior mark + points (bypasses the lock /
    // decay recompute). Only when the cell is currently blank.
    if (currentMark === undefined) {
      try {
        if (await data.restoreRecentMark(habit.id, date)) {
          setMutationError(null);
          return;
        }
      } catch (e) {
        setMutationError(e instanceof Error ? e.message : 'שגיאה בשמירה');
        return;
      }
    }
    // Past the 4-day window the date is locked for SCORING — but the user can
    // still RECORD it as a personal note. We write a 'V_late' mark: it shows
    // as a green V, yet every scoring path ignores it (no points, the miss
    // penalty stays, no streak revival). A real scored 'V' that's now old is
    // frozen history — leave it untouched so the score never shifts backward.
    if (isDateLockedV2(date, new Date())) {
      if (currentMark === 'V') return; // frozen scored mark — don't disturb it
      const next: LogStatus | null = currentMark === 'V_late' ? null : 'V_late';
      try {
        await data.setLog({ habitId: habit.id, date, status: next, amount: null });
        setMutationError(null);
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'שגיאה בשמירה';
        setMutationError(msg);
      }
      return;
    }
    try {
      if (habit.is_quantitative) {
        // The tap counter cycles up to the MAX cap when one is set (lets you
        // record above the points target), otherwise up to the target itself.
        const target = habit.quantitative_target ?? 10;
        const cap = habit.quantitative_max ?? target;
        const nextAmount = nextAmountInCycle(currentAmount, cap);
        await data.setLog({
          habitId: habit.id,
          date,
          status: nextAmount === null ? null : 'V',
          amount: nextAmount,
        });
      } else {
        const next = nextMarkInCycle(currentMark);
        await data.setLog({
          habitId: habit.id,
          date,
          status: next,
          amount: null,
        });
      }
      setMutationError(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'שגיאה בשמירה';
      setMutationError(msg);
    }
  };

  // Admin-applied score adjustment is added on top of the computed total so
  // admin edits flow through to the same number the user sees everywhere.
  // The total = frozen v1 (pre-epoch days) + v2 (the monthly-pie system),
  // FLOORED at 0 with debt forgiveness — a score never reads negative.
  const totalScore = displayPoints(
    Math.max(0, (data.combined?.flooredTotalScore ?? 0) + (profile?.score_adjustment ?? 0)),
  );

  // The tree's score math (totalScore − cycle_score_floor) is only meaningful
  // once BOTH the habit data AND the profile have loaded. Until then we hold
  // the tree card in a skeleton and suppress score animations — otherwise the
  // briefly-zero floor makes the meter flash "ready to plant" and fires a
  // bogus "+N" pop as the score jumps from 0 to its real value on first load.
  const treeReady = data.status === 'ready' && !profileLoading;

  // Detect score deltas to drive the pop/float animation. Tracking only
  // begins once everything is loaded, and the first settled value is treated
  // as "no change" (no animation), so a page refresh never animates.
  const prevScoreRef = useRef<number | null>(null);
  const [scoreAnim, setScoreAnim] = useState<{ key: number; delta: number } | null>(null);
  useEffect(() => {
    if (!treeReady) return; // don't track score changes mid-load
    const prev = prevScoreRef.current;
    prevScoreRef.current = totalScore;
    if (prev === null) return; // first settled value — no animation
    if (totalScore === prev) return;
    const delta = totalScore - prev;
    const key = Date.now();
    setScoreAnim({ key, delta });
    const ms = delta > 0 ? 1150 : 950;
    const t = setTimeout(() => {
      setScoreAnim((cur) => (cur && cur.key === key ? null : cur));
    }, ms);
    return () => clearTimeout(t);
  }, [totalScore, treeReady]);

  const nextEmptySlot: SlotIndex | null = useMemo(() => {
    if (data.status !== 'ready') return null;
    for (const i of SLOT_INDEXES) {
      const slot = todaySlots.find((s) => s.slot_index === i);
      if (!slot?.habit) return i;
    }
    return null;
  }, [data.status, todaySlots]);

  return (
    <section className="text-ink-100">
      {isDesktop ? (
        <HabitsDesktop
          tree={{
            totalScore,
            v1Total: data.combined?.v1Total ?? 0,
            v2Total: data.combined?.v2.totalV2 ?? 0,
            userId: user?.id ?? '',
            scoreAnim,
            ready: treeReady,
          }}
          status={data.status}
          error={data.error}
          // The desktop always shows the data column, so it has no "data"
          // view of its own — a leftover 'data' choice falls back to week.
          view={viewMode === 'month' ? 'month' : 'week'}
          onViewChange={setViewMode}
          today={today}
          weekDays={weekRange.days}
          monthDays={monthRange.days}
          weekNav={{
            mainLabel: relativeWeekLabel(weekAnchor, today),
            subLabel: formatRangeShort(weekRange),
            onPrev: () => setWeekAnchor(addWeeks(weekAnchor, -1)),
            onNext: () => canGoNextWeek && setWeekAnchor(addWeeks(weekAnchor, 1)),
            canNext: canGoNextWeek,
            prevAriaLabel: 'שבוע קודם',
            nextAriaLabel: 'שבוע הבא',
          }}
          monthNav={{
            mainLabel: relativeMonthLabel(monthAnchor, today),
            subLabel: formatMonthLong(monthAnchor),
            onPrev: () => setMonthAnchor(addMonths(monthAnchor, -1)),
            onNext: () => canGoNextMonth && setMonthAnchor(addMonths(monthAnchor, 1)),
            canNext: canGoNextMonth,
            prevAriaLabel: 'חודש קודם',
            nextAriaLabel: 'חודש הבא',
          }}
          weekSlots={weekSlots}
          todaySlots={todaySlots}
          stats={data.stats}
          combined={data.combined}
          scoreAdjustment={profile?.score_adjustment ?? 0}
          treesPlanted={profile?.trees_planted ?? 0}
          dataRange={dataRange}
          onDataRangeChange={setDataRange}
          canAddHabit={!!nextEmptySlot}
          onAddHabit={() => nextEmptySlot && setPickerSlot(nextEmptySlot)}
          onShowDetail={setDetailHabit}
          onMarkCell={handleCellClick}
          onReorder={data.reorderHabits}
          onOpenArchive={() => setArchiveOpen(true)}
          onArchiveHabit={data.archiveHabit}
          getNote={cellNotes.getNote}
          onLongPressCell={(habit, date) => setNoteTarget({ habit, date })}
          mutationError={mutationError}
        />
      ) : (
      <>
      {/* Digital tree — score drives growth; watered on every V */}
      <TreeCard
        totalScore={totalScore}
        v1Total={data.combined?.v1Total ?? 0}
        v2Total={data.combined?.v2.totalV2 ?? 0}
        userId={user?.id ?? ''}
        scoreAnim={scoreAnim}
        ready={treeReady}
      />

      {/* Action row: + הרגל | view toggle | archive | period nav.
          In RTL the DOM order maps right→left, so the + button is rightmost
          and the nav box flexes to fill the leftmost space.

          Fixed height + items-center: button sizes stay identical across
          week / month / data views regardless of how long the NavBar's
          inner label happens to be. Without this, a longer subLabel can
          push NavBar to wrap and items-stretch then resizes every sibling. */}
      <div className="mb-4 flex items-center gap-1.5 sm:gap-2 h-12">
        <button
          type="button"
          onClick={() => nextEmptySlot && setPickerSlot(nextEmptySlot)}
          disabled={!nextEmptySlot}
          className="shrink-0 h-full rounded-2xl border border-surface-border bg-surface-card px-2.5 min-[379px]:px-4 flex items-center gap-1.5 min-[379px]:gap-2 text-ink-100 hover:bg-surface-raised transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          aria-label="הוסף הרגל"
          title="הוסף הרגל"
        >
          <span className="w-6 h-6 rounded-full border-2 border-current flex items-center justify-center shrink-0">
            <Plus size={14} strokeWidth={3} />
          </span>
          {/* "הרגל" label hidden below 379px so the NavBar period selector
              has enough room for its date label at narrow phones. At
              379px+ both icon and label appear together. The + icon
              alone is recognised as "add"; aria-label/title keep the
              action discoverable to screen readers and tooltips. */}
          <span className="hidden min-[379px]:inline text-base font-medium">הרגל</span>
        </button>

        {/* View toggle (icons evoke the layout: rows for week, grid for month) */}
        <div className="shrink-0 h-full flex items-center bg-surface-card border border-surface-border rounded-2xl p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('week')}
            className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center transition-colors ${
              viewMode === 'week'
                ? 'bg-forest-700 text-on-accent'
                : 'text-ink-300 hover:text-ink-100'
            }`}
            aria-label="תצוגה שבועית"
            title="שבועי"
          >
            <Rows3 size={18} strokeWidth={1.9} />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('month')}
            className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center transition-colors ${
              viewMode === 'month'
                ? 'bg-forest-700 text-on-accent'
                : 'text-ink-300 hover:text-ink-100'
            }`}
            aria-label="תצוגה חודשית"
            title="חודשי"
          >
            <LayoutGrid size={18} strokeWidth={1.9} />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('data')}
            className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center transition-colors ${
              viewMode === 'data'
                ? 'bg-forest-700 text-on-accent'
                : 'text-ink-300 hover:text-ink-100'
            }`}
            aria-label="תצוגת נתונים"
            title="נתונים"
          >
            <BarChart3 size={18} strokeWidth={1.9} />
          </button>
        </div>

        {viewMode === 'week' && (
          <NavBar
            onPrev={() => setWeekAnchor(addWeeks(weekAnchor, -1))}
            onNext={() => canGoNextWeek && setWeekAnchor(addWeeks(weekAnchor, 1))}
            canNext={canGoNextWeek}
            mainLabel={relativeWeekLabel(weekAnchor, today)}
            subLabel={formatRangeShort(weekRange)}
            prevAriaLabel="שבוע קודם"
            nextAriaLabel="שבוע הבא"
          />
        )}
        {viewMode === 'month' && (
          <NavBar
            onPrev={() => setMonthAnchor(addMonths(monthAnchor, -1))}
            onNext={() =>
              canGoNextMonth && setMonthAnchor(addMonths(monthAnchor, 1))
            }
            canNext={canGoNextMonth}
            mainLabel={relativeMonthLabel(monthAnchor, today)}
            subLabel={formatMonthLong(monthAnchor)}
            prevAriaLabel="חודש קודם"
            nextAriaLabel="חודש הבא"
          />
        )}
        {viewMode === 'data' && (() => {
          // Reuse the NavBar shape (chevrons + centered label) so the toolbar
          // height stays stable across modes. Right arrow widens the range,
          // left arrow narrows it. Disabled at the endpoints.
          const order: DataRange[] = ['7d', '30d', '365d'];
          const idx = order.indexOf(dataRange);
          const canWiden = idx < order.length - 1;
          const canNarrow = idx > 0;
          return (
            <NavBar
              onPrev={() => canWiden && setDataRange(order[idx + 1])}
              onNext={() => canNarrow && setDataRange(order[idx - 1])}
              canPrev={canWiden}
              canNext={canNarrow}
              mainLabel={DATA_RANGE_LABEL[dataRange]}
              subLabel={`${DATA_RANGE_DAYS[dataRange]} ימים`}
              prevAriaLabel="טווח רחב יותר"
              nextAriaLabel="טווח צר יותר"
            />
          );
        })()}
      </div>

      {/* Body */}
      {data.status === 'error' && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 text-red-400 light:text-red-700 text-sm px-4 py-3">
          שגיאה: {data.error}
        </div>
      )}
      {data.status === 'loading' && (
        <div className="py-8">
          <CompassLoader size="md" />
        </div>
      )}
      {data.status === 'ready' && viewMode === 'week' && (
        <HabitsList
          slots={weekSlots}
          days={weekRange.days}
          today={today}
          stats={data.stats}
          pointsByHabit={data.combined?.flooredPointsByHabit ?? null}
          onShowDetail={setDetailHabit}
          onMarkCell={handleCellClick}
          onReorder={data.reorderHabits}
          onOpenArchive={() => setArchiveOpen(true)}
          onArchiveHabit={data.archiveHabit}
          getNote={cellNotes.getNote}
          onLongPressCell={(habit, date) => setNoteTarget({ habit, date })}
        />
      )}
      {data.status === 'ready' && viewMode === 'data' && (
        <DataView
          slots={todaySlots}
          stats={data.stats}
          combined={data.combined}
          range={dataRange}
          today={today}
          onShowDetail={setDetailHabit}
        />
      )}
      {data.status === 'ready' && viewMode === 'month' && (
        <MonthHeatmap
          slots={todaySlots}
          days={monthRange.days}
          today={today}
          stats={data.stats}
          onShowDetail={setDetailHabit}
          onMarkCell={handleCellClick}
          onReorder={data.reorderHabits}
          loading={false}
          error={null}
        />
      )}

      {mutationError && (
        <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 text-red-400 light:text-red-700 text-sm px-4 py-2">
          {mutationError}
        </div>
      )}
      </>
      )}

      {user && (
        <HabitPickerSheet
          open={pickerSlot !== null || editingHabit !== null}
          slotIndex={pickerSlot}
          editingHabit={editingHabit}
          onClose={() => {
            setPickerSlot(null);
            setEditingHabit(null);
          }}
          onSubmit={async (input) => {
            if (editingHabit) {
              await data.updateHabit({ habitId: editingHabit.id, input });
            } else if (pickerSlot !== null) {
              await data.createHabit({ slotIndex: pickerSlot, input });
            }
          }}
        />
      )}

      {user && (
        <HabitDetailSheet
          open={detailHabit !== null}
          habit={detailHabit}
          stats={
            detailHabit && data.stats
              ? (() => {
                  // The sheet shows totalPoints — override the v1 number with
                  // the combined (frozen v1 + v2) one the rest of the UI shows.
                  const s = data.stats.byHabit.get(detailHabit.id);
                  if (!s) return null;
                  const pts = data.combined?.flooredPointsByHabit.get(detailHabit.id);
                  return pts === undefined
                    ? s
                    : { ...s, totalPoints: displayPoints(pts) };
                })()
              : null
          }
          onClose={() => setDetailHabit(null)}
          onEdit={() => {
            if (!detailHabit) return;
            const h = detailHabit;
            setDetailHabit(null);
            setEditingHabit(h);
          }}
          onArchive={async () => {
            if (!detailHabit) return;
            await data.archiveHabit(detailHabit.id);
          }}
        />
      )}

      <ArchiveSheet
        open={archiveOpen}
        habits={data.habits.filter((h) => h.archived_at !== null)}
        onClose={() => setArchiveOpen(false)}
        onRestore={async (id) => {
          await data.restoreHabit(id);
        }}
        onDelete={async (id) => {
          await data.deleteHabitPermanently(id);
        }}
      />

      {/* Per-cell note popup (long-press a day cell). */}
      {noteTarget && (
        <CellNoteSheet
          habit={noteTarget.habit}
          date={noteTarget.date}
          note={cellNotes.getNote(noteTarget.habit.id, noteTarget.date)}
          onClose={() => setNoteTarget(null)}
          onSave={(input: CellNoteInput) =>
            cellNotes.saveNote(noteTarget.habit.id, noteTarget.date, input)
          }
        />
      )}
    </section>
  );
}

// ----------------------------------------------------------------------------
// NavBar — generic left/right nav with a label, used for week and month views.
// ----------------------------------------------------------------------------
function NavBar({
  onPrev,
  onNext,
  canPrev = true,
  canNext,
  mainLabel,
  subLabel,
  prevAriaLabel,
  nextAriaLabel,
}: {
  onPrev: () => void;
  onNext: () => void;
  canPrev?: boolean;
  canNext: boolean;
  mainLabel: string;
  subLabel: string;
  prevAriaLabel: string;
  nextAriaLabel: string;
}) {
  return (
    <div className="flex-1 min-w-0 h-full rounded-2xl border border-surface-border bg-surface-card flex items-center justify-between px-1 overflow-hidden">
      <button
        type="button"
        onClick={() => canPrev && onPrev()}
        disabled={!canPrev}
        className="shrink-0 p-1.5 text-ink-300 hover:text-ink-100 disabled:opacity-30 disabled:cursor-not-allowed"
        aria-label={prevAriaLabel}
      >
        <ChevronRight size={18} />
      </button>
      {/* Centre label — inline whiteSpace/overflow styles (not just the
          tailwind `truncate` class) because in some build configurations
          the class doesn't reach the bundle and the text wraps onto
          extra lines, which then resizes the whole toolbar. Inline
          styles can't be purged, so this is the bulletproof version. */}
      <div className="text-center leading-tight min-w-0 flex-1 px-1">
        <div
          className="text-sm font-semibold"
          style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {mainLabel}
        </div>
        <div
          className="text-[10px] text-ink-300 mt-0.5"
          style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {subLabel}
        </div>
      </div>
      <button
        type="button"
        onClick={() => canNext && onNext()}
        disabled={!canNext}
        className="shrink-0 p-1.5 text-ink-300 hover:text-ink-100 disabled:opacity-30 disabled:cursor-not-allowed"
        aria-label={nextAriaLabel}
      >
        <ChevronLeft size={18} />
      </button>
    </div>
  );
}

// ----------------------------------------------------------------------------
// HabitsList — header row of day labels + one row per filled slot. (Week view)
// ----------------------------------------------------------------------------
function HabitsList({
  slots,
  days,
  today,
  stats,
  pointsByHabit,
  onShowDetail,
  onMarkCell,
  onReorder,
  onOpenArchive,
  onArchiveHabit,
  getNote,
  onLongPressCell,
}: {
  slots: SlotView[];
  days: Date[];
  today: Date;
  stats: UserStats | null;
  /** Combined (frozen v1 + v2) points per habit — the displayed numbers. */
  pointsByHabit: Map<string, number> | null;
  onShowDetail: (habit: Habit) => void;
  onMarkCell: (
    habit: Habit,
    date: string,
    currentMark: LogStatus | undefined,
    currentAmount: number | null | undefined,
  ) => void;
  onReorder: (orderedHabitIds: string[]) => Promise<void>;
  onOpenArchive: () => void;
  onArchiveHabit: (habitId: string) => Promise<void>;
  /** Per-cell note lookup + long-press handler (opens the note popup). */
  getNote: (habitId: string, date: string) => HabitCellNote | undefined;
  onLongPressCell: (habit: Habit, date: string) => void;
}) {
  const effectiveFor = (habitId: string, dateStr: string): LogStatus | undefined => {
    const r = stats?.byHabit.get(habitId);
    if (!r) return undefined;
    const s = r.effectiveByDate.get(dateStr);
    if (s === 'blank' || s === undefined) return undefined;
    return s;
  };

  const filledSlots = SLOT_INDEXES.map((i) =>
    slots.find((s) => s.slot_index === i),
  ).filter((s): s is SlotView => !!s?.habit);

  // Single list, sorted by user-controlled sort_order. Positive and negative
  // habits are mixed together — the user can interleave them however they
  // want by dragging.
  const sortedSlots = [...filledSlots].sort(
    (a, b) => (a.habit!.sort_order ?? 0) - (b.habit!.sort_order ?? 0),
  );

  if (filledSlots.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-surface-border bg-surface-card/40 px-4 py-10 text-center text-ink-300 text-sm">
        עוד אין הרגלים. לחץ על "+ הרגל" למעלה כדי להתחיל.
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <SortableHabitList
        slots={sortedSlots}
        onReorder={onReorder}
        onArchive={onArchiveHabit}
        archiveZone={
          // Day-labels header — lives INSIDE the DndContext so the
          // ArchiveDropZone droppable registers correctly.
          // Outer layout uses CSS Grid (not flex) so the icon column and
          // the 7-day column align identically across the day-headers row
          // and every habit row below, no matter what RTL/flex quirks the
          // browser applies.
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-2 px-2 sm:px-3 mb-2.5">
            <ArchiveDropZone onClick={onOpenArchive} />
            <div
              className="grid gap-1 sm:gap-2"
              style={{ gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }}
            >
              {days.map((d, i) => (
                <DayHeader key={i} day={d} isToday={isSameDay(d, today)} />
              ))}
            </div>
          </div>
        }
        renderRow={(slot, dragHandleRef, dragListeners) => (
          <HabitRow
            slot={slot}
            days={days}
            today={today}
            effectiveFor={(date) => effectiveFor(slot.habit!.id, date)}
            currentStreak={stats?.byHabit.get(slot.habit!.id)?.currentStreak ?? 0}
            totalPoints={displayPoints(pointsByHabit?.get(slot.habit!.id) ?? 0)}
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
  // Day label on top, date on bottom. Compact single-letter Hebrew letter
  // (א׳, ב׳, …) for normal days; the literal word "היום" replaces the letter
  // on today so it pops out at a glance.
  const label = isToday ? 'היום' : hebrewDayShort(day);
  if (isToday) {
    return (
      <div className="flex flex-col items-center justify-center leading-none py-1 rounded-md bg-ink-100/15 border border-ink-100/50 text-ink-100 font-bold">
        <span className="text-[10px]">{label}</span>
        <span className="text-[9px] mt-0.5">{day.getDate()}</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center leading-none py-1 text-ink-300">
      <span className="text-[10px]">{label}</span>
      <span className="text-[9px] mt-0.5 opacity-90">{day.getDate()}</span>
    </div>
  );
}

// ----------------------------------------------------------------------------
// HabitRow — one habit (week view). Tinted green when weekly target hit.
// ----------------------------------------------------------------------------
function HabitRow({
  slot,
  days,
  today,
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
  effectiveFor: (dateStr: string) => LogStatus | undefined;
  currentStreak: number;
  totalPoints: number;
  onShowDetail: () => void;
  onMarkCell: (
    habit: Habit,
    date: string,
    currentMark: LogStatus | undefined,
    currentAmount: number | null | undefined,
  ) => void;
  getNote: (habitId: string, date: string) => HabitCellNote | undefined;
  onLongPressCell: (habit: Habit, date: string) => void;
  dragHandleRef?: DragHandleRef;
  dragListeners?: DragHandleListeners;
}) {
  const habit = slot.habit!;
  // Subtle color-tinted tile, icon always white for clean contrast.
  const iconTileStyle: React.CSSProperties = {
    backgroundColor: hexWithAlpha(habit.color, 0.12),
    color: habit.color,
  };

  // Count via the engine's verdict only — a raw log can be status 'V' with a
  // below-target amount (a partial), which must not count as a completion.
  const weeklyCompletions = days.reduce((acc, d) => {
    const m = effectiveFor(toDateString(d));
    return m === 'V' ? acc + 1 : acc;
  }, 0);

  // Period-target progress shown next to the name. Daily habits show nothing;
  // weekly counts V's in the visible week, monthly counts V's across the whole
  // calendar month that the visible week sits in.
  let periodLabel: string | null = null;
  let periodDone = 0;
  if (habit.frequency_period === 'weekly') {
    periodLabel = 'יעד שבועי';
    periodDone = weeklyCompletions;
  } else if (habit.frequency_period === 'monthly') {
    periodLabel = 'יעד חודשי';
    const ref = days[Math.floor(days.length / 2)] ?? days[0] ?? today;
    const y = ref.getFullYear();
    const m = ref.getMonth();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    for (let d = 1; d <= daysInMonth; d++) {
      if (effectiveFor(toDateString(new Date(y, m, d))) === 'V') periodDone++;
    }
  }

  // Description expander. Remembered per-habit in localStorage so it stays
  // open (or closed) across visits.
  const hasDescription = !!habit.description && habit.description.trim().length > 0;
  const descKey = `habit-desc-open-${habit.id}`;
  const [descOpen, setDescOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(descKey) === '1';
    } catch {
      return false;
    }
  });
  const toggleDesc = () => {
    setDescOpen((prev) => {
      const next = !prev;
      try {
        if (next) localStorage.setItem(descKey, '1');
        else localStorage.removeItem(descKey);
      } catch {
        /* ignore storage failures */
      }
      return next;
    });
  };

  return (
    <div className="relative rounded-2xl border border-surface-border bg-surface-card px-2 sm:px-3 py-2.5">
      {/* Top row: icon tile (its own block) + cells grid (separate block).
          CSS Grid (not flex) so the icon column + 7-day grid stay locked to
          the same column geometry as the day-headers row above. */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
        {/* Icon tile — DRAG HANDLE. A quick tap opens the detail sheet; a
            long-press (250ms) starts a drag. `touchAction:'none'` is what
            lets dnd-kit's TouchSensor intercept the long-press here, while
            the rest of the row keeps `touchAction:'auto'` so the page is
            still freely scrollable on mobile. */}
        <button
          ref={dragHandleRef}
          type="button"
          onClick={onShowDetail}
          className="relative w-10 h-10 sm:w-12 sm:h-12 rounded-xl flex items-center justify-center shrink-0 hover:opacity-80 transition-opacity"
          style={{ ...iconTileStyle, touchAction: 'none' }}
          aria-label="פרטי הרגל"
          {...dragListeners}
        >
          <HabitIcon name={habit.icon} size={26} strokeWidth={1.8} />
          {/* Difficulty is intentionally NOT shown on the row icon — the
              colored dot lives only in the detail sheet now. */}
        </button>

        <div className="grid gap-1 sm:gap-2" style={{gridTemplateColumns: 'repeat(7, minmax(0, 1fr))'}}>
          {computeWeekCells({ slot, days, today, effectiveFor }).map((c, i) => (
            <DayCell
              key={i}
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
      </div>

      {/* Bottom: habit name + weekly progress on a single line. The metadata
          (type / difficulty / points / streak) now lives inside the drawer.
          A chevron at the far end (left in RTL) toggles that drawer. */}
      <div className="mt-2 flex items-center gap-1.5">
        <button
          type="button"
          onClick={onShowDetail}
          className="flex-1 min-w-0 flex items-center gap-1.5 text-right hover:opacity-80 transition-opacity"
          aria-label="פרטי הרגל"
        >
          <span className="text-sm font-medium text-ink-100 truncate min-w-0">
            {habit.name}
          </span>
          {/* Weekly / monthly target progress (daily habits show nothing).
              Separated from the name by a bullet, in white at 80% opacity so
              it's clearly secondary to (but not part of) the habit name. */}
          {periodLabel && (
            <span className="shrink-0 text-[11px] text-ink-300">
              · {periodLabel}: {periodDone}/{habit.frequency_target}
            </span>
          )}
        </button>
        {/* Drawer toggle — always available; the drawer holds the habit's
            metadata line and, when set, its description. */}
        <button
          type="button"
          onClick={toggleDesc}
          className="shrink-0 -m-1 p-1 text-ink-300 hover:text-ink-100 transition-colors"
          aria-label={descOpen ? 'הסתר פרטים' : 'הצג פרטים'}
          aria-expanded={descOpen}
        >
          {/* Single minimalist chevron — points down, flips up when open. */}
          <ChevronDown
            size={16}
            className={descOpen ? 'rotate-180' : ''}
            style={{ transition: 'transform 360ms cubic-bezier(0.65, 0, 0.35, 1)' }}
          />
        </button>
      </div>

      {/* Drawer — opens/closes like a drawer with a smooth, symmetric
          ease-in-out. Uses the grid-rows 0fr↔1fr technique so the height
          animates naturally (no pixel measuring), plus an opacity fade for
          extra polish. Holds a one-line metadata summary and, when set, the
          description. State persists via localStorage. */}
      <div
        className="grid"
        style={{
          gridTemplateRows: descOpen ? '1fr' : '0fr',
          transition: 'grid-template-rows 360ms cubic-bezier(0.65, 0, 0.35, 1)',
        }}
      >
        <div
          className="overflow-hidden min-h-0"
          style={{
            opacity: descOpen ? 1 : 0,
            transition: 'opacity 300ms cubic-bezier(0.65, 0, 0.35, 1)',
          }}
        >
          <div className="mt-2 pt-2 border-t border-surface-border">
            {/* Metadata summary — one line: type · difficulty · points · streak */}
            <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-[11px]">
              {/* Type */}
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full border ${
                  habit.type === 'positive'
                    ? 'border-forest-500/60 text-forest-700'
                    : 'border-red-500/60 text-red-400'
                }`}
              >
                {habit.type === 'positive' ? 'הרגל' : 'התמכרות'}
              </span>
              {/* Difficulty — almost-white for easy reading */}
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
                {habit.difficulty === 'easy'
                  ? 'קל'
                  : habit.difficulty === 'medium'
                  ? 'בינוני'
                  : 'קשה'}
              </span>
              {/* Current streak — only for a positive streak of more than
                  3 days. Placed before the points so (RTL) it reads first. */}
              {currentStreak > 3 && (
                <>
                  <span className="text-ink-500">·</span>
                  <span className="text-amber-400 inline-flex items-center gap-0.5">
                    <Emoji emoji="🔥" size={11} /> {currentStreak}
                  </span>
                </>
              )}
              {/* Points from this habit (all-time) — almost-white when
                  neutral; keeps the green/red tint for gains/losses. */}
              <span className="text-ink-500">·</span>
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
            </div>

            {/* Description, in the chosen format, below the metadata line. */}
            {hasDescription && (
              <div className="mt-2">
                <HabitDescription
                  description={habit.description!}
                  format={habit.description_format}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------
// MonthHeatmap — month view. One compact strip of cells per active habit.
// Cells are 8px squares colored by status / amount.
// ----------------------------------------------------------------------------
function MonthHeatmap({
  slots,
  days,
  today,
  stats,
  onShowDetail,
  onMarkCell,
  onReorder,
  loading,
  error,
}: {
  slots: SlotView[];
  days: Date[];
  today: Date;
  stats: UserStats | null;
  onShowDetail: (habit: Habit) => void;
  onMarkCell: (
    habit: Habit,
    date: string,
    currentMark: LogStatus | undefined,
    currentAmount: number | null | undefined,
  ) => void;
  onReorder: (orderedHabitIds: string[]) => Promise<void>;
  loading: boolean;
  error: string | null;
}) {
  if (error) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 text-red-400 light:text-red-700 text-sm px-4 py-3">
        שגיאה: {error}
      </div>
    );
  }
  if (loading) {
    return (
      <div className="py-8">
        <CompassLoader size="md" />
      </div>
    );
  }
  const filledSlots = SLOT_INDEXES.map((i) =>
    slots.find((s) => s.slot_index === i),
  ).filter((s): s is SlotView => !!s?.habit);

  // Same sorting rules as week view — a single list ordered by sort_order.
  const sortedSlots = [...filledSlots].sort(
    (a, b) => (a.habit!.sort_order ?? 0) - (b.habit!.sort_order ?? 0),
  );

  if (filledSlots.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-surface-border bg-surface-card/40 px-4 py-10 text-center text-ink-300 text-sm">
        עוד אין הרגלים. לחץ על "+ הרגל" למעלה כדי להתחיל.
      </div>
    );
  }

  return (
    <SortableHabitList
      slots={sortedSlots}
      onReorder={onReorder}
      renderRow={(slot, dragHandleRef, dragListeners) => (
        <MonthHabitRow
          slot={slot}
          days={days}
          today={today}
          habitStats={stats?.byHabit.get(slot.habit!.id) ?? null}
          onShowDetail={() => onShowDetail(slot.habit!)}
          onMarkCell={onMarkCell}
          dragHandleRef={dragHandleRef}
          dragListeners={dragListeners}
        />
      )}
    />
  );
}

function MonthHabitRow({
  slot,
  days,
  today,
  habitStats,
  onShowDetail,
  onMarkCell,
  dragHandleRef,
  dragListeners,
}: {
  slot: SlotView;
  days: Date[];
  today: Date;
  habitStats: HabitScoreResult | null;
  onShowDetail: () => void;
  onMarkCell: (
    habit: Habit,
    date: string,
    currentMark: LogStatus | undefined,
    currentAmount: number | null | undefined,
  ) => void;
  dragHandleRef?: DragHandleRef;
  dragListeners?: DragHandleListeners;
}) {
  const habit = slot.habit!;
  const iconTileStyle: React.CSSProperties = {
    backgroundColor: hexWithAlpha(habit.color, 0.12),
    color: habit.color,
  };

  // Count Vs in the visible month.
  const monthCompletions = days.reduce((acc, d) => {
    const dateStr = toDateString(d);
    const s = habitStats?.effectiveByDate.get(dateStr);
    return s === 'V' ? acc + 1 : acc;
  }, 0);

  // Pull the same stat indicators the week view shows so the two layouts
  // feel like the same habit "card" in different orientations.
  const currentStreak = habitStats?.currentStreak ?? 0;

  return (
    <div className="rounded-2xl border border-surface-border bg-surface-card px-2 sm:px-3 py-2.5">
      {/* Header: icon tile (drag handle) + name/info (detail tap) side by side */}
      <div className="flex items-center gap-2 sm:gap-2.5 mb-2">
        {/* Icon tile — DRAG HANDLE. `touchAction:'none'` lets dnd-kit
            intercept the long-press; a quick tap still fires onClick →
            opens detail. The rest of the row keeps `touchAction:'auto'`
            so the page is freely scrollable on mobile. */}
        <button
          ref={dragHandleRef}
          type="button"
          onClick={onShowDetail}
          className="relative w-10 h-10 sm:w-11 sm:h-11 rounded-xl flex items-center justify-center shrink-0 hover:opacity-80 transition-opacity"
          style={{ ...iconTileStyle, touchAction: 'none' }}
          aria-label="פרטי הרגל"
          {...dragListeners}
        >
          <HabitIcon name={habit.icon} size={24} strokeWidth={1.8} />
          {/* Difficulty is intentionally NOT shown on the row icon — the
              colored dot lives only in the detail sheet now. */}
        </button>

        {/* Name + stats — tappable for detail, no drag */}
        <button
          type="button"
          onClick={onShowDetail}
          className="flex-1 min-w-0 text-right hover:opacity-80 transition-opacity"
          aria-label="פרטי הרגל"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-sm font-medium text-ink-100 truncate min-w-0">
              {habit.name}
            </span>
            {/* Type pill — matches the week view */}
            <span
              className={`shrink-0 text-[10px] px-2 py-0.5 rounded-full border ${
                habit.type === 'positive'
                  ? 'border-forest-500/60 text-forest-700'
                  : 'border-red-500/60 text-red-400'
              }`}
            >
              {habit.type === 'positive' ? 'הרגל' : 'התמכרות'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[10px] text-ink-100 mt-0.5">
            <span>{monthCompletions}/{days.length} ימים</span>
            {/* Current streak — only when ≥ 3 (1-2 days is not a streak) */}
            {currentStreak >= 3 && (
              <span className="text-amber-400 inline-flex items-center gap-0.5">
                · <Emoji emoji="🔥" size={11} /> {currentStreak}
              </span>
            )}
          </div>
        </button>
      </div>

      {/* Heatmap strip: small solid dots that span the full row width, RTL.
          No weekday alignment, no date labels — just color intensity, like
          HabitKit. 11 columns fit a full month in ≤3 rows. */}
      <div className="mt-1 grid grid-cols-11 gap-1" dir="rtl">
        {days.map((d, i) => {
          const future = isFuture(d, today);
          const isToday = isSameDay(d, today);
          const dateStr = toDateString(d);
          const sFromStats = habitStats?.effectiveByDate.get(dateStr);
          const mark: LogStatus | undefined =
            sFromStats && sFromStats !== 'blank' ? sFromStats : undefined;
          const amount = habitStats?.amountByDate.get(dateStr) ?? null;
          return (
            <MonthCell
              key={i}
              habit={habit}
              date={d}
              mark={mark}
              amount={amount}
              isToday={isToday}
              future={future}
              onClick={() =>
                !future && onMarkCell(habit, dateStr, mark, amount)
              }
            />
          );
        })}
      </div>
    </div>
  );
}

// ============================================================================
// DataView — dashboard of the user's habit metrics across a time range.
// ============================================================================
function DataView({
  slots,
  stats,
  combined,
  range,
  today,
  onShowDetail,
}: {
  slots: SlotView[];
  stats: UserStats | null;
  combined: CombinedStats | null;
  range: DataRange;
  today: Date;
  onShowDetail: (habit: Habit) => void;
}) {
  // Read trees_planted from the shared profile (Supabase-backed).
  const { profile } = useCurrentProfile();
  const treesPlanted = profile?.trees_planted ?? 0;
  const {
    habits,
    orderedHabits,
    activeStats,
    rangeDays,
    cumulativePoints,
    chartBaseOffset,
    trueTotal,
    weekdayVCount,
    perfectDays,
    daysSinceStart,
    bestStreak,
    vCountInRangeByHabit,
    startDateByHabit,
  } = computeDataMetrics({
    slots,
    stats,
    combined,
    range,
    today,
    scoreAdjustment: profile?.score_adjustment ?? 0,
  });

  if (habits.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-surface-border bg-surface-card/40 px-4 py-10 text-center text-ink-300 text-sm">
        עוד אין הרגלים. לחץ על "+ הרגל" למעלה כדי להתחיל.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* KPI row — four cards. RTL: first DOM child is rightmost. Order:
          1) במסע כבר      (rightmost) — uses the app's compass logo
          2) ימים מושלמים            — ✨ emoji
          3) הרצף הכי ארוך           — 🔥 emoji
          4) עצים שנשתלו  (leftmost) — mature-tree illustration */}
      <div className="grid grid-cols-4 gap-2">
        <KpiCard
          icon={
            <img
              src="/logo.png?v=5"
              alt=""
              className="w-7 h-7 object-contain"
            />
          }
          label="במסע כבר"
          value={daysSinceStart}
          suffix={daysSinceStart === 1 ? 'יום' : 'ימים'}
        />
        <KpiCard
          icon={<Emoji emoji="✨" size={28} />}
          label="ימים מושלמים"
          value={perfectDays}
        />
        <KpiCard
          icon={<Emoji emoji="🔥" size={28} />}
          label="הרצף הכי ארוך"
          value={bestStreak}
          suffix={bestStreak === 1 ? 'יום' : 'ימים'}
        />
        <KpiCard
          icon={
            <span className="w-8 h-8 block">
              <YoungTree />
            </span>
          }
          label="עצים שנשתלו"
          value={treesPlanted}
        />
      </div>

      {/* Cumulative score over the range. baseOffset reconciles whatever
          drift exists between the sum-of-daily-deltas and the true score
          (score_adjustment, pre-range history, archived-habit points),
          so the chart's ending number matches the tree card exactly. */}
      <CumulativeScoreChart
        points={cumulativePoints}
        baseOffset={chartBaseOffset}
      />

      {/* Day-of-week pattern */}
      <WeekdayBars counts={weekdayVCount} />

      {/* Per-habit grid — 3 columns, each card with key habit metrics.
          A small reconciliation line under the grid closes any gap between
          Σ(visible habit cards) and the chart total. The gap comes from
          two sources that don't map to a habit card: score_adjustment
          (admin bump / penalty) and points from habits the user later
          archived / removed from a slot. We show one combined delta so the
          arithmetic reads clean without the user having to know why. */}
      <div>
        <h3 className="text-[11px] uppercase tracking-wider text-ink-100 mb-2 px-1">
          לפי הרגל
        </h3>
        <div className="grid grid-cols-3 gap-2">
          {orderedHabits.map((habit) => (
            <HabitDataCard
              key={habit.id}
              habit={habit}
              totalPoints={combined?.flooredPointsByHabit.get(habit.id) ?? 0}
              vCountInRange={vCountInRangeByHabit.get(habit.id) ?? 0}
              startDate={startDateByHabit.get(habit.id) ?? null}
              today={today}
              rangeDays={rangeDays}
              onClick={() => onShowDetail(habit)}
            />
          ))}
        </div>
        {(() => {
          const habitCardsSum = orderedHabits.reduce(
            (s, h) => s + Math.round(combined?.flooredPointsByHabit.get(h.id) ?? 0),
            0,
          );
          const chartTotal = Math.round(trueTotal);
          const gap = chartTotal - habitCardsSum;
          if (gap === 0) return null;
          const sign = gap > 0 ? '+' : '';
          return (
            <p className="mt-2 text-[10px] text-ink-300 text-center leading-snug">
              + התאמת אדמין / הרגלים ישנים:{' '}
              <span
                className={`tabular-nums font-medium ${
                  gap > 0 ? 'text-forest-500' : 'text-red-400'
                }`}
              >
                {sign}
                {gap}
              </span>{' '}
              נק׳ = <span className="text-ink-100 tabular-nums">{chartTotal}</span>{' '}
              (הניקוד הכולל בגרף)
            </p>
          );
        })()}
      </div>

      {/* Yearly heatmap — last 365 days regardless of selected range */}
      <YearlyHeatmap activeStats={activeStats} today={today} habitCount={habits.length} />
    </div>
  );
}


