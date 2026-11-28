// ============================================================================
// JournalScrubber — Google-Photos-style fast scroller for the "יומן" timeline.
// ----------------------------------------------------------------------------
// A rail that drives the PAGE scroll, sitting RIGHT NEXT TO the journal column
// (not on the window edge):
//   • Always visible while there's real distance to cover: a thin track, the
//     YEARS written along it, a small tick per MONTH (month names appear when
//     you hover the rail on desktop), and a clear green grab-handle.
//   • Drag the handle (or press anywhere on the track): the page follows 1:1
//     and a bubble names the month you're passing ("מרץ 2025").
//   • Click a year → jump to it.
//   • Narrow screens (no room beside the column): the rail overlays the right
//     edge instead, same look, labels to its left.
//
// Section positions are read from the DOM (`[data-journal-month]` elements
// carrying `data-label` + `data-year` + `data-month`), so the scrubber knows
// nothing about the data model.
// ============================================================================
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ChevronsUpDown } from 'lucide-react';
import { onPageScroll, pageScroller } from './pageScroll';

type Mark = { top: number; label: string; year: number; month: number };

const THUMB_H = 40;
const RAIL_W = 76;
const GAP = 10;
const BUBBLE_MS = 1100;
const MONTH_SHORT = ['ינו׳', 'פבר׳', 'מרץ', 'אפר׳', 'מאי', 'יוני', 'יולי', 'אוג׳', 'ספט׳', 'אוק׳', 'נוב׳', 'דצמ׳'];

