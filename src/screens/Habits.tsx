import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import { useVisionLayoutPref } from '../features/vision/useVisionLayoutPref';
import { TreeCard, YoungTree } from '../features/tree/TreeCard';
import { Emoji } from '../components/Emoji';
import { CompassLoader } from '../components/CompassLoader';
import { useCurrentProfile } from '../features/admin/ProfileContext';

// 'year' exists only on the desktop (the period toggle there); 'data' only on
// the phone (the desktop always shows the data column).
type ViewMode = 'week' | 'month' | 'year' | 'data';

export function Habits() {
  const { user } = useAuth();
  const { profile, loading: profileLoading } = useCurrentProfile();
  // Wide screens in "מחשב" mode get the one-screen desktop dashboard
  // (the phone pieces arranged in two columns); phones and "נייד" mode keep
  // the stacked phone layout.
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

  // ── Pieces of the screen. The phone stacks them; the desktop places the
  //    very same pieces in side-by-side columns, so both look alike. ───────
  const treeProps = {
    totalScore,
    v1Total: data.combined?.v1Total ?? 0,
    v2Total: data.combined?.v2.totalV2 ?? 0,
    userId: user?.id ?? '',
    scoreAnim,
    ready: treeReady,
  };

  // Desktop: ONE period toggle (שבועי / חודשי / שנתי) drives both the habits
  // and the data column, so there is no separate "data" view; the phone has
  // no year view. A leftover choice from the other layout falls back to week.
  const habitsView: ViewMode = isDesktop
    ? viewMode === 'data' ? 'week' : viewMode
    : viewMode === 'year' ? 'week' : viewMode;
  const desktopRange: DataRange =
    habitsView === 'month' ? '30d' : habitsView === 'year' ? '365d' : '7d';

  // Desktop: the habit list's free height (below the trees + toolbar). The
  // list sizes its square cells from it so every habit fits on screen.
  const habitsScrollRef = useRef<HTMLDivElement>(null);
  const habitsAreaH = useElementHeight(habitsScrollRef, isDesktop);

  // Data range nav — same NavBar shape (chevrons + centered label). Right
  // arrow widens the range, left arrow narrows it; disabled at the endpoints.
  const dataOrder: DataRange[] = ['7d', '30d', '365d'];
  const dataIdx = dataOrder.indexOf(dataRange);
  const canWiden = dataIdx < dataOrder.length - 1;
  const canNarrow = dataIdx > 0;
  const dataNav = (
    <NavBar
      onPrev={() => canWiden && setDataRange(dataOrder[dataIdx + 1])}
      onNext={() => canNarrow && setDataRange(dataOrder[dataIdx - 1])}
      canPrev={canWiden}
      canNext={canNarrow}
      mainLabel={DATA_RANGE_LABEL[dataRange]}
      subLabel={`${DATA_RANGE_DAYS[dataRange]} ימים`}
      prevAriaLabel="טווח רחב יותר"
      nextAriaLabel="טווח צר יותר"
    />
  );

  /* Action row: + הרגל | view toggle | period nav.
     In RTL the DOM order maps right→left, so the + button is rightmost
     and the nav box flexes to fill the leftmost space.

     Fixed height + items-center: button sizes stay identical across
     week / month / data views regardless of how long the NavBar's
     inner label happens to be. Without this, a longer subLabel can
     push NavBar to wrap and items-stretch then resizes every sibling. */
  const viewBtn = (mode: ViewMode, label: string, title: string, icon: React.ReactNode) => (
    <button
      type="button"
      onClick={() => setViewMode(mode)}
      className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center transition-colors ${
        habitsView === mode
          ? 'bg-forest-700 text-on-accent'
          : 'text-ink-300 hover:text-ink-100'
      }`}
      aria-label={label}
      title={title}
    >
      {icon}
    </button>
  );
  const toolbar = (
    <div className={`${isDesktop ? 'mb-2.5' : 'mb-4'} flex items-center gap-1.5 sm:gap-2 h-12 shrink-0`}>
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

      {isDesktop ? (
        // Desktop: the one period toggle — it switches the habits view AND
        // the data column's range together.
        <div
          role="radiogroup"
          aria-label="תקופה"
          className="shrink-0 h-full flex items-center gap-0.5 bg-surface-card border border-surface-border rounded-2xl p-0.5"
        >
          {(['week', 'month', 'year'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={habitsView === m}
              onClick={() => setViewMode(m)}
              className={`h-full px-3.5 rounded-xl text-[13px] font-medium transition-colors ${
                habitsView === m
                  ? 'bg-forest-700 text-on-accent'
                  : 'text-ink-300 hover:text-ink-100'
              }`}
            >
              {m === 'week' ? 'שבועי' : m === 'month' ? 'חודשי' : 'שנתי'}
            </button>
          ))}
        </div>
      ) : (
        /* View toggle (icons evoke the layout: rows for week, grid for month) */
        <div className="shrink-0 h-full flex items-center bg-surface-card border border-surface-border rounded-2xl p-0.5">
          {viewBtn('week', 'תצוגה שבועית', 'שבועי', <Rows3 size={18} strokeWidth={1.9} />)}
          {viewBtn('month', 'תצוגה חודשית', 'חודשי', <LayoutGrid size={18} strokeWidth={1.9} />)}
          {viewBtn('data', 'תצוגת נתונים', 'נתונים', <BarChart3 size={18} strokeWidth={1.9} />)}
        </div>
      )}

      {habitsView === 'week' && (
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
      {habitsView === 'month' && (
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
      {habitsView === 'year' && (
        <div className="flex-1 min-w-0 h-full rounded-2xl border border-surface-border bg-surface-card flex flex-col items-center justify-center leading-tight">
          <div className="text-sm font-semibold">השנה</div>
          <div className="text-[10px] text-ink-300 mt-0.5">12 חודשים אחרונים</div>
        </div>
      )}
      {habitsView === 'data' && dataNav}
    </div>
  );

  const statusBlock = (
    <>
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
    </>
  );

  const habitsBody =
    data.status !== 'ready' ? null : habitsView === 'week' ? (
      <HabitsList
        slots={weekSlots}
        days={weekRange.days}
        today={today}
        stats={data.stats}
        pointsByHabit={data.combined?.flooredPointsByHabit ?? null}
        availH={isDesktop ? habitsAreaH : undefined}
        onShowDetail={setDetailHabit}
        onMarkCell={handleCellClick}
        onReorder={data.reorderHabits}
        onOpenArchive={() => setArchiveOpen(true)}
        onArchiveHabit={data.archiveHabit}
        getNote={cellNotes.getNote}
        onLongPressCell={(habit, date) => setNoteTarget({ habit, date })}
      />
    ) : habitsView === 'month' ? (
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
        availH={isDesktop ? habitsAreaH : undefined}
      />
    ) : habitsView === 'year' ? (
      <YearHabitsList
        slots={todaySlots}
        today={today}
        stats={data.stats}
        availH={habitsAreaH}
        onShowDetail={setDetailHabit}
        onReorder={data.reorderHabits}
        onOpenMonth={(month) => {
          setMonthAnchor(month);
          setViewMode('month');
        }}
      />
    ) : null;

  const dataBody =
    data.status === 'ready' ? (
      <DataView
        slots={todaySlots}
        stats={data.stats}
        combined={data.combined}
        range={isDesktop ? desktopRange : dataRange}
        today={today}
        onShowDetail={setDetailHabit}
        desktop={isDesktop}
      />
    ) : null;

  const errorNote = mutationError && (
    <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 text-red-400 light:text-red-700 text-sm px-4 py-2">
      {mutationError}
    </div>
  );

  return (
    <section className="text-ink-100">
      {isDesktop ? (
        // ── Desktop: two columns, one screen, no page scroll (Layout gives
        //    this route pt-4 + pb-[76px]). Right: the trees (open plot + the
        //    growing tree) above the habits. Left: the data, sized to fit.
        <div
          className="mx-auto grid gap-6 justify-center"
          style={{
            // Narrow on purpose — the habit cards and data cards keep a
            // calm, compact width instead of stretching across the screen.
            gridTemplateColumns: 'minmax(500px, 560px) minmax(360px, 420px)',
            height: 'calc(100dvh - 92px)',
            minHeight: 480,
          }}
        >
          <div data-col="habits" className="min-h-0 flex flex-col gap-2.5">
            <TreeCard inline {...treeProps} />
            <div className="flex-1 min-h-0 flex flex-col">
              {toolbar}
              <ScrollY scrollRef={habitsScrollRef} className="flex-1 min-h-0">
                {statusBlock}
                {habitsBody}
                {errorNote}
              </ScrollY>
            </div>
          </div>
          <div data-col="data" className="min-h-0 flex flex-col">
            {/* The range follows the period toggle above the habits. */}
            <div className="mb-2 flex items-baseline justify-between px-1 shrink-0">
              <h2 className="text-sm font-semibold text-ink-100">נתונים</h2>
              <span className="text-[11px] text-ink-300">
                {DATA_RANGE_DAYS[desktopRange]} ימים אחרונים
              </span>
            </div>
            <ScrollY className="flex-1 min-h-0" innerClassName="h-full">
              {dataBody}
            </ScrollY>
          </div>
        </div>
      ) : (
        <>
          {/* Digital tree — score drives growth; watered on every V */}
          <TreeCard {...treeProps} />
          {toolbar}
          {statusBlock}
          {habitsView === 'data' ? dataBody : habitsBody}
          {errorNote}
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
// ── Desktop sizing ──────────────────────────────────────────────────────────
// On the computer each habit card is one line with SQUARE cells (like the
// phone's squares). The cell size is picked from the free height so the
// whole week fits the screen without scrolling.
const DESKTOP_CELL_GAP = 5;
const DESKTOP_LIST_GAP = 10; // space-y-2.5 between the cards
const DESKTOP_ROW_CHROME = 10; // card py-1 ×2 + 1px border ×2
const DESKTOP_HEADER_H = 40; // day-labels row + its mb-2.5

function desktopCellSize(availH: number, n: number): number {
  if (availH <= 0 || n <= 0) return 40;
  // −14: the rows wrapper's trailing 10px margin (space-y + dnd-kit's hidden
  // live region after it) plus a small rounding margin — so no scrollbar.
  const per = (availH - 14 - DESKTOP_HEADER_H + DESKTOP_LIST_GAP) / n - DESKTOP_LIST_GAP;
  return Math.floor(Math.max(22, Math.min(40, per - DESKTOP_ROW_CHROME)));
}
function desktopTileSize(cell: number): number {
  return Math.max(22, Math.min(40, cell));
}

function HabitsList({
  slots,
  days,
  today,
  stats,
  pointsByHabit,
  availH,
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
  /** Desktop: the list's free height in px → one-line cards, cells sized
   *  to fit. Omitted on the phone. */
  availH?: number;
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

  const cell = availH !== undefined ? desktopCellSize(availH, sortedSlots.length) : undefined;

  return (
    <div className="space-y-2.5">
      <SortableHabitList
        slots={sortedSlots}
        onReorder={onReorder}
        onArchive={onArchiveHabit}
        archiveZone={
          cell !== undefined ? (
            // Desktop header: same columns as the one-line cards below
            // (11px = the card's px-2.5 + its 1px border).
            <div
              className="grid items-end gap-x-2.5 mb-2.5"
              style={{
                gridTemplateColumns: `${desktopTileSize(cell)}px minmax(0, 1fr) ${
                  7 * cell + 6 * DESKTOP_CELL_GAP
                }px 16px`,
                paddingInline: 11,
              }}
            >
              <div className="flex justify-center">
                <ArchiveDropZone onClick={onOpenArchive} />
              </div>
              <span />
              <div
                className="grid"
                style={{ gridTemplateColumns: `repeat(7, ${cell}px)`, gap: DESKTOP_CELL_GAP }}
              >
                {days.map((d, i) => (
                  <DayHeader key={i} day={d} isToday={isSameDay(d, today)} />
                ))}
              </div>
              <span />
            </div>
          ) : (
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
          )
        }
        renderRow={(slot, dragHandleRef, dragListeners) => (
          <HabitRow
            slot={slot}
            days={days}
            today={today}
            cell={cell}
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
  cell,
}: {
  slot: SlotView;
  days: Date[];
  today: Date;
  /** Desktop: square cell size in px — switches to the one-line layout. */
  cell?: number;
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

  // Desktop (`cell` given): the same card laid out on ONE line — icon · name
  // + target · 7 square cells of `cell` px · drawer chevron. The phone keeps
  // the cells row with the name line under it.
  const inline = cell !== undefined;
  const tile = inline ? desktopTileSize(cell) : 0;

  // Icon tile — DRAG HANDLE. A quick tap opens the detail sheet; a
  // long-press (250ms) starts a drag. `touchAction:'none'` is what lets
  // dnd-kit's TouchSensor intercept the long-press here, while the rest of
  // the row keeps `touchAction:'auto'` so the page is still freely
  // scrollable on mobile. Difficulty is intentionally NOT shown on the row
  // icon — the colored dot lives only in the detail sheet now.
  const iconButton = (
    <button
      ref={dragHandleRef}
      type="button"
      onClick={onShowDetail}
      className={`relative ${inline ? '' : 'w-10 h-10 sm:w-12 sm:h-12 '}rounded-xl flex items-center justify-center shrink-0 hover:opacity-80 transition-opacity`}
      style={{
        ...iconTileStyle,
        touchAction: 'none',
        ...(inline ? { width: tile, height: tile } : {}),
      }}
      aria-label="פרטי הרגל"
      {...dragListeners}
    >
      <HabitIcon name={habit.icon} size={inline ? Math.round(tile * 0.62) : 26} strokeWidth={1.8} />
    </button>
  );

  const cellsGrid = (
    <div
      className={inline ? 'grid' : 'grid gap-1 sm:gap-2'}
      style={
        inline
          ? { gridTemplateColumns: `repeat(7, ${cell}px)`, gap: DESKTOP_CELL_GAP }
          : { gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }
      }
    >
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
  );

  // Habit name + weekly progress on a single line. The metadata (type /
  // difficulty / points / streak) lives inside the drawer.
  // Desktop: the target sits on its own small line UNDER the name (17px +
  // 12px = 29px, about one square tall), so the name gets the whole width.
  const stackName = cell !== undefined;
  const nameButton = stackName ? (
    // Desktop: name on top (full width), the target small underneath.
    <button
      type="button"
      onClick={onShowDetail}
      className="min-w-0 flex flex-col items-start text-right hover:opacity-80 transition-opacity"
      aria-label="פרטי הרגל"
    >
      <span className="max-w-full text-sm leading-[17px] font-medium text-ink-100 truncate">
        {habit.name}
      </span>
      {periodLabel && (
        <span className="text-[10.5px] leading-[12px] text-ink-300">
          {periodLabel}: {periodDone}/{habit.frequency_target}
        </span>
      )}
    </button>
  ) : (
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
  );

  // Drawer toggle — always available; the drawer holds the habit's metadata
  // line and, when set, its description.
  const chevronButton = (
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
  );

  return (
    <div
      className={`relative rounded-2xl border border-surface-border bg-surface-card ${
        inline ? 'px-2.5 py-1' : 'px-2 sm:px-3 py-2.5'
      }`}
    >
      {inline ? (
        <div
          className="grid items-center gap-x-2.5"
          style={{ gridTemplateColumns: `${tile}px minmax(0, 1fr) auto auto` }}
        >
          {iconButton}
          {nameButton}
          {cellsGrid}
          {chevronButton}
        </div>
      ) : (
        <>
          {/* Top row: icon tile (its own block) + cells grid (separate
              block). CSS Grid (not flex) so the icon column + 7-day grid stay
              locked to the same column geometry as the day-headers row. */}
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
            {iconButton}
            {cellsGrid}
          </div>
          {/* Bottom: name + progress, chevron at the far end (left in RTL). */}
          <div className="mt-2 flex items-center gap-1.5">
            {nameButton}
            {chevronButton}
          </div>
        </>
      )}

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
  availH,
}: {
  slots: SlotView[];
  days: Date[];
  today: Date;
  stats: UserStats | null;
  /** Desktop: the list's free height in px → one-line rows sized to fit. */
  availH?: number;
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

  // Desktop: two lines of month squares per row, sized so every habit fits.
  let cell: number | undefined;
  if (availH !== undefined) {
    const n = sortedSlots.length;
    // −14: trailing margin of the rows wrapper + rounding (see desktopCellSize).
    const per = availH > 0 ? (availH - 14 + DESKTOP_LIST_GAP) / n - DESKTOP_LIST_GAP : 60;
    cell = Math.floor(Math.max(12, Math.min(22, (per - DESKTOP_ROW_CHROME - 3) / 2)));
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
          cell={cell}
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
  cell,
}: {
  slot: SlotView;
  days: Date[];
  today: Date;
  habitStats: HabitScoreResult | null;
  /** Desktop: month-square size in px — switches to the one-line layout. */
  cell?: number;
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

  // The month's day cells — shared by the phone card and the desktop row.
  const monthCells = days.map((d, i) => {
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
  });

  // Desktop (`cell` given): one line — icon · name + days done · the month
  // as two lines of 16 small squares.
  if (cell !== undefined) {
    const tile = desktopTileSize(cell * 2 + 3);
    return (
      <div className="rounded-2xl border border-surface-border bg-surface-card px-2.5 py-1">
        <div
          className="grid items-center gap-x-2.5"
          style={{ gridTemplateColumns: `${tile}px minmax(0, 1fr) auto` }}
        >
          <button
            ref={dragHandleRef}
            type="button"
            onClick={onShowDetail}
            className="relative rounded-xl flex items-center justify-center shrink-0 hover:opacity-80 transition-opacity"
            style={{ ...iconTileStyle, width: tile, height: tile, touchAction: 'none' }}
            aria-label="פרטי הרגל"
            {...dragListeners}
          >
            <HabitIcon name={habit.icon} size={Math.round(tile * 0.62)} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            onClick={onShowDetail}
            className="min-w-0 flex flex-col items-start text-right hover:opacity-80 transition-opacity"
            aria-label="פרטי הרגל"
          >
            {/* Name on top (full width), the month's count small underneath. */}
            <span className="max-w-full text-sm leading-[17px] font-medium text-ink-100 truncate">
              {habit.name}
            </span>
            <span className="text-[10.5px] leading-[12px] text-ink-300 inline-flex items-center gap-1">
              {monthCompletions}/{days.length} ימים
              {currentStreak >= 3 && (
                <span className="text-amber-400 inline-flex items-center gap-0.5">
                  · <Emoji emoji="🔥" size={10} /> {currentStreak}
                </span>
              )}
            </span>
          </button>
          <div
            className="grid"
            dir="rtl"
            style={{ gridTemplateColumns: `repeat(16, ${cell}px)`, gap: 3 }}
          >
            {monthCells}
          </div>
        </div>
      </div>
    );
  }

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
        {monthCells}
      </div>
    </div>
  );
}


// ----------------------------------------------------------------------------
// YearHabitsList — desktop "שנתי" view: each habit on one line with 12 squares,
// one per month of the last 12 (newest on the left, as RTL time flows). A
// square's shade = how much of that month's goal was done. Clicking a month
// opens it in the monthly view.
// ----------------------------------------------------------------------------
const HEB_MONTH_SHORT = [
  'ינו׳', 'פבר׳', 'מרץ', 'אפר׳', 'מאי', 'יוני',
  'יולי', 'אוג׳', 'ספט׳', 'אוק׳', 'נוב׳', 'דצמ׳',
] as const;
const HEB_MONTH_LONG = [
  'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
  'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר',
] as const;
const YEAR_CELL_GAP = 4;
// Width the year squares can use: the column minus the card chrome, the icon
// tile, a minimum name area and the gaps between them.
const YEAR_NAME_MIN = 150;

function YearHabitsList({
  slots,
  today,
  stats,
  availH,
  onShowDetail,
  onReorder,
  onOpenMonth,
}: {
  slots: SlotView[];
  today: Date;
  stats: UserStats | null;
  availH: number;
  onShowDetail: (habit: Habit) => void;
  onReorder: (orderedHabitIds: string[]) => Promise<void>;
  onOpenMonth: (month: Date) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [listW, setListW] = useState(0);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const update = () => setListW(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const sortedSlots = SLOT_INDEXES.map((i) => slots.find((s) => s.slot_index === i))
    .filter((s): s is SlotView => !!s?.habit)
    .sort((a, b) => (a.habit!.sort_order ?? 0) - (b.habit!.sort_order ?? 0));

  if (sortedSlots.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-surface-border bg-surface-card/40 px-4 py-10 text-center text-ink-300 text-sm">
        עוד אין הרגלים. לחץ על "+ הרגל" למעלה כדי להתחיל.
      </div>
    );
  }

  // The last 12 months, oldest first (RTL renders the first on the right).
  const months = Array.from(
    { length: 12 },
    (_, k) => new Date(today.getFullYear(), today.getMonth() - 11 + k, 1),
  );

  // Square size: fits both the free height (every habit visible) and the
  // width (12 squares beside the name).
  const n = sortedSlots.length;
  const per = availH > 0 ? (availH - 14 - DESKTOP_HEADER_H + DESKTOP_LIST_GAP) / n - DESKTOP_LIST_GAP : 60;
  const byHeight = per - DESKTOP_ROW_CHROME;
  const tile = desktopTileSize(Math.max(22, Math.min(40, byHeight)));
  const byWidth =
    listW > 0
      ? (listW - 22 - tile - YEAR_NAME_MIN - 2 * 10 - 11 * YEAR_CELL_GAP) / 12
      : 26;
  const cell = Math.floor(Math.max(16, Math.min(40, byHeight, byWidth)));
  const cols = `${tile}px minmax(0, 1fr) ${12 * cell + 11 * YEAR_CELL_GAP}px`;

  return (
    <div ref={listRef} className="space-y-2.5">
      <SortableHabitList
        slots={sortedSlots}
        onReorder={onReorder}
        archiveZone={
          <div
            className="grid items-end gap-x-2.5 mb-2.5"
            style={{ gridTemplateColumns: cols, paddingInline: 11, height: DESKTOP_HEADER_H - 10 }}
          >
            <span />
            <span />
            <div
              className="grid"
              style={{ gridTemplateColumns: `repeat(12, ${cell}px)`, gap: YEAR_CELL_GAP }}
            >
              {months.map((m, i) => {
                const isNow = i === 11;
                return (
                  <span
                    key={i}
                    className={`text-center text-[10px] leading-none pb-1 ${
                      isNow ? 'text-ink-100 font-bold' : 'text-ink-300'
                    }`}
                  >
                    {HEB_MONTH_SHORT[m.getMonth()]}
                  </span>
                );
              })}
            </div>
          </div>
        }
        renderRow={(slot, dragHandleRef, dragListeners) => (
          <YearHabitRow
            slot={slot}
            months={months}
            today={today}
            hs={stats?.byHabit.get(slot.habit!.id) ?? null}
            cols={cols}
            tile={tile}
            cell={cell}
            onShowDetail={() => onShowDetail(slot.habit!)}
            onOpenMonth={onOpenMonth}
            dragHandleRef={dragHandleRef}
            dragListeners={dragListeners}
          />
        )}
      />
    </div>
  );
}

function YearHabitRow({
  slot,
  months,
  today,
  hs,
  cols,
  tile,
  cell,
  onShowDetail,
  onOpenMonth,
  dragHandleRef,
  dragListeners,
}: {
  slot: SlotView;
  months: Date[];
  today: Date;
  hs: HabitScoreResult | null;
  cols: string;
  tile: number;
  cell: number;
  onShowDetail: () => void;
  onOpenMonth: (month: Date) => void;
  dragHandleRef?: DragHandleRef;
  dragListeners?: DragHandleListeners;
}) {
  const habit = slot.habit!;
  const todayStr = toDateString(today);
  const startStr = slot.habitStartDate;

  // Per month: how many V's, and the share of that month's goal that was met.
  let yearDone = 0;
  const cells = months.map((m) => {
    const y = m.getFullYear();
    const mo = m.getMonth();
    const daysInMonth = new Date(y, mo + 1, 0).getDate();
    let active = 0;
    let done = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = toDateString(new Date(y, mo, d));
      if (ds > todayStr) break;
      if (startStr && ds < startStr) continue;
      active++;
      if (hs?.effectiveByDate.get(ds) === 'V') done++;
    }
    yearDone += done;
    if (active === 0) return { m, done, ratio: null as number | null };
    const expected =
      habit.frequency_period === 'daily'
        ? active
        : habit.frequency_period === 'weekly'
          ? (active / 7) * habit.frequency_target
          : (active / daysInMonth) * habit.frequency_target;
    return { m, done, ratio: Math.min(1, done / Math.max(1, expected)) };
  });

  return (
    <div className="rounded-2xl border border-surface-border bg-surface-card px-2.5 py-1">
      <div className="grid items-center gap-x-2.5" style={{ gridTemplateColumns: cols }}>
        <button
          ref={dragHandleRef}
          type="button"
          onClick={onShowDetail}
          className="relative rounded-xl flex items-center justify-center shrink-0 hover:opacity-80 transition-opacity"
          style={{
            backgroundColor: hexWithAlpha(habit.color, 0.12),
            color: habit.color,
            width: tile,
            height: tile,
            touchAction: 'none',
          }}
          aria-label="פרטי הרגל"
          {...dragListeners}
        >
          <HabitIcon name={habit.icon} size={Math.round(tile * 0.62)} strokeWidth={1.8} />
        </button>
        <button
          type="button"
          onClick={onShowDetail}
          className="min-w-0 flex items-center gap-1.5 text-right hover:opacity-80 transition-opacity"
          aria-label="פרטי הרגל"
        >
          <span className="text-sm font-medium text-ink-100 truncate min-w-0" title={`${yearDone} פעמים ב-12 החודשים האחרונים`}>
            {habit.name}
          </span>
        </button>
        <div
          className="grid"
          style={{ gridTemplateColumns: `repeat(12, ${cell}px)`, gap: YEAR_CELL_GAP }}
        >
          {cells.map(({ m, done, ratio }, i) => {
            const pct = ratio === null ? null : Math.round(ratio * 100);
            const bg =
              ratio === null
                ? 'transparent'
                : ratio >= 0.95
                  ? habit.color
                  : hexWithAlpha(habit.color, 0.12 + ratio * 0.78);
            return (
              <button
                key={i}
                type="button"
                onClick={() => onOpenMonth(m)}
                className="aspect-square rounded-md hover:brightness-110 transition"
                style={{
                  backgroundColor: bg,
                  border: ratio === null ? '1px dashed var(--color-surface-border)' : undefined,
                }}
                title={
                  pct === null
                    ? `${HEB_MONTH_LONG[m.getMonth()]} — עוד לא היה`
                    : `${HEB_MONTH_LONG[m.getMonth()]}: ${done} פעמים · ${pct}% מהיעד`
                }
                aria-label={`${HEB_MONTH_LONG[m.getMonth()]}`}
              />
            );
          })}
        </div>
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
  desktop = false,
}: {
  slots: SlotView[];
  stats: UserStats | null;
  combined: CombinedStats | null;
  range: DataRange;
  today: Date;
  onShowDetail: (habit: Habit) => void;
  /** Desktop column: the per-habit cards sit in ONE sideways-scrolling row
   *  (instead of the phone's 3-column grid), the weekday bars are shorter and
   *  the chart stretches/shrinks to fill the column — so it all fits one
   *  screen. */
  desktop?: boolean;
}) {
  // Sideways strip: a plain mouse wheel scrolls it sideways (no shift key
  // needed), until it reaches either end — then the page/column scrolls on.
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = stripRef.current;
    if (!desktop || !el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return;
      // RTL: scrollLeft runs from 0 (right edge) down to −max (left edge).
      const next = Math.max(-max, Math.min(0, el.scrollLeft - e.deltaY));
      if (next === el.scrollLeft) return; // at an end — let it pass through
      e.preventDefault();
      el.scrollLeft = next;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // `slots`: the strip only mounts once there are habits to show.
  }, [desktop, slots]);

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

  // Σ(habit cards) vs the chart total — the gap is the admin adjustment plus
  // points from archived habits (shown as one small reconciliation note).
  const reconcileGap = (() => {
    const habitCardsSum = orderedHabits.reduce(
      (s, h) => s + Math.round(combined?.flooredPointsByHabit.get(h.id) ?? 0),
      0,
    );
    return Math.round(trueTotal) - habitCardsSum;
  })();

  const kpiIcon = desktop ? 20 : 28;

  return (
    <div
      className={desktop ? 'h-full grid grid-cols-1 content-start gap-2.5' : 'space-y-3'}
      // Desktop: only the chart row (score chart + weekday bars) can shrink —
      // down to 64px on a short screen — and it never grows past 150px, so
      // the charts stay low and calm on tall screens (any extra height is
      // left below the column instead).
      style={desktop ? { gridTemplateRows: 'auto minmax(64px, 150px) auto auto' } : undefined}
    >
      {/* KPI row — four cards. RTL: first DOM child is rightmost. Order:
          1) במסע כבר      (rightmost) — uses the app's compass logo
          2) ימים מושלמים            — ✨ emoji
          3) הרצף הכי ארוך           — 🔥 emoji
          4) עצים שנשתלו  (leftmost) — mature-tree illustration */}
      <div className="grid grid-cols-4 gap-2">
        <KpiCard
          compact={desktop}
          icon={
            <img
              src="/logo.png?v=5"
              alt=""
              className={desktop ? 'w-5 h-5 object-contain' : 'w-7 h-7 object-contain'}
            />
          }
          label="במסע כבר"
          value={daysSinceStart}
          suffix={daysSinceStart === 1 ? 'יום' : 'ימים'}
        />
        <KpiCard
          compact={desktop}
          icon={<Emoji emoji="✨" size={kpiIcon} />}
          label="ימים מושלמים"
          value={perfectDays}
        />
        <KpiCard
          compact={desktop}
          icon={<Emoji emoji="🔥" size={kpiIcon} />}
          label="הרצף הכי ארוך"
          value={bestStreak}
          suffix={bestStreak === 1 ? 'יום' : 'ימים'}
        />
        <KpiCard
          compact={desktop}
          icon={
            <span className={desktop ? 'w-6 h-6 block' : 'w-8 h-8 block'}>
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
          so the chart's ending number matches the tree card exactly.
          Desktop: the chart and the weekday bars share one row. */}
      {desktop ? (
        <div className="min-h-0 grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-2.5">
          <div className="min-h-0 flex flex-col">
            <CumulativeScoreChart fill points={cumulativePoints} baseOffset={chartBaseOffset} />
          </div>
          <WeekdayBars fill counts={weekdayVCount} />
        </div>
      ) : (
        <>
          <CumulativeScoreChart
            points={cumulativePoints}
            baseOffset={chartBaseOffset}
          />
          {/* Day-of-week pattern */}
          <WeekdayBars counts={weekdayVCount} />
        </>
      )}

      {/* Per-habit cards — the phone shows a 3-column grid, the desktop one
          sideways-scrolling row. A small reconciliation note closes any gap
          between Σ(habit cards) and the chart total. The gap comes from two
          sources that don't map to a habit card: score_adjustment (admin
          bump / penalty) and points from habits the user later archived /
          removed from a slot. We show one combined delta so the arithmetic
          reads clean without the user having to know why. */}
      <div>
        <div className="flex items-baseline justify-between gap-2 mb-2 px-1">
          <h3 className="text-[11px] uppercase tracking-wider text-ink-100">
            לפי הרגל
          </h3>
          {desktop && reconcileGap !== 0 && (
            <span className="text-[10px] text-ink-300 truncate">
              + התאמת אדמין / הרגלים ישנים:{' '}
              <span
                className={`tabular-nums font-medium ${
                  reconcileGap > 0 ? 'text-forest-500' : 'text-red-400'
                }`}
              >
                {reconcileGap > 0 ? '+' : ''}
                {reconcileGap}
              </span>{' '}
              נק׳
            </span>
          )}
        </div>
        <div
          ref={stripRef}
          className={desktop ? 'habit-strip-scroll flex gap-2 pb-1.5' : 'grid grid-cols-3 gap-2'}
        >
          {orderedHabits.map((habit) => {
            const card = (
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
            );
            // Strip: fixed-width cards (≈ the phone's 3-across size).
            return desktop ? (
              <div key={habit.id} className="grid w-[132px] shrink-0">
                {card}
              </div>
            ) : (
              card
            );
          })}
        </div>
        {!desktop && reconcileGap !== 0 && (
          <p className="mt-2 text-[10px] text-ink-300 text-center leading-snug">
            + התאמת אדמין / הרגלים ישנים:{' '}
            <span
              className={`tabular-nums font-medium ${
                reconcileGap > 0 ? 'text-forest-500' : 'text-red-400'
              }`}
            >
              {reconcileGap > 0 ? '+' : ''}
              {reconcileGap}
            </span>{' '}
            נק׳ = <span className="text-ink-100 tabular-nums">{Math.round(trueTotal)}</span>{' '}
            (הניקוד הכולל בגרף)
          </p>
        )}
      </div>

      {/* Yearly heatmap — last 365 days regardless of selected range */}
      <YearlyHeatmap activeStats={activeStats} today={today} habitCount={habits.length} />
    </div>
  );
}



// ----------------------------------------------------------------------------
// Desktop helpers
// ----------------------------------------------------------------------------
/** Live height (px) of an element, while `active`. */
function useElementHeight(
  ref: React.RefObject<HTMLElement | null>,
  active: boolean,
): number {
  const [h, setH] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    const update = () => setH(el.clientHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, active]);
  return h;
}

/** A desktop column's scroll area (used only if a short screen can't fit
 *  it). The slim green scrollbar sits in the gap to the RIGHT of the column
 *  (outer dir=ltr + negative margin), the content stays RTL and aligned. */
function ScrollY({
  children,
  className = '',
  innerClassName = '',
  scrollRef,
}: {
  children: React.ReactNode;
  className?: string;
  innerClassName?: string;
  scrollRef?: React.Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={scrollRef}
      dir="ltr"
      className={`overflow-y-auto overflow-x-hidden vision-feed-scroll -mr-3 ${className}`}
    >
      <div dir="rtl" className={`pr-3 ${innerClassName}`}>
        {children}
      </div>
    </div>
  );
}
