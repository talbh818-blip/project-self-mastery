// ============================================================================
// JournalScrubber — Google-Photos-style fast scroller for the "יומן" timeline.
// ----------------------------------------------------------------------------
// A slim rail on the right edge (RTL → the scrollbar side, per the app's
// scrollbar rule) that drives the PAGE scroll:
//   • While scrolling, a grab-handle thumb fades in at the matching position.
//   • Grab the thumb and drag: the page follows
//     your finger 1:1, the year marks appear along the rail, and a bubble next
//     to the thumb shows the month you're passing ("מרץ 2025") — so years of
//     writing are one flick away.
//   • Idle for a moment → it fades back out of the way.
//
// Section positions are read from the DOM (`[data-journal-month]` elements
// carrying `data-label` + `data-year`), so the scrubber knows nothing about
// the data model.
// ============================================================================
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronsUpDown } from 'lucide-react';
import { onPageScroll, pageScroller } from './pageScroll';

type Mark = { top: number; label: string; year: number };

const THUMB_H = 44;
const IDLE_HIDE_MS = 1400;

export function JournalScrubber({
  topOffset,
  bottomOffset,
  revision,
}: {
  /** px from the viewport top where the rail starts (below the sticky bar). */
  topOffset: number;
  /** px from the viewport bottom where the rail ends (above the nav). */
  bottomOffset: number;
  /** Bump when the content changes so marks are re-measured. */
  revision: unknown;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const [frac, setFrac] = useState(0);
  const [active, setActive] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [scrollable, setScrollable] = useState(false);
  const [railH, setRailH] = useState(0);
  const hideTimer = useRef<number | null>(null);
  const draggingRef = useRef(false);

  const maxScroll = () => {
    const el = pageScroller();
    return Math.max(1, el.scrollHeight - el.clientHeight);
  };

  // Measure every month section's document offset → a fraction of the scroll.
  const measure = useCallback(() => {
    const els = Array.from(
      document.querySelectorAll<HTMLElement>('[data-journal-month]'),
    );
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
      })),
    );
    // Only worth a scrubber when there's real distance to cover.
    setScrollable(sc.scrollHeight > sc.clientHeight * 2.2);
    setRailH(railRef.current?.clientHeight ?? 0);
  }, [topOffset]);

  useEffect(() => {
    measure();
    const ro = new ResizeObserver(() => measure());
    // <body> is height-locked (it's the scroller), so watch the content.
    ro.observe(document.querySelector('main') ?? document.body);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure, revision]);

  const poke = useCallback(() => {
    setActive(true);
    if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!draggingRef.current) setActive(false);
    }, IDLE_HIDE_MS);
  }, []);

  useEffect(() => {
    const onScroll = () => {
      setFrac(Math.min(1, Math.max(0, pageScroller().scrollTop / maxScroll())));
      poke();
    };
    onScroll();
    setActive(false);
    return onPageScroll(onScroll);
  }, [poke]);

  useEffect(
    () => () => {
      if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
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
    poke();
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    scrollToClientY(e.clientY);
  };
  const endDrag = () => {
    draggingRef.current = false;
    setDragging(false);
    poke();
  };

  if (!scrollable) return null;

  const usable = Math.max(0, railH - THUMB_H);
  const thumbTop = frac * usable;

  // The month the viewport is in = the last mark at or above the scroll frac.
  let current: Mark | null = null;
  for (const m of marks) {
    if (m.top <= frac + 0.0005) current = m;
    else break;
  }
  current ??= marks[0] ?? null;

  // One label per year (its first = most recent month, since newest is on top),
  // thinned so labels never collide on a crowded rail.
  const yearMarks: { y: number; top: number }[] = [];
  for (const m of marks) {
    if (yearMarks.some((x) => x.y === m.year)) continue;
    const top = m.top * usable + THUMB_H / 2;
    const last = yearMarks[yearMarks.length - 1];
    if (last && top - last.top < 22) continue;
    yearMarks.push({ y: m.year, top });
  }

  const visible = active || dragging;

  return (
    <div
      ref={railRef}
      className="fixed right-0 z-30 w-11 select-none pointer-events-none"
      style={{ top: topOffset, bottom: bottomOffset }}
      aria-hidden
    >
      {/* Year marks — only while dragging, like Photos. */}
      <div
        className={`absolute inset-0 transition-opacity duration-200 ${
          dragging ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {yearMarks.map((m) => (
          <span
            key={m.y}
            className="absolute right-11 -translate-y-1/2 rounded-full bg-surface-raised/95 px-2 py-0.5 text-[10.5px] font-semibold text-ink-300 tabular-nums shadow"
            style={{ top: m.top }}
          >
            {m.y}
          </span>
        ))}
      </div>

      {/* Thumb + date bubble */}
      <div
        className={`absolute right-1.5 touch-none transition-opacity duration-300 ${
          visible ? 'opacity-100 pointer-events-auto' : 'opacity-0'
        }`}
        style={{ top: thumbTop, height: THUMB_H }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {dragging && current && (
          <span className="pointer-events-none absolute right-11 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-forest-700 px-3.5 py-1.5 text-[13px] font-semibold text-on-accent shadow-lg">
            {current.label}
          </span>
        )}
        <span
          className={`flex h-full w-8 items-center justify-center rounded-full border border-surface-border bg-surface-card text-ink-300 shadow-md transition-transform cursor-grab active:cursor-grabbing ${
            dragging ? 'scale-110 text-forest-500' : ''
          }`}
        >
          <ChevronsUpDown size={16} />
        </span>
      </div>
    </div>
  );
}
