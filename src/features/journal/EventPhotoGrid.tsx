// ============================================================================
// EventPhotoGrid — the photos of an event in its edit window, in order.
// ----------------------------------------------------------------------------
// Drag a photo to change the order (owner's request): the order here is the
// order on the journal banner, in the gallery and on the timeline preview.
//   • Mouse: press and move a few pixels → the photo lifts.
//   • Touch: press and hold (~0.3 s) → it lifts; moving before that scrolls.
// While dragging, a copy follows the finger/cursor, the others slide aside
// (FLIP), and the spot it will land in is outlined in the event's colour.
// Near the top/bottom edge the window scrolls by itself. Esc cancels.
// Pointer events (not HTML5 drag & drop), so it doesn't clash with dropping
// FILES onto the window, and works the same with a finger.
// ============================================================================
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ImagePlus, Loader2, X } from 'lucide-react';
import { VisionImageStatic } from '../vision/VisionImageStatic';

export type Pic = {
  key: string;
  /** Storage path once uploaded. */
  path?: string;
  /** Local preview while (and after) uploading from this device. */
  local?: string;
  w: number;
  h: number;
  status: 'up' | 'ok' | 'err';
};

/** Touch: hold this long before the photo lifts. */
const HOLD_MS = 300;
/** Mouse: move this far before a drag starts. */
const SLOP = 6;
/** Touch: moving this far before the hold ends = a scroll, not a drag. */
const TOUCH_SLOP = 10;
/** Auto-scroll when the pointer is this close to the window's edge. */
const EDGE = 56;

export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from < 0 || from === to) return list;
  const out = list.slice();
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, x);
  return out;
}

type Drag = {
  key: string;
  /** Index it will land on. */
  to: number;
  x: number;
  y: number;
  /** Where inside the photo it was grabbed. */
  offX: number;
  offY: number;
  w: number;
  h: number;
};

type Press = { key: string; id: number; x: number; y: number; touch: boolean; timer: number; el: HTMLElement };

type Props = {
  pics: Pic[];
  color: string;
  canAdd: boolean;
  onAdd: () => void;
  onRemove: (key: string) => void;
  onMove: (key: string, to: number) => void;
};

