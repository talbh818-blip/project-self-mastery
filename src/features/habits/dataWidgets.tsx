// ============================================================================
// dataWidgets — the habits data dashboard: the metric calculation shared by
// the phone "נתונים" view and the desktop data column, plus the small chart
// widgets (weekday bars, per-habit card, yearly heatmap, KPI card).
// ============================================================================
import { Check } from 'lucide-react';
import type { Habit, SlotView } from './types';
import { HabitIcon } from './HabitIcon';
import { hexWithAlpha } from './habitGridParts';
import type { HabitScoreResult, UserStats } from './scoring';
import { isV2Date, type CombinedStats } from './scoring2';
import { toDateString } from './week';

// Data dashboard time range. Drives every KPI / chart in the data view.
export type DataRange = '7d' | '30d' | '365d';

export const DATA_RANGE_DAYS: Record<DataRange, number> = {
  '7d': 7,
  '30d': 30,
  '365d': 365,
};
export const DATA_RANGE_LABEL: Record<DataRange, string> = {
  '7d': 'השבוע',
  '30d': 'החודש',
  '365d': 'השנה',
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function dateFromStr(s: string): Date {
  // Parse YYYY-MM-DD as local midnight (avoids TZ drift).
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function daysBetweenDateStr(a: string, b: string): number {
  const da = dateFromStr(a).getTime();
  const db = dateFromStr(b).getTime();
  return Math.round((db - da) / (1000 * 60 * 60 * 24));
}

export function formatStartDate(dateStr: string): string {
  const d = dateFromStr(dateStr);
  return `${d.getDate()}.${d.getMonth() + 1}.${String(d.getFullYear()).slice(-2)}`;
}

// ---------------------------------------------------------------------------
// computeDataMetrics — every number the data dashboard shows, for one range.
// Pure: the phone "נתונים" view and the desktop data column both call it, so
// the two layouts can never disagree.
// ---------------------------------------------------------------------------
export type DataMetrics = {
  /** The user's current habits (unsorted) and sorted by sort_order. */
  habits: Habit[];
  orderedHabits: Habit[];
  /** Scoring results of the current habits only. */
  activeStats: HabitScoreResult[];
  rangeDays: number;
  /** One point per day in the range — the running total for the line chart. */
  cumulativePoints: { date: Date; value: number }[];
  /** Shift that lands the chart's last value on the true (floored) score. */
  chartBaseOffset: number;
  /** The score shown everywhere (floored at 0, admin adjustment included). */
  trueTotal: number;
  /** V count per day of week (Sun..Sat) inside the range. */
  weekdayVCount: number[];
  perfectDays: number;
  daysSinceStart: number;
  bestStreak: number;
  vCountInRangeByHabit: Map<string, number>;
  startDateByHabit: Map<string, string>;
};

export function computeDataMetrics({
  slots,
  stats,
  combined,
  range,
  today,
  scoreAdjustment,
}: {
  slots: SlotView[];
  stats: UserStats | null;
  combined: CombinedStats | null;
  range: DataRange;
  today: Date;
  scoreAdjustment: number;
}): DataMetrics {
  const rangeDays = DATA_RANGE_DAYS[range];
  const rangeStart = new Date(today);
  rangeStart.setDate(rangeStart.getDate() - rangeDays + 1);
  const rangeStartStr = toDateString(rangeStart);
  const todayStr = toDateString(today);

  const habits = slots.map((s) => s.habit).filter((h): h is Habit => !!h);
  const orderedHabits = [...habits].sort(
    (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0),
  );
  const activeIds = new Set(habits.map((h) => h.id));
  const activeStats = Array.from(stats?.byHabit.values() ?? []).filter((h) =>
    activeIds.has(h.habitId),
  );

  // ---- Range-filtered metrics ----------------------------------------------
  // For every metric we ignore dates outside [rangeStart, today].
  const dailyDelta = new Map<string, number>(); // date → score change today
  const dailyVCount = new Map<string, number>(); // date → # of V across habits
  const weekdayVCount = new Array<number>(7).fill(0); // Sun..Sat
  const startDateByHabit = new Map<string, string>(); // earliest active date per habit
  const vCountInRangeByHabit = new Map<string, number>();

  for (const h of activeStats) {
    let firstDate: string | null = null;
    for (const [dateStr, status] of h.effectiveByDate) {
      if (firstDate === null || dateStr < firstDate) firstDate = dateStr;
      if (dateStr < rangeStartStr || dateStr > todayStr) continue;
      // Base points for the day. Pre-epoch days use the old (+5/−3 + bonus)
      // rules; v2-era days get their earnings from the tap-time snapshots,
      // added once after this loop.
      let pts = 0;
      if (!isV2Date(dateStr)) {
        if (status === 'V') pts = 5;
        else if (status === 'X' || status === 'auto_x') pts = -3;
        // Bonuses earned on this date
        const bonus = h.bonusesEarned.find((b) => b.earnedOn === dateStr);
        if (bonus) pts += bonus.threshold.bonus;
      }
      dailyDelta.set(dateStr, (dailyDelta.get(dateStr) ?? 0) + pts);
      if (status === 'V') {
        dailyVCount.set(dateStr, (dailyVCount.get(dateStr) ?? 0) + 1);
        const d = dateFromStr(dateStr);
        weekdayVCount[d.getDay()] += 1;
        vCountInRangeByHabit.set(
          h.habitId,
          (vCountInRangeByHabit.get(h.habitId) ?? 0) + 1,
        );
      }
    }
    if (firstDate) startDateByHabit.set(h.habitId, firstDate);
  }

  // V2-era earnings come from the tap-time snapshots (per marked date).
  if (combined) {
    for (const [dateStr, earned] of combined.v2EarnedByDate) {
      if (dateStr < rangeStartStr || dateStr > todayStr) continue;
      dailyDelta.set(dateStr, (dailyDelta.get(dateStr) ?? 0) + earned);
    }
    // V2 period-close settlements (penalties + streak bonuses) attributed to
    // their exact lock day. Without this the chart never shows the drops
    // from missed periods — the total wouldn't converge to the true score.
    for (const [dateStr, delta] of combined.v2SettlementsByDate) {
      if (dateStr < rangeStartStr || dateStr > todayStr) continue;
      dailyDelta.set(dateStr, (dailyDelta.get(dateStr) ?? 0) + delta);
    }
  }

  // Cumulative score series for the line chart — one point per day in range.
  let runningTotal = 0;
  const cumulativePoints: { date: Date; value: number }[] = [];
  for (let i = 0; i < rangeDays; i++) {
    const d = new Date(rangeStart);
    d.setDate(d.getDate() + i);
    runningTotal += dailyDelta.get(toDateString(d)) ?? 0;
    cumulativePoints.push({ date: d, value: runningTotal });
  }

  // Offset shifting every plotted value so the chart's last number lands
  // exactly on the true score shown in the tree card. This absorbs every
  // source of drift automatically — score_adjustment, pre-range V1
  // history, points from archived habits that dropped out of activeStats
  // — instead of trying to enumerate them one at a time.
  // Floored total (never negative) so the chart's ending number matches the
  // score shown everywhere; the offset also lifts the whole line, keeping a
  // declining score's curve from crossing below zero.
  const trueTotal = Math.max(
    0,
    (combined?.flooredTotalScore ?? 0) + scoreAdjustment,
  );
  const chartBaseOffset = trueTotal - runningTotal;

  // Perfect days — every active habit got a V (only counted if user has >0).
  let perfectDays = 0;
  if (habits.length > 0) {
    for (const count of dailyVCount.values()) {
      if (count >= habits.length) perfectDays += 1;
    }
  }

  // Days since the user first marked anything.
  const earliestStart = Array.from(startDateByHabit.values()).sort()[0];
  const daysSinceStart = earliestStart
    ? Math.max(1, daysBetweenDateStr(earliestStart, todayStr) + 1)
    : 0;

  const bestStreak = activeStats.reduce(
    (m, h) => Math.max(m, h.longestStreak),
    0,
  );

  return {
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
  };
}

/** Success rate (%) of one habit inside the range, capped by the days the
 *  habit has actually existed. Shared by the phone card and desktop row. */
export function habitSuccessRate(
  vCountInRange: number,
  startDate: string | null,
  today: Date,
  rangeDays: number,
): number {
  const todayStr = toDateString(today);
  const daysSinceHabitStart = startDate
    ? Math.max(1, daysBetweenDateStr(startDate, todayStr) + 1)
    : rangeDays;
  const effectiveDays = Math.min(rangeDays, daysSinceHabitStart);
  return effectiveDays > 0 ? Math.round((vCountInRange / effectiveDays) * 100) : 0;
}

// ---------------------------------------------------------------------------
// WeekdayBars — 7 bars showing V count per day-of-week within the range.
// `fill` (desktop): the card stretches to its parent's height and the bars
// take whatever room is left, instead of the fixed phone height.
// ---------------------------------------------------------------------------
export function WeekdayBars({
  counts,
  fill = false,
}: {
  counts: number[];
  /** Desktop: the card takes its parent's height and the bars use it. */
  fill?: boolean;
}) {
  const max = Math.max(1, ...counts);
  const labels = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
  // RTL: render Sun → Sat in the natural order, but the container uses
  // dir="rtl" so they flow right-to-left visually.
  return (
    <div
      className={`rounded-2xl border border-surface-border bg-surface-card p-3 ${
        fill ? 'h-full min-h-0 flex flex-col' : ''
      }`}
    >
      <h3 className="text-[11px] uppercase tracking-wider text-ink-100 mb-2">
        {fill ? 'לפי יום בשבוע' : 'ימים מוצלחים לפי יום בשבוע'}
      </h3>
      <div
        className={`grid grid-cols-7 gap-1.5 items-end ${fill ? 'flex-1 min-h-0' : 'h-24'}`}
        dir="rtl"
      >
        {counts.map((c, i) => {
          const h = Math.round((c / max) * 100);
          return (
            <div key={i} className="flex flex-col items-center gap-1 h-full">
              <div className="text-[10px] text-ink-300 tabular-nums leading-none">
                {c}
              </div>
              <div className="flex-1 w-full flex items-end">
                <div
                  className="w-full bg-forest-500/70 rounded-md"
                  style={{ height: `${h}%`, minHeight: c > 0 ? 6 : 2 }}
                />
              </div>
              <div className="text-[10px] text-ink-500 leading-none">
                {labels[i]}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// HabitDataCard — one habit's mini dashboard card (3 per row).
// ---------------------------------------------------------------------------
export function HabitDataCard({
  habit,
  totalPoints,
  vCountInRange,
  startDate,
  today,
  rangeDays,
  onClick,
}: {
  habit: Habit;
  /**
   * Combined V1 + V2 total for this habit, sourced from
   * combined.pointsByHabit so the "נק'" line matches the cumulative-points
   * chart total. Passed in explicitly so the card doesn't have to know
   * which scoring engine is in play.
   */
  totalPoints: number;
  vCountInRange: number;
  startDate: string | null;
  today: Date;
  rangeDays: number;
  onClick: () => void;
}) {
  const iconTileStyle: React.CSSProperties = {
    backgroundColor: hexWithAlpha(habit.color, 0.18),
    color: habit.color,
  };
  // Effective denominator: habit can't have a higher rate than days it was
  // actually being tracked. Cap by both the range length and days-since-start.
  const successRate = habitSuccessRate(vCountInRange, startDate, today, rangeDays);
  // Round for display: V2 earnings + settlements carry decimals.
  const displayTotalPoints = Math.round(totalPoints);

  // Ultra-compact frequency badge ("2/שבוע"), shown only when it differs from
  // the default once-per-day. Sits inline on the habit-name row.
  const freqText = (() => {
    const { frequency_period: p, frequency_target: t } = habit;
    if (p === 'daily' && t === 1) return null;
    const per = p === 'daily' ? 'יום' : p === 'weekly' ? 'שבוע' : 'חודש';
    return `${t}/${per}`;
  })();

  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-2xl border border-surface-border bg-surface-card p-2.5 flex flex-col items-center text-center gap-1.5 hover:bg-surface-raised transition-colors min-w-0"
    >
      <span
        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
        style={iconTileStyle}
      >
        <HabitIcon name={habit.icon} size={20} strokeWidth={1.8} />
      </span>
      <div className="flex items-center justify-center gap-1 w-full min-w-0">
        <span className="text-[11px] font-medium text-ink-100 truncate min-w-0 leading-tight">
          {habit.name}
        </span>
        {freqText && (
          <span className="shrink-0 text-[9px] text-ink-500 tabular-nums">
            {freqText}
          </span>
        )}
      </div>
      {/* How many times the habit was marked done in the selected range —
          with a check icon (right side in RTL), above the success %. */}
      <div className="inline-flex items-center gap-1 text-[10px] text-ink-300 leading-none">
        <Check size={12} strokeWidth={2.5} className="text-forest-700 shrink-0" />
        סומן {vCountInRange} {vCountInRange === 1 ? 'פעם' : 'פעמים'}
      </div>
      <div className="text-base font-bold leading-none text-ink-100">
        <span className="tabular-nums">{successRate}%</span>
        <span className="text-[10px] font-normal text-ink-300 mr-1">הצלחה</span>
      </div>
      {/* Points · start date on a single line. */}
      <div className="flex items-center gap-1.5 text-[10px] leading-none">
        <span
          className={`font-medium tabular-nums ${
            displayTotalPoints > 0
              ? 'text-forest-500'
              : displayTotalPoints < 0
              ? 'text-red-400'
              : 'text-ink-300'
          }`}
        >
          {displayTotalPoints > 0 ? `+${displayTotalPoints}` : displayTotalPoints} נק׳
        </span>
        {startDate && (
          <>
            <span className="text-ink-500">·</span>
            <span className="text-ink-300">מ-{formatStartDate(startDate)}</span>
          </>
        )}
      </div>
    </button>
  );
}

// ---------------------------------------------------------------------------
// YearlyHeatmap — last 365 days, 7 rows (days of week) × ~53 columns (weeks).
// Color intensity by total V count across all active habits on that date.
// ---------------------------------------------------------------------------
export function YearlyHeatmap({
  activeStats,
  today,
  habitCount,
}: {
  activeStats: HabitScoreResult[];
  today: Date;
  habitCount: number;
}) {
  // Build V counts per date from all habits.
  const vByDate = new Map<string, number>();
  for (const h of activeStats) {
    for (const [date, status] of h.effectiveByDate) {
      if (status === 'V') vByDate.set(date, (vByDate.get(date) ?? 0) + 1);
    }
  }

  // 365 days back from today (today included → 365 cells total). We start
  // from the Sunday at or before (today - 364) so weeks are aligned columns.
  const start = new Date(today);
  start.setDate(start.getDate() - 364);
  start.setDate(start.getDate() - start.getDay()); // back to Sunday

  const totalDays = Math.ceil(
    (today.getTime() - start.getTime()) / (1000 * 60 * 60 * 24),
  ) + 1;
  const totalWeeks = Math.ceil(totalDays / 7);

  // Color intensity buckets: 0, 1, 2-3, 4+ habits done that day.
  const colorFor = (count: number): string => {
    if (count <= 0) return 'rgba(122,160,134,0.08)';
    const max = Math.max(1, habitCount);
    const ratio = Math.min(1, count / max);
    return `rgba(85,181,112,${0.25 + ratio * 0.6})`;
  };

  const cells: { date: Date; weekIdx: number; dow: number; count: number }[] = [];
  const d = new Date(start);
  for (let i = 0; i < totalWeeks * 7; i++) {
    if (d > today) break;
    cells.push({
      date: new Date(d),
      weekIdx: Math.floor(i / 7),
      dow: d.getDay(),
      count: vByDate.get(toDateString(d)) ?? 0,
    });
    d.setDate(d.getDate() + 1);
  }

  return (
    <div className="rounded-2xl border border-surface-border bg-surface-card p-3">
      <h3 className="text-[11px] uppercase tracking-wider text-ink-100 mb-2">
        365 ימים אחרונים
      </h3>
      <div
        className="overflow-x-auto themed-scroll"
        style={{ direction: 'ltr' }}
      >
        <div
          className="grid gap-[2px]"
          style={{
            gridTemplateColumns: `repeat(${totalWeeks}, minmax(0, 1fr))`,
            gridAutoFlow: 'column',
            gridTemplateRows: 'repeat(7, 1fr)',
            minWidth: totalWeeks * 6,
          }}
        >
          {cells.map((c, i) => (
            <div
              key={i}
              className="aspect-square rounded-[2px]"
              style={{
                backgroundColor: colorFor(c.count),
                gridColumnStart: c.weekIdx + 1,
                gridRowStart: c.dow + 1,
              }}
              title={`${toDateString(c.date)} · ${c.count} הרגלים`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function KpiCard({
  icon,
  label,
  value,
  suffix,
  compact = false,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  suffix?: string;
  /** Desktop: a low card — icon beside the number — so the data column
   *  fits one screen. */
  compact?: boolean;
}) {
  if (compact) {
    return (
      <div className="min-w-0 rounded-2xl border border-surface-border bg-surface-card px-2.5 py-2">
        <div className="flex items-center gap-1.5">
          <span className="w-6 h-6 shrink-0 flex items-center justify-center" aria-hidden="true">
            {icon}
          </span>
          <span className="text-base font-bold text-ink-100 leading-none whitespace-nowrap">
            <span className="tabular-nums">{value}</span>
            {suffix && (
              <span className="text-[10px] font-normal text-ink-300 mr-1">{suffix}</span>
            )}
          </span>
        </div>
        <div className="text-[10.5px] text-ink-300 leading-tight mt-1 whitespace-nowrap">{label}</div>
      </div>
    );
  }
  // Fixed-height rows force every card's label and value to land on the
  // same vertical baseline regardless of which glyph the icon happens to
  // be (an emoji 🔥/✨ rendered at text-2xl can be a few px taller than
  // an <img> at h-7, which used to push the label down on some cards).
  return (
    <div className="rounded-2xl border border-surface-border bg-surface-card px-3 py-3">
      <div className="flex flex-col items-center text-center gap-1.5">
        <span
          className="h-9 flex items-center justify-center text-ink-100 leading-none"
          aria-hidden="true"
        >
          {icon}
        </span>
        <div className="text-[10px] tracking-wide text-ink-300 leading-tight min-h-[1em] whitespace-nowrap">
          {label}
        </div>
        <div className="text-lg font-bold text-ink-100 leading-none">
          <span className="tabular-nums">{value}</span>
          {suffix && (
            <span className="text-[10px] font-normal text-ink-300 mr-1">
              {suffix}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
