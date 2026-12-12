// ============================================================================
// JournalScrubber — the timeline rail of the "יומן" screen.
// ----------------------------------------------------------------------------
// A REAL TIME AXIS (owner's call, 12.12.2026): the rail always runs from now
// (top) down to January 2020 — or further back, to the oldest year that has
// writing or an event (an entry from 2018 → the rail starts at 2018).
//   • Every year has its own band of equal height, its label always visible
//     (years with nothing in them are dimmed).
//   • A small dot per month that has writing; month names on hover / drag.
//   • Events ("+ אירוע") are dots in their own colour, on their date. Hover a
//     dot (desktop) → its title + photos; click → the journal scrolls to it.
//     Passing an event while scrolling / dragging → the bubble shows it, with
//     its photos.
//   • The green handle follows the page; drag it (or press on the track) and
//     the page follows the TIME under your finger — dragging through an empty
//     stretch keeps the page at the edge of the nearest writing.
//   • Narrow screens (no room beside the column): the rail overlays the right
//     edge and only shows while scrolling / dragging.
//
// Positions are read from the DOM: `[data-journal-year]` (a year section) and
// `[data-journal-month]` (+ `data-year` / `data-month`) month sections. The
// page's doc offsets and the months they cover give a piecewise-linear map
// between "where on the page" and "when", used both ways.
// ============================================================================
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ChevronsUpDown, Images } from 'lucide-react';
import { onPageScroll, pageScroller } from './pageScroll';
import { HEB_MONTHS } from './timeline';
import { eventDateLabel } from './events';
import { VisionImageStatic } from '../vision/VisionImageStatic';

/** An event as the rail needs it. */
export type ScrubberEvent = {
  id: string;
  /** 'YYYY-MM-DD'. */
  date: string;
  color: string;
  title: string;
  /** Storage paths of its photos. */
  images: string[];
};

/** Doc offset ↔ time (in months since year 0: year * 12 + month + fraction). */
type Pt = { y: number; t: number };
type Section = { top: number; bottom: number; year: number; month: number };
type Geo = {
  pts: Pt[];
  sections: Section[];
  /** Years that have a section on the page. */
  years: Set<number>;
  maxScroll: number;
  clientH: number;
  /** Time at the top of the rail (end of the newest month). */
  tTop: number;
};

const THUMB_H = 40;
const RAIL_W = 76;
const GAP = 10;
const BUBBLE_MS = 1100;
/** The "reading line" sits this far below the sticky bar (under the month header). */
const READ_BELOW_BAR = 44;
/** Handle within this many px of an event dot → the bubble shows the event. */
const EVENT_SNAP = 14;
const MONTH_SHORT = ['ינו׳', 'פבר׳', 'מרץ', 'אפר׳', 'מאי', 'יוני', 'יולי', 'אוג׳', 'ספט׳', 'אוק׳', 'נוב׳', 'דצמ׳'];

function nowMonthEnd(): number {
  const d = new Date();
  return d.getFullYear() * 12 + d.getMonth() + 1;
}

/** A calendar date → its time on the axis (the middle of that day). */
export function dateToT(key: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const dim = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  return y * 12 + mo + (Number(m[3]) - 0.5) / dim;
}

/** Doc offset → time. `pts` is sorted by y, t never grows along it. */
function tAtY(pts: Pt[], y: number): number {
  if (pts.length === 0) return 0;
  if (y <= pts[0].y) return pts[0].t;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (y <= b.y) {
      if (b.y - a.y < 0.5) return b.t;
      return a.t + ((b.t - a.t) * (y - a.y)) / (b.y - a.y);
    }
  }
  return pts[pts.length - 1].t;
}

/** Time → doc offset (the inverse; an empty stretch maps to its edge). */
function yAtT(pts: Pt[], t: number): number {
  if (pts.length === 0) return 0;
  if (t >= pts[0].t) return pts[0].y;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (t >= b.t) return a.y + ((b.y - a.y) * (a.t - t)) / (a.t - b.t);
  }
  return pts[pts.length - 1].y;
}

const EMPTY_GEO: Geo = { pts: [], sections: [], years: new Set(), maxScroll: 1, clientH: 0, tTop: nowMonthEnd() };

