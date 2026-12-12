// ============================================================================
// EventBanner + EventGallery — how an event ("+ אירוע") looks in the journal.
// ----------------------------------------------------------------------------
// • EventBanner: a full-width marker between the tiles, on its date — the
//   event's colour as a flat tint + a solid bar on the right (no gradients),
//   its name, date, note, and its photos in one row (scrolls sideways when
//   there are many; arrows on desktop). Tap the banner → edit; tap a photo →
//   the gallery.
// • EventGallery: the photos big, one at a time — side arrows, ← / → keys,
//   swipe on a phone, thumbnails along the bottom, Esc / ✕ to close.
// ============================================================================
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight, Flag, Pencil, X } from 'lucide-react';
import { VisionImageStatic } from '../vision/VisionImageStatic';
import { Highlighted } from './JournalCard';
import { eventDateLabel, eventTint, type JournalEvent } from './events';
import { eventAnchorId } from './timeline';

export function EventBanner({
  ev,
  query,
  flash,
  onOpen,
  onOpenImage,
}: {
  ev: JournalEvent;
  query: string;
  /** Just jumped to from the timeline → a short glow. */
  flash: boolean;
  onOpen: () => void;
  onOpenImage: (index: number) => void;
}) {
  return (
    <div
      id={eventAnchorId(ev.id)}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      className="group relative rounded-2xl border overflow-hidden cursor-pointer text-right transition-[box-shadow,transform] hover:shadow-lg hover:shadow-black/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest-700/60 active:scale-[0.997]"
      style={{
        background: eventTint(ev.color, 9),
        borderColor: `color-mix(in srgb, ${ev.color} 45%, transparent)`,
        boxShadow: flash ? `0 0 0 3px ${ev.color}` : undefined,
      }}
    >
      {/* The event's colour as a solid bar on the right (RTL start). */}
      <span className="absolute inset-y-0 right-0 w-1.5" style={{ backgroundColor: ev.color }} />
      <div className="py-3.5 sm:py-4 pr-5 sm:pr-6 pl-3.5 sm:pl-4">
        <div className="flex items-center gap-2.5">
          <span
            className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center"
            style={{ backgroundColor: `color-mix(in srgb, ${ev.color} 22%, transparent)`, color: ev.color }}
          >
            <Flag size={19} strokeWidth={2.2} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[17px] sm:text-[18px] font-bold text-ink-100 leading-snug truncate">
              {query ? <Highlighted text={ev.title} query={query} /> : ev.title}
            </div>
            <div className="text-[13px] text-ink-300">
              {eventDateLabel(ev.event_date)}
              <span className="text-ink-500"> · </span>
              <span className="font-medium" style={{ color: ev.color }}>
                אירוע
              </span>
            </div>
          </div>
          <span
            className="w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-ink-300 opacity-0 group-hover:opacity-100 transition-opacity"
            aria-hidden
          >
            <Pencil size={15} />
          </span>
        </div>
        {ev.note && (
          <p className="mt-2 text-[14.5px] text-ink-100/80 leading-relaxed whitespace-pre-line line-clamp-3">
            {query ? <Highlighted text={ev.note} query={query} /> : ev.note}
          </p>
        )}
        {ev.images.length > 0 && <PhotoStrip ev={ev} onOpenImage={onOpenImage} />}
      </div>
    </div>
  );
}

/** The photos in one row; sideways arrows (desktop) when they don't fit. */
function PhotoStrip({ ev, onOpenImage }: { ev: JournalEvent; onOpenImage: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    // RTL: scrollLeft runs from 0 (start, right) to negative (end, left).
    const x = Math.abs(el.scrollLeft);
    const max = el.scrollWidth - el.clientWidth;
    setEdges({ start: x > 4, end: max - x > 4 });
  }, []);

  useLayoutEffect(() => {
    update();
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [update, ev.images.length]);

  const page = (dir: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    // dir 1 = further along (left in RTL).
    el.scrollBy({ left: -dir * el.clientWidth * 0.8, behavior: 'smooth' });
  };

  return (
    <div className="relative mt-3">
      <div
        ref={ref}
        onScroll={update}
        className="flex gap-2 overflow-x-auto vision-chips scroll-smooth"
      >
        {ev.images.map((im, i) => {
          const ratio = im.w > 0 && im.h > 0 ? Math.min(1.8, Math.max(0.6, im.w / im.h)) : 1;
          return (
            <button
              key={im.path}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenImage(i);
              }}
              aria-label={`תמונה ${i + 1} מתוך ${ev.images.length}`}
              className="shrink-0 h-28 sm:h-36 rounded-xl overflow-hidden bg-surface-raised hover:brightness-110 transition-[filter]"
              style={{ aspectRatio: String(ratio) }}
            >
              <VisionImageStatic path={im.path} className="w-full h-full object-cover" />
            </button>
          );
        })}
      </div>
      {edges.start && (
        <StripArrow side="right" onClick={() => page(-1)} label="הקודמות" />
      )}
      {edges.end && <StripArrow side="left" onClick={() => page(1)} label="עוד תמונות" />}
    </div>
  );
}