export function EventPhotoGrid({ pics, color, canAdd, onAdd, onRemove, onMove }: Props) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const press = useRef<Press | null>(null);
  const picsRef = useRef(pics);
  picsRef.current = pics;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  /** Slot centres, relative to the grid — measured when a drag starts. */
  const slots = useRef<{ cx: number; cy: number }[]>([]);
  const last = useRef({ x: 0, y: 0 });
  const beginRef = useRef<((p: Press) => void) | null>(null);

  const from = drag ? pics.findIndex((p) => p.key === drag.key) : -1;
  const shown = drag && from >= 0 ? moveItem(pics, from, drag.to) : pics;
  const lifted = drag ? pics.find((p) => p.key === drag.key) : undefined;

  // ── Pointer handling (document-level, so it keeps working outside) ──────
  useEffect(() => {
    const targetAt = (x: number, y: number): number | null => {
      const grid = gridRef.current;
      if (!grid || slots.current.length === 0) return null;
      const g = grid.getBoundingClientRect();
      const px = x - g.left;
      const py = y - g.top;
      let best = 0;
      let bestD = Infinity;
      slots.current.forEach((s, i) => {
        const d = (px - s.cx) ** 2 + (py - s.cy) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      return best;
    };

    const begin = (p: Press) => {
      const grid = gridRef.current;
      if (!grid) return;
      const g = grid.getBoundingClientRect();
      slots.current = Array.from(grid.querySelectorAll<HTMLElement>('[data-pic-key]')).map((c) => {
        const r = c.getBoundingClientRect();
        return { cx: r.left - g.left + r.width / 2, cy: r.top - g.top + r.height / 2 };
      });
      const r = p.el.getBoundingClientRect();
      const idx = picsRef.current.findIndex((x) => x.key === p.key);
      if (idx < 0) return;
      last.current = { x: p.x, y: p.y };
      if (p.touch) navigator.vibrate?.(12);
      setDrag({ key: p.key, to: idx, x: p.x, y: p.y, offX: p.x - r.left, offY: p.y - r.top, w: r.width, h: r.height });
    };

    const moveTo = (x: number, y: number) => {
      last.current = { x, y };
      const to = targetAt(x, y);
      setDrag((d) => d && { ...d, x, y, to: to ?? d.to });
    };

    const onPointerMove = (e: PointerEvent) => {
      const p = press.current;
      if (!p || e.pointerId !== p.id) return;
      if (dragRef.current) {
        moveTo(e.clientX, e.clientY);
        return;
      }
      const dist = Math.hypot(e.clientX - p.x, e.clientY - p.y);
      if (p.touch) {
        // Moved before the hold finished → the finger wants to scroll.
        if (dist > TOUCH_SLOP) {
          clearTimeout(p.timer);
          press.current = null;
        }
      } else if (dist > SLOP) {
        begin(p);
        moveTo(e.clientX, e.clientY);
      }
    };

    const end = (e: PointerEvent) => {
      const p = press.current;
      if (!p || e.pointerId !== p.id) return;
      clearTimeout(p.timer);
      press.current = null;
      const d = dragRef.current;
      if (!d) return;
      setDrag(null);
      if (e.type === 'pointerup') onMoveRef.current(d.key, d.to);
      // The release can land outside the card — its click must not close
      // the window.
      const swallow = (ev: MouseEvent) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    };

    // Once a photo is lifted, the finger drags it instead of scrolling.
    const onTouchMove = (e: TouchEvent) => {
      if (dragRef.current && e.cancelable) e.preventDefault();
    };

    // Esc while dragging = put it back (and don't close the window).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !dragRef.current) return;
      e.stopImmediatePropagation();
      if (press.current) clearTimeout(press.current.timer);
      press.current = null;
      setDrag(null);
    };

    beginRef.current = begin;
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
    document.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', end);
      document.removeEventListener('pointercancel', end);
      document.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('keydown', onKey, true);
      if (press.current) clearTimeout(press.current.timer);
    };
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLElement>, key: string) => {
    if (press.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const touch = e.pointerType !== 'mouse';
    // Mouse: no text selection / native image drag.
    if (!touch) e.preventDefault();
    const p: Press = { key, id: e.pointerId, x: e.clientX, y: e.clientY, touch, timer: 0, el: e.currentTarget };
    press.current = p;
    if (touch) {
      p.timer = window.setTimeout(() => {
        if (press.current === p) beginRef.current?.(p);
      }, HOLD_MS);
    }
  };

  // Auto-scroll the window's body while dragging near its top/bottom edge.
  const dragging = !!drag;
  useEffect(() => {
    if (!dragging) return;
    const box = gridRef.current?.closest<HTMLElement>('.vision-feed-scroll');
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = 'grabbing';
    let raf = 0;
    const tick = () => {
      if (box) {
        const r = box.getBoundingClientRect();
        const { x, y } = last.current;
        const v = y < r.top + EDGE ? -(r.top + EDGE - y) : y > r.bottom - EDGE ? y - (r.bottom - EDGE) : 0;
        if (v !== 0) {
          const before = box.scrollTop;
          box.scrollTop += Math.max(-14, Math.min(14, v / 3));
          if (box.scrollTop !== before) {
            // The photos moved under a still pointer → re-aim.
            document.dispatchEvent(
              new PointerEvent('pointermove', { pointerId: press.current?.id ?? 0, clientX: x, clientY: y }),
            );
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      document.body.style.cursor = prevCursor;
    };
  }, [dragging]);

  // FLIP: photos that change place slide there instead of jumping.
  const prevPos = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const next = new Map<string, { x: number; y: number }>();
    grid.querySelectorAll<HTMLElement>('[data-pic-key]').forEach((el) => {
      const k = el.dataset.picKey as string;
      const pos = { x: el.offsetLeft, y: el.offsetTop };
      next.set(k, pos);
      const old = prevPos.current.get(k);
      if (old && (old.x !== pos.x || old.y !== pos.y)) {
        el.style.transition = 'none';
        el.style.transform = `translate(${old.x - pos.x}px, ${old.y - pos.y}px)`;
        requestAnimationFrame(() => {
          el.style.transition = 'transform 180ms cubic-bezier(0.2, 0, 0, 1)';
          el.style.transform = '';
        });
      }
    });
    prevPos.current = next;
  });

  return (
    <>
      <div ref={gridRef} className="relative grid grid-cols-3 sm:grid-cols-4 gap-2">
        {shown.map((p) => {
          const isLifted = drag?.key === p.key;
          return (
            <div
              key={p.key}
              data-pic-key={p.key}
              onPointerDown={(e) => onPointerDown(e, p.key)}
              onContextMenu={(e) => e.preventDefault()}
              onDragStart={(e) => e.preventDefault()}
              className={`relative aspect-square rounded-xl overflow-hidden bg-surface-raised select-none [-webkit-touch-callout:none] ${
                drag ? '' : 'cursor-grab'
              }`}
              style={isLifted ? { outline: `2px dashed ${color}`, outlineOffset: -2 } : undefined}
            >
              <div className={isLifted ? 'opacity-25' : undefined}>
                <PicImage pic={p} />
              </div>
              {!isLifted && p.status === 'up' && (
                <span className="absolute inset-0 bg-black/40 flex items-center justify-center">
                  <Loader2 size={22} className="animate-spin text-white" />
                </span>
              )}
              {!isLifted && p.status === 'err' && (
                <span className="absolute inset-0 bg-red-900/60 flex items-center justify-center text-[12.5px] font-semibold text-white">
                  ההעלאה נכשלה
                </span>
              )}
              {!drag && (
                <button
                  type="button"
                  onClick={() => onRemove(p.key)}
                  onPointerDown={(e) => e.stopPropagation()}
                  aria-label="הסר תמונה"
                  title="הסר תמונה"
                  className="absolute top-1.5 left-1.5 w-7 h-7 rounded-full bg-black/55 backdrop-blur-sm text-white flex items-center justify-center hover:bg-black/75 transition-colors"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          );
        })}
        {canAdd && (
          <button
            type="button"
            onClick={onAdd}
            aria-label="הוסף תמונות"
            title="הוסף תמונות"
            className="aspect-square rounded-xl border-2 border-dashed border-surface-border hover:border-forest-700/50 flex flex-col items-center justify-center gap-1 text-ink-300 hover:text-ink-100 transition-colors"
          >
            <ImagePlus size={22} strokeWidth={1.7} />
            <span className="text-[12.5px] font-medium">הוסף</span>
          </button>
        )}
      </div>

      {/* The lifted photo follows the pointer (above everything). */}
      {drag &&
        lifted &&
        createPortal(
          <div
            className="fixed z-[80] pointer-events-none rounded-xl overflow-hidden"
            style={{
              left: drag.x - drag.offX,
              top: drag.y - drag.offY,
              width: drag.w,
              height: drag.h,
              transform: 'scale(1.07) rotate(-2deg)',
              boxShadow: `0 0 0 2px ${color}, 0 16px 36px rgba(0,0,0,0.45)`,
            }}
          >
            <PicImage pic={lifted} />
          </div>,
          document.body,
        )}
    </>
  );
}

function PicImage({ pic }: { pic: Pic }) {
  if (pic.local) return <img src={pic.local} alt="" draggable={false} className="w-full aspect-square object-cover" />;
  if (pic.path) return <VisionImageStatic path={pic.path} className="w-full aspect-square object-cover" />;
  return <div className="w-full aspect-square" />;
}