export function JournalScrubber({
  anchorRef,
  topOffset,
  bottomOffset,
  revision,
  startYear,
  events,
  onEvent,
}: {
  /** The journal column — the rail hugs its right edge. */
  anchorRef: RefObject<HTMLElement | null>;
  /** px from the viewport top where the rail starts (below the sticky bar). */
  topOffset: number;
  /** px from the viewport bottom where the rail ends (above the nav). */
  bottomOffset: number;
  /** Bump when the content changes so positions are re-measured. */
  revision: unknown;
  /** The oldest year on the rail (2020, or older when there's older content). */
  startYear: number;
  events: ScrubberEvent[];
  /** Click on an event dot → bring it into view. */
  onEvent: (id: string) => void;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [dragT, setDragT] = useState<number | null>(null);
  const [bubble, setBubble] = useState(false);
  const [hoverEvent, setHoverEvent] = useState<string | null>(null);
  const [geo, setGeo] = useState<Geo>(EMPTY_GEO);
  const geoRef = useRef<Geo>(EMPTY_GEO);
  const [scrollable, setScrollable] = useState(false);
  const [railH, setRailH] = useState(0);
  // null → overlay the window's right edge (no room beside the column).
  const [left, setLeft] = useState<number | null>(null);
  const bubbleTimer = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const dragging = dragT !== null;

  // The reading line: just under the bar — and over the LAST screen of
  // scrolling it slides down to the bottom of the screen, so the last
  // sections (which can never reach the top) are still "read".
  const lineA = topOffset + READ_BELOW_BAR;
  const slide = (g: Geo) => {
    const from = Math.max(0, g.maxScroll - g.clientH);
    return {
      from,
      len: Math.max(1, g.maxScroll - from),
      travel: Math.max(0, g.clientH - lineA - bottomOffset - 8),
    };
  };
  const readY = (s: number, g: Geo) => {
    const { from, len, travel } = slide(g);
    return s + lineA + travel * Math.min(1, Math.max(0, (s - from) / len));
  };
  const scrollForY = (y: number, g: Geo) => {
    const { from, len, travel } = slide(g);
    const s = y - lineA;
    if (s <= from) return Math.max(0, s);
    return Math.min(g.maxScroll, (y - lineA + (travel * from) / len) / (1 + travel / len));
  };

  const place = useCallback(() => {
    const a = anchorRef.current;
    if (!a) return;
    const r = a.getBoundingClientRect();
    const room = window.innerWidth - r.right;
    setLeft(room >= RAIL_W + GAP ? r.right + GAP : null);
  }, [anchorRef]);

  const measure = useCallback(() => {
    // A popup has locked the page (body overflow: hidden) — the page isn't
    // its scroller right now, so wait: unlocking triggers a fresh measure.
    if (document.body.style.overflow === 'hidden') return;
    const sc = pageScroller();
    const st = sc.scrollTop;
    const scTop = sc === document.body ? sc.getBoundingClientRect().top : 0;
    const docY = (el: Element) => el.getBoundingClientRect().top - scTop + st;

    const raw: Pt[] = [];
    const years = new Set<number>();
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-journal-year]'))) {
      const y = Number(el.dataset.journalYear);
      if (!Number.isFinite(y)) continue;
      years.add(y);
      raw.push({ y: docY(el), t: (y + 1) * 12 });
    }
    const sections: Section[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-journal-month]'))) {
      const year = Number(el.dataset.year);
      const month = Number(el.dataset.month);
      if (!Number.isFinite(year) || !Number.isFinite(month)) continue;
      const top = docY(el);
      const bottom = top + el.getBoundingClientRect().height;
      sections.push({ top, bottom, year, month });
      raw.push({ y: top, t: year * 12 + month + 1 }, { y: bottom, t: year * 12 + month });
    }
    const tTop = Math.max(nowMonthEnd(), ...raw.map((p) => p.t));
    raw.push({ y: 0, t: tTop }, { y: sc.scrollHeight, t: Math.min(tTop, ...raw.map((p) => p.t)) });
    raw.sort((a, b) => a.y - b.y || b.t - a.t);
    // Keep time non-increasing down the page.
    const pts: Pt[] = [];
    for (const p of raw) {
      const t = pts.length ? Math.min(pts[pts.length - 1].t, p.t) : p.t;
      pts.push({ y: p.y, t });
    }
    const g: Geo = {
      pts,
      sections,
      years,
      maxScroll: Math.max(1, sc.scrollHeight - sc.clientHeight),
      clientH: sc.clientHeight,
      tTop,
    };
    geoRef.current = g;
    setGeo(g);
    setScrollTop(st);
    // Only worth a rail when there's real distance to cover.
    setScrollable(sc.scrollHeight > sc.clientHeight * 1.3);
    if (railRef.current) setRailH(railRef.current.clientHeight);
    place();
  }, [place]);

  useLayoutEffect(() => {
    measure();
  }, [measure, revision]);

  useEffect(() => {
    const ro = new ResizeObserver(() => measure());
    // <body> is height-locked (it's the scroller), so watch the content.
    ro.observe(document.querySelector('main') ?? document.body);
    // A popup locking / unlocking the page → measure again once it's free.
    const mo = new MutationObserver(() => measure());
    mo.observe(document.body, { attributes: true, attributeFilter: ['style'] });
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  // The rail's own height — read once it's on screen (it isn't rendered while
  // there's nothing to scroll, so `measure` can't always see it).
  useLayoutEffect(() => {
    if (scrollable) setRailH(railRef.current?.clientHeight ?? 0);
  }, [scrollable, topOffset, bottomOffset]);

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
      setScrollTop(pageScroller().scrollTop);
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

  // ── Rail geometry ──────────────────────────────────────────────────────
  const tBottom = startYear * 12;
  const span = Math.max(1, geo.tTop - tBottom);
  const usable = Math.max(0, railH - THUMB_H);
  const clampT = (t: number) => Math.min(geo.tTop, Math.max(tBottom, t));
  const yOfT = (t: number) => ((geo.tTop - clampT(t)) / span) * usable + THUMB_H / 2;
  const tOfRailY = (y: number) => clampT(geo.tTop - ((y - THUMB_H / 2) / Math.max(1, usable)) * span);

  const scrollToClientY = (clientY: number) => {
    const rail = railRef.current;
    if (!rail) return;
    const t = tOfRailY(clientY - rail.getBoundingClientRect().top);
    setDragT(t);
    const g = geoRef.current;
    pageScroller().scrollTo({ top: scrollForY(yAtT(g.pts, t), g), behavior: 'auto' });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    draggingRef.current = true;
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
    setDragT(null);
    flashBubble();
  };

  /** Smooth-scroll the page to the time `t`. */
  const jumpToT = (t: number) => {
    const g = geoRef.current;
    pageScroller().scrollTo({ top: scrollForY(yAtT(g.pts, t), g), behavior: 'smooth' });
  };

  if (!scrollable) return null;

  // ── Where we are ───────────────────────────────────────────────────────
  const line = readY(scrollTop, geo);
  const handleT = dragT ?? tAtY(geo.pts, line);
  const handleY = yOfT(handleT);
  const thumbTop = handleY - THUMB_H / 2;

  // The month the bubble names: while dragging, the month under the finger;
  // otherwise the section on the reading line (or the next one below it).
  let cur: { year: number; month: number };
  if (dragT !== null) {
    const mi = Math.floor(dragT - 1e-6);
    cur = { year: Math.floor(mi / 12), month: ((mi % 12) + 12) % 12 };
  } else {
    const s =
      geo.sections.find((x) => x.top <= line && line < x.bottom) ??
      geo.sections.find((x) => x.top > line) ??
      geo.sections[geo.sections.length - 1];
    cur = s ? { year: s.year, month: s.month } : { year: Math.floor((handleT - 1e-6) / 12), month: 0 };
  }
  const curLabel = `${HEB_MONTHS[cur.month]} ${cur.year}`;

  // Events on the rail (dropping any outside its range — can't happen, but safe).
  const evDots = events
    .map((ev) => {
      const t = dateToT(ev.date);
      return t === null ? null : { ev, y: yOfT(t) };
    })
    .filter((x): x is { ev: ScrubberEvent; y: number } => x !== null);
  // The event the handle is passing, if any → the bubble shows it.
  let nearEvent: ScrubberEvent | null = null;
  let best = EVENT_SNAP + 1;
  for (const d of evDots) {
    const dist = Math.abs(d.y - handleY);
    if (dist < best) {
      best = dist;
      nearEvent = d.ev;
    }
  }

  // Years: one band each, label at the top of its band. Thinned so labels
  // never collide on a crowded rail (the year in view always stays).
  const topYear = Math.floor((geo.tTop - 1e-6) / 12);
  const evYears = new Set(events.map((e) => Number(e.date.slice(0, 4))));
  const yearMarks: { y: number; top: number; filled: boolean }[] = [];
  for (let y = topYear; y >= startYear; y--) {
    const top = yOfT(Math.min(geo.tTop, (y + 1) * 12));
    const last = yearMarks[yearMarks.length - 1];
    if (last && top - last.top < 18 && y !== cur.year) continue;
    if (last && top - last.top < 18 && last.y !== cur.year) yearMarks.pop();
    yearMarks.push({ y, top, filled: geo.years.has(y) || evYears.has(y) });
  }
  // Month dots (only months with writing) + their names where they fit.
  const monthDots = geo.sections.map((s) => ({
    key: `${s.year}-${s.month}`,
    year: s.year,
    month: s.month,
    top: yOfT(s.year * 12 + s.month + 0.5),
  }));
  const monthLabels: typeof monthDots = [];
  for (const m of monthDots) {
    const prev = monthLabels[monthLabels.length - 1];
    if (prev && m.top - prev.top < 15) continue;
    if (yearMarks.some((ym) => Math.abs(ym.top - m.top) < 13)) continue;
    monthLabels.push(m);
  }

  const beside = left !== null;
  // Beside the column: track on the column side (left), labels outward (right).
  // Overlay: track on the window edge (right), labels inward (left).
  // Centre line shared by the track, the dots and the handle.
  const center = beside ? 'left-[14px] -translate-x-1/2' : 'right-[18px] translate-x-1/2';
  const labelSide = beside ? 'left-[30px]' : 'right-[34px]';
  const visible = beside || dragging || bubble;

  // On a phone the rail sits over the cards: show it only while it's in use,
  // so it never covers the text at rest.
  const overlayFade = beside
    ? ''
    : `transition-opacity duration-200 ${dragging || bubble ? 'opacity-100' : 'opacity-0 pointer-events-none'}`;

  const hovered = hoverEvent ? evDots.find((d) => d.ev.id === hoverEvent) : undefined;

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
    >
      <div className={`absolute inset-0 ${overlayFade}`} aria-hidden>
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

        {/* Year bands: a short line where each year begins (= the line under
            the year above it). */}
        {yearMarks.map((m) => (
          <span
            key={`yl-${m.y}`}
            className={`pointer-events-none absolute ${center} w-[11px] h-[2px] rounded-full bg-ink-500/50`}
            style={{ top: m.top }}
          />
        ))}

        {/* Month dots + (on hover / drag) their names */}
        {monthDots.map((m) => (
          <span
            key={`t-${m.key}`}
            className={`pointer-events-none absolute ${center} w-[6px] h-[6px] -translate-y-1/2 rounded-full ${
              cur.year === m.year && cur.month === m.month ? 'bg-forest-500' : 'bg-ink-500/70'
            }`}
            style={{ top: m.top }}
          />
        ))}
        {monthLabels.map((m) => (
          <button
            key={`m-${m.key}`}
            type="button"
            tabIndex={-1}
            onClick={() => jumpToT(m.year * 12 + m.month + 1 - 1e-6)}
            className={`absolute ${labelSide} -translate-y-1/2 text-[11.5px] leading-none text-ink-300 whitespace-nowrap transition-opacity ${
              dragging ? 'opacity-100' : 'opacity-0 group-hover/rail:opacity-100'
            }`}
            style={{ top: m.top }}
          >
            {MONTH_SHORT[m.month] ?? ''}
          </button>
        ))}

        {/* Years — always visible; years with nothing in them are dimmed */}
        {yearMarks.map((m) => (
          <button
            key={`y-${m.y}`}
            type="button"
            tabIndex={-1}
            onClick={() => jumpToT((m.y + 1) * 12 - 1e-6)}
            className={`absolute ${labelSide} -translate-y-1/2 rounded-full px-1.5 py-0.5 text-[12.5px] font-bold tabular-nums leading-none transition-colors ${
              cur.year === m.y
                ? 'bg-forest-700 text-on-accent'
                : m.filled
                  ? 'bg-surface-base/85 text-ink-100 hover:text-forest-500'
                  : 'bg-surface-base/85 text-ink-500 hover:text-ink-300'
            }`}
            style={{ top: m.top + 9 }}
          >
            {m.y}
          </button>
        ))}

        {/* Events — a dot in the event's colour on its date */}
        {evDots.map(({ ev, y }) => (
          <button
            key={`e-${ev.id}`}
            type="button"
            tabIndex={-1}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onEvent(ev.id)}
            onMouseEnter={() => setHoverEvent(ev.id)}
            onMouseLeave={() => setHoverEvent((h) => (h === ev.id ? null : h))}
            aria-label={ev.title}
            className={`absolute z-[1] ${center} -translate-y-1/2 w-6 h-6 flex items-center justify-center ${
              visible ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
            style={{ top: y }}
          >
            <span
              className={`block w-3 h-3 rounded-full ring-2 ring-surface-base transition-transform ${
                hoverEvent === ev.id || nearEvent?.id === ev.id ? 'scale-150' : ''
              }`}
              style={{ backgroundColor: ev.color }}
            />
          </button>
        ))}

        {/* Hover card for an event dot (desktop) */}
        {hovered && !dragging && (
          <div
            className="pointer-events-none absolute z-[3] -translate-y-1/2 animate-modal-fade-in"
            style={{ top: hovered.y, right: beside ? RAIL_W - 2 : 40 }}
          >
            <EventPreview ev={hovered.ev} />
          </div>
        )}
      </div>

      {/* Handle + bubble (the month — or the event it's passing, with photos) */}
      <div
        className={`absolute z-[2] ${center} touch-none transition-opacity duration-300 ${
          visible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        style={{ top: thumbTop, height: THUMB_H }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        aria-hidden
      >
        <div
          className={`pointer-events-none absolute right-[calc(100%+10px)] top-1/2 -translate-y-1/2 transition-opacity duration-200 ${
            (dragging || bubble) && !hovered ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {nearEvent ? (
            <EventPreview ev={nearEvent} />
          ) : (
            <span className="block whitespace-nowrap rounded-full bg-forest-700 px-3.5 py-1.5 text-[14px] font-semibold text-on-accent shadow-lg">
              {curLabel}
            </span>
          )}
        </div>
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

/** An event's little card on the rail: colour, title, date, first photos. */
function EventPreview({ ev }: { ev: ScrubberEvent }) {
  const shown = ev.images.slice(0, 4);
  const more = ev.images.length - shown.length;
  return (
    <div
      dir="rtl"
      className="w-60 rounded-2xl bg-surface-card border-2 shadow-2xl shadow-black/40 p-2.5 text-right"
      style={{ borderColor: ev.color }}
    >
      <div className="flex items-center gap-2">
        <span className="w-2.5 h-2.5 shrink-0 rounded-full" style={{ backgroundColor: ev.color }} />
        <span className="min-w-0 truncate text-[14.5px] font-bold text-ink-100">{ev.title}</span>
      </div>
      <div className="mt-0.5 text-[12.5px] text-ink-300">{eventDateLabel(ev.date)}</div>
      {shown.length > 0 && (
        <div className="mt-2 grid grid-cols-4 gap-1">
          {shown.map((p, i) => (
            <div key={p} className="relative">
              <VisionImageStatic path={p} className="w-full aspect-square object-cover rounded-lg" />
              {i === shown.length - 1 && more > 0 && (
                <span className="absolute inset-0 rounded-lg bg-black/55 flex items-center justify-center gap-0.5 text-[12px] font-bold text-white">
                  <Images size={12} />+{more}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
