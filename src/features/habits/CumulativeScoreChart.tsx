// ---------------------------------------------------------------------------
// CumulativeScoreChart — SVG line of a running point total over the visible
// range. Shared by the Habits data view (own data) and the UserDetail screen
// (another user's data fetched via get_user_dashboard). The caller pre-builds
// the cumulative {date, value} series; this component draws it as is — the
// line rises on good days and falls on drops (the owner wants the drops shown
// ALWAYS, so there is no "ups only" mode).
//
// `headerExtra` is an optional control (e.g. a range toggle) rendered under
// the title row — the Habits view omits it, UserDetail passes a range
// selector.
// ---------------------------------------------------------------------------
import { useMemo, type ReactNode } from 'react';

type PointSeries = { date: Date; value: number }[];

export function CumulativeScoreChart({
  points,
  headerExtra,
  baseOffset = 0,
  fill = false,
}: {
  points: PointSeries;
  headerExtra?: ReactNode;
  /**
   * Constant to add to every point's y-value before rendering. Used to
   * fold profiles.score_adjustment into the trend so the chart's last
   * number matches the score number shown everywhere else in the app.
   * Defaults to 0 — callers that don't have an adjustment can ignore it.
   */
  baseOffset?: number;
  /** Desktop: the card fills its parent's height and the line stretches to
   *  use it (instead of the fixed phone height). */
  fill?: boolean;
}) {
  // baseOffset shifts every point uniformly; the line shape stays intact.
  const displayed = useMemo(
    () =>
      baseOffset === 0
        ? points
        : points.map((p) => ({ date: p.date, value: p.value + baseOffset })),
    [points, baseOffset],
  );

  if (displayed.length === 0) return null;

  // Y-axis auto-zoom. Fitting the raw data range (instead of clamping min to
  // 0) is what makes small drops actually visible — otherwise a −20 dip
  // against a +2900 total collapses into a sub-pixel wiggle. We keep 0 in
  // the range only when the series legitimately crosses zero (goes negative
  // or starts there), so the line's polarity still reads at a glance.
  const values = displayed.map((p) => p.value);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const min = rawMin < 0 ? Math.min(0, rawMin) : rawMin;
  const max = rawMax > 0 ? Math.max(0, rawMax) : rawMax;
  const W = 320;
  const H = 80;
  const padX = 4;
  const padY = 8;
  const xStep = (W - padX * 2) / Math.max(1, displayed.length - 1);
  const yScale = (v: number) => {
    if (max === min) return H / 2;
    return padY + (1 - (v - min) / (max - min)) * (H - padY * 2);
  };

  const path = displayed
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${padX + i * xStep} ${yScale(p.value)}`)
    .join(' ');
  const areaPath =
    `M ${padX} ${H - padY} ` +
    displayed
      .map((p, i) => `L ${padX + i * xStep} ${yScale(p.value)}`)
      .join(' ') +
    ` L ${padX + (displayed.length - 1) * xStep} ${H - padY} Z`;

  // Header total = the true cumulative value today (offset applied).
  const last = Math.round(points[points.length - 1].value + baseOffset);
  return (
    <div
      className={`rounded-2xl border border-surface-border bg-surface-card p-3 ${
        fill ? 'flex-1 min-h-0 flex flex-col' : ''
      }`}
    >
      {/* Header row: title on the visual right (RTL: first child), the
          running total on the visual left. */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="text-[11px] uppercase tracking-wider text-ink-100 shrink-0">
          נקודות מצטברות
        </h3>
        <div className="text-sm font-bold text-ink-100 tabular-nums shrink-0">
          {last > 0 ? `+${last}` : last}
        </div>
      </div>

      {headerExtra && <div className="mt-2">{headerExtra}</div>}

      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className={fill ? 'w-full flex-1 min-h-[44px] mt-2' : 'w-full h-20 mt-2'}
      >
        <defs>
          <linearGradient id="scoreFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-forest-500)" stopOpacity="0.35" />
            <stop offset="100%" stopColor="var(--color-forest-500)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill="url(#scoreFill)" />
        <path
          d={path}
          fill="none"
          stroke="var(--color-forest-500)"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          // A stretched (fill) chart scales unevenly — keep the line crisp.
          vectorEffect={fill ? 'non-scaling-stroke' : undefined}
        />
      </svg>
    </div>
  );
}