function StripArrow({ side, onClick, label }: { side: 'left' | 'right'; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={label}
      title={label}
      className={`hidden pointer-fine:flex absolute top-1/2 -translate-y-1/2 ${
        side === 'left' ? 'left-1.5' : 'right-1.5'
      } w-9 h-9 rounded-full bg-black/55 backdrop-blur-sm text-white items-center justify-center opacity-0 group-hover:opacity-100 hover:bg-black/75 transition-opacity`}
    >
      {side === 'left' ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
    </button>
  );
}

// ─── Gallery ─────────────────────────────────────────────────────────────

export function EventGallery({
  ev,
  index,
  onIndex,
  onClose,
}: {
  ev: JournalEvent;
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const n = ev.images.length;
  const go = useCallback(
    (d: 1 | -1) => {
      if (n > 0) onIndex((index + d + n) % n);
    },
    [index, n, onIndex],
  );
  const stripRef = useRef<HTMLDivElement>(null);
  const touchX = useRef<number | null>(null);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      // RTL: the next photo is to the left.
      else if (e.key === 'ArrowLeft') go(1);
      else if (e.key === 'ArrowRight') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // Keep the current thumbnail in view.
  useEffect(() => {
    stripRef.current
      ?.querySelector<HTMLElement>(`[data-thumb="${index}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [index]);

  const im = ev.images[index];
  if (!im) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col bg-black/92 backdrop-blur-sm animate-modal-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={`תמונות — ${ev.title}`}
      onClick={onClose}
      onTouchStart={(e) => {
        touchX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        const x0 = touchX.current;
        touchX.current = null;
        const x1 = e.changedTouches[0]?.clientX;
        if (x0 == null || x1 == null) return;
        const dx = x1 - x0;
        // RTL: swiping right brings the next photo.
        if (dx > 50) go(1);
        else if (dx < -50) go(-1);
      }}
    >
      {/* Top: the event + counter + close */}
      <div className="shrink-0 flex items-center gap-3 px-4 sm:px-6 pt-4 pb-2" onClick={(e) => e.stopPropagation()}>
        <span className="w-3 h-3 shrink-0 rounded-full" style={{ backgroundColor: ev.color }} />
        <div className="min-w-0 flex-1">
          <div className="text-[16px] font-bold text-white truncate">{ev.title}</div>
          <div className="text-[12.5px] text-white/60">{eventDateLabel(ev.event_date)}</div>
        </div>
        <span className="text-[13.5px] text-white/70 tabular-nums" dir="ltr">
          {index + 1} / {n}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="סגור"
          className="w-10 h-10 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 transition-colors"
        >
          <X size={22} />
        </button>
      </div>

      {/* The photo */}
      <div className="relative flex-1 min-h-0 flex items-center justify-center px-2 sm:px-20">
        <div key={im.path} className="max-w-full max-h-full flex items-center justify-center animate-modal-fade-in" onClick={(e) => e.stopPropagation()}>
          <VisionImageStatic
            path={im.path}
            className="max-w-full max-h-[calc(100dvh-11rem)] object-contain rounded-lg"
          />
        </div>
        {n > 1 && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                go(-1);
              }}
              aria-label="הקודמת"
              className="hidden sm:flex absolute right-4 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 text-white items-center justify-center transition-colors"
            >
              <ChevronRight size={28} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                go(1);
              }}
              aria-label="הבאה"
              className="hidden sm:flex absolute left-4 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 text-white items-center justify-center transition-colors"
            >
              <ChevronLeft size={28} />
            </button>
          </>
        )}
      </div>

      {/* Thumbnails */}
      {n > 1 && (
        <div
          ref={stripRef}
          className="shrink-0 flex gap-1.5 overflow-x-auto vision-chips px-4 pt-2 pb-4 pb-safe justify-start sm:justify-center"
          onClick={(e) => e.stopPropagation()}
        >
          {ev.images.map((t, i) => (
            <button
              key={t.path}
              type="button"
              data-thumb={i}
              onClick={() => onIndex(i)}
              aria-label={`תמונה ${i + 1}`}
              className={`shrink-0 w-14 h-14 rounded-lg overflow-hidden transition-[opacity,box-shadow] ${
                i === index ? 'opacity-100' : 'opacity-50 hover:opacity-80'
              }`}
              style={i === index ? { boxShadow: `0 0 0 2px ${ev.color}` } : undefined}
            >
              <VisionImageStatic path={t.path} className="w-full h-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