export function JournalScrubber({
  anchorRef,
  topOffset,
  bottomOffset,
  revision,
}: {
  /** The journal column — the rail hugs its right edge. */
  anchorRef: RefObject<HTMLElement | null>;
  /** px from the viewport top where the rail starts (below the sticky bar). */
  topOffset: number;
  /** px from the viewport bottom where the rail ends (above the nav). */
  bottomOffset: number;
  /** Bump when the content changes so marks are re-measured. */
  revision: unknown;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const [frac, setFrac] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [bubble, setBubble] = useState(false);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [scrollable, setScrollable] = useState(false);
  const [railH, setRailH] = useState(0);
  // null → overlay the window's right edge (no room beside the column).
  const [left, setLeft] = useState<number | null>(null);
  const bubbleTimer = useRef<number | null>(null);
  const draggingRef = useRef(false);

  const maxScroll = () => {
    const el = pageScroller();
    return Math.max(1, el.scrollHeight - el.clientHeight);
  };

  const place = useCallback(() => {
    const a = anchorRef.current;
    if (!a) return;
    const r = a.getBoundingClientRect();
    const room = window.innerWidth - r.right;
    setLeft(room >= RAIL_W + GAP ? r.right + GAP : null);
  }, [anchorRef]);

  // Measure every month section's document offset → a fraction of the scroll.
  const measure = useCallback(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>('[data-journal-month]'));
    const max = maxScroll();
    const sc = pageScroller();
    const scrollTop = sc.scrollTop;
    const scTop = sc === document.body ? sc.getBoundingClientRect().top : 0;
    setMarks(
      els.map((el) => ({
        top: Math.min(
          1,
          Math.max(0, (el.getBoundingClientRect().top - scTop + scrollTop - topOffset) / max),
        ),
        label: el.dataset.label ?? '',
        year: Number(el.dataset.year),
        month: Number(el.dataset.month),
      })),
    );
    // Only worth a scrubber when there's real distance to cover.
    setScrollable(sc.scrollHeight > sc.clientHeight * 1.8);
    setRailH(railRef.current?.clientHeight ?? 0);
    place();
  }, [topOffset, place]);

  useLayoutEffect(() => {
    measure();
  }, [measure, revision]);

  useEffect(() => {
    const ro = new ResizeObserver(() => measure());
    // <body> is height-locked (it's the scroller), so watch the content.
    ro.observe(document.querySelector('main') ?? document.body);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  const flashBubble = useCallback(() => {
    setBubble(true);
    if (bubbleTimer.current !== null) window.clearTimeout(bubbleTimer.current);
    bubbleTimer.current = window.setTimeout(() => {
      if (!draggingRef.current) setBubble(false);
    }, BUBBLE_MS);
  }, []);

  useEffect(() => {
    let first = true;
    const onScroll = () => {
      setFrac(Math.min(1, Math.max(0, pageScroller().scrollTop / maxScroll())));
      if (!first) flashBubble();
      first = false;
    };
    onScroll();
    return onPageScroll(onScroll);
  }, [flashBubble]);

  useEffect(
    () => () => {
      if (bubbleTimer.current !== null) window.clearTimeout(bubbleTimer.current);
    },
    [],
  );

  const scrollToClientY = (clientY: number) => {
    const rail = railRef.current;
    if (!rail) return;
    const r = rail.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientY - r.top - THUMB_H / 2) / (r.height - THUMB_H)));
    pageScroller().scrollTo({ top: f * maxScroll(), behavior: 'auto' });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    draggingRef.current = true;
    setDragging(true);
    measure();
    scrollToClientY(e.clientY);
    flashBubble();
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    scrollToClientY(e.clientY);
  };
  const endDrag = () => {
    draggingRef.current = false;
    setDragging(false);
    flashBubble();
  };

  const jumpTo = (f: number) => {
    pageScroller().scrollTo({ top: f * maxScroll(), behavior: 'smooth' });
  };

  if (!scrollable) return null;

  const usable = Math.max(0, railH - THUMB_H);
  const thumbTop = frac * usable;
  const y = (f: number) => f * usable + THUMB_H / 2;

  // The month the viewport is in = the last mark at or above the scroll frac.
  let current: Mark | null = null;
  for (const m of marks) {
    if (m.top <= frac + 0.0005) current = m;
    else break;
  }
  current ??= marks[0] ?? null;

  // One label per year (its first = most recent month, since newest is on top),
  // thinned so labels never collide on a crowded rail.
  const yearMarks: { y: number; top: number; f: number }[] = [];
  for (const m of marks) {
    if (yearMarks.some((x) => x.y === m.year)) continue;
    const top = y(m.top);
    const last = yearMarks[yearMarks.length - 1];
    if (last && top - last.top < 20) continue;
    yearMarks.push({ y: m.year, top, f: m.top });
  }
  // Month names only where they fit (≥ 15px apart, not on a year label).
  const monthLabels: { key: string; top: number; text: string; f: number }[] = [];
  for (const m of marks) {
    const top = y(m.top);
    const prev = monthLabels[monthLabels.length - 1];
    if (prev && top - prev.top < 15) continue;
    if (yearMarks.some((ym) => Math.abs(ym.top - top) < 13)) continue;
    monthLabels.push({ key: `${m.year}-${m.month}`, top, text: MONTH_SHORT[m.month] ?? '', f: m.top });
  }

  const beside = left !== null;
  // Beside the column: track on the column side (left), labels outward (right).
  // Overlay: track on the window edge (right), labels inward (left).
  // Centre line shared by the track, the month ticks and the handle.
  const center = beside ? 'left-[14px] -translate-x-1/2' : 'right-[18px] translate-x-1/2';
  const labelSide = beside ? 'left-[30px]' : 'right-[34px]';

  // On a phone the rail sits over the cards: show the track / ticks / years
  // only while it's in use, so it never covers the text at rest.
  const overlayFade = beside
    ? ''
    : `transition-opacity duration-200 ${dragging || bubble ? 'opacity-100' : 'opacity-0 pointer-events-none'}`;

  return (
    <div
      ref={railRef}
      className={`group/rail fixed z-30 select-none ${beside ? '' : 'right-0 pointer-events-none'}`}
      style={{
        top: topOffset,
        bottom: bottomOffset,
        width: beside ? RAIL_W : 52,
        left: beside ? left : undefined,
      }}
      aria-hidden
    >
      <div className={`absolute inset-0 ${overlayFade}`}>
      {/* Track */}
      <div
        className={`pointer-events-none absolute ${center} w-[3px] rounded-full bg-surface-border/80`}
        style={{ top: THUMB_H / 2, bottom: THUMB_H / 2 }}
      />
      {/* Hit area for "press anywhere on the track" — only beside the column
          (over the content on a phone it would swallow taps on the cards). */}
      {beside && (
        <div
          className="absolute top-0 bottom-0 left-0 w-7 cursor-pointer touch-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        />
      )}

      {/* Month ticks + (on hover / drag) their names */}
      {marks.map((m) => (
        <span
          key={`t-${m.year}-${m.month}-${m.top}`}
          className={`pointer-events-none absolute ${center} w-[7px] h-[7px] -translate-y-1/2 rounded-full ${
            current && current.year === m.year && current.month === m.month ? 'bg-forest-500' : 'bg-ink-500/70'
          }`}
          style={{ top: y(m.top) }}
        />
      ))}
      {monthLabels.map((m) => (
        <button
          key={`m-${m.key}`}
          type="button"
          tabIndex={-1}
          onClick={() => jumpTo(m.f)}
          className={`absolute ${labelSide} -translate-y-1/2 text-[11.5px] leading-none text-ink-300 whitespace-nowrap transition-opacity ${
            dragging ? 'opacity-100' : 'opacity-0 group-hover/rail:opacity-100'
          }`}
          style={{ top: m.top }}
        >
          {m.text}
        </button>
      ))}

      {/* Years — always visible */}
      {yearMarks.map((m) => (
        <button
          key={`y-${m.y}`}
          type="button"
          tabIndex={-1}
          onClick={() => jumpTo(m.f)}
          className={`absolute ${labelSide} -translate-y-1/2 rounded-full px-1.5 py-0.5 text-[12.5px] font-bold tabular-nums leading-none transition-colors ${
            current?.year === m.y
              ? 'bg-forest-700 text-on-accent'
              : 'bg-surface-base/85 text-ink-100 hover:text-forest-500'
          }`}
          style={{ top: m.top }}
        >
          {m.y}
        </button>
      ))}
      </div>

      {/* Handle + month bubble */}
      <div
        className={`absolute ${center} touch-none transition-opacity duration-300 ${
          beside || dragging || bubble ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        style={{ top: thumbTop, height: THUMB_H }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {current && (
          <span
            className={`pointer-events-none absolute right-[calc(100%+10px)] top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-forest-700 px-3.5 py-1.5 text-[14px] font-semibold text-on-accent shadow-lg transition-opacity duration-200 ${
              dragging || bubble ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {current.label}
          </span>
        )}
        <span
          className={`flex h-full w-[26px] items-center justify-center rounded-full bg-forest-700 text-on-accent shadow-lg shadow-black/30 ring-2 ring-surface-base cursor-grab active:cursor-grabbing transition-transform ${
            dragging ? 'scale-110' : 'hover:scale-105'
          }`}
        >
          <ChevronsUpDown size={15} strokeWidth={2.4} />
        </span>
      </div>
    </div>
  );
}
