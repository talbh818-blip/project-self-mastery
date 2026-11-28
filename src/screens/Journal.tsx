// ============================================================================
// Journal screen ("יומן") — everything you ever wrote, in one place.
// ----------------------------------------------------------------------------
// Yearly / monthly / weekly visions + the daily journaling, as ONE timeline,
// newest first, organised the way a photo library is:
//
//   • Sticky top bar — title, search, "jump to date", Google Docs backup, and
//     kind filters (הכל / יומן / שבועי / חודשי / שנתי).
//   • "באותו זמן בשנים קודמות" — what you wrote around today's date in earlier
//     years (a quiet memories strip, only when there is any).
//   • Year → month sections. The yearly vision sits at the top of its year;
//     each month header sticks while you read through it, so you always know
//     where you are.
//   • A Google-Photos-style scrubber on the right edge: grab it and fly
//     through years, with a bubble naming the month you're passing.
//   • Tap any card → a calm reader with prev/next paging (swipe / arrows) and
//     a shortcut to edit it in the Vision screen.
//
// Read-only by design: writing happens in "חזון"; this is where you come back
// to it. The Google Docs mirror (features/journal/gdocs.ts) renders this same
// structure into a doc in the user's Drive.
// ============================================================================
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarSearch, Search, X } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useVisionLayoutPref } from '../features/vision/useVisionLayoutPref';
import { CompassLoader } from '../components/CompassLoader';
import { fetchJournalRows, getCachedJournal } from '../features/journal/queries';
import {
  groupJournal,
  HEB_MONTHS,
  monthAnchorId,
  toJournalItems,
  yearAnchorId,
  type JournalItem,
  type JournalRow,
} from '../features/journal/timeline';
import type { VisionScope } from '../features/vision/period';
import { JournalCard, YearlyHero } from '../features/journal/JournalCard';
import { JournalScrubber } from '../features/journal/JournalScrubber';
import { JournalReader } from '../features/journal/JournalReader';
import { JumpToDateSheet } from '../features/journal/JumpToDateSheet';
import { DocsGlyph, GoogleDocsSheet } from '../features/journal/GoogleDocsSheet';
import { useGoogleDocs } from '../features/journal/gdocs';
import { visionPreviewText } from '../features/vision/content';
import { pageScroller } from '../features/journal/pageScroll';

type Filter = 'all' | VisionScope;

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'הכל' },
  { id: 'daily', label: 'יומן' },
  { id: 'weekly', label: 'שבועי' },
  { id: 'monthly', label: 'חודשי' },
  { id: 'yearly', label: 'שנתי' },
];

/** Bottom nav height (+ a hair) — where the scrubber rail stops. */
const NAV_CLEARANCE = 78;

export function Journal() {
  const { user } = useAuth();
  const uid = user?.id ?? null;
  const navigate = useNavigate();
  const { mode } = useVisionLayoutPref();
  const desktop = mode === 'desktop';

  const cached = uid ? getCachedJournal(uid) : null;
  const [rows, setRows] = useState<JournalRow[]>(cached ?? []);
  const [loading, setLoading] = useState(cached === null);
  const [loadError, setLoadError] = useState(false);

  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  const [readerIndex, setReaderIndex] = useState<number | null>(null);

  const gdocs = useGoogleDocs();

  // Back from the "connect Google Docs" OAuth round-trip → show its outcome.
  const { sheetRequested, consumeSheetRequest } = gdocs;
  useEffect(() => {
    if (!sheetRequested) return;
    consumeSheetRequest();
    setDocsOpen(true);
  }, [sheetRequested, consumeSheetRequest]);

  // <body> is the page scroller and keeps the previous tab's offset — the
  // journal always opens at its top (newest entries).
  useLayoutEffect(() => {
    pageScroller().scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    fetchJournalRows(uid)
      .then((r) => {
        if (!cancelled) {
          setRows(r);
          setLoadError(false);
        }
      })
      .catch((err) => {
        console.error('[journal] load failed', err);
        if (!cancelled) setLoadError(true);
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [uid]);

  // ── Derived timeline ────────────────────────────────────────────────────
  const allItems = useMemo(() => toJournalItems(rows), [rows]);

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: allItems.length, daily: 0, weekly: 0, monthly: 0, yearly: 0 };
    for (const it of allItems) c[it.scope]++;
    return c;
  }, [allItems]);

  const q = query.trim().toLowerCase();
  const items = useMemo(() => {
    const words = q.split(/\s+/).filter(Boolean);
    return allItems.filter(
      (it) =>
        (filter === 'all' || it.scope === filter) &&
        words.every((w) => it.searchText.includes(w)),
    );
  }, [allItems, filter, q]);

  const years = useMemo(() => groupJournal(items), [items]);
  const indexById = useMemo(() => new Map(items.map((it, i) => [it.id, i])), [items]);
  const openItem = (it: JournalItem) => setReaderIndex(indexById.get(it.id) ?? null);

  // "On this day" — entries written within ±3 days of today's date in EARLIER
  // years (daily + weekly), most recent year first.
  const memories = useMemo(() => {
    const now = new Date();
    const out: { item: JournalItem; yearsAgo: number }[] = [];
    for (const it of allItems) {
      if (it.scope !== 'daily' && it.scope !== 'weekly') continue;
      if (it.year >= now.getFullYear()) continue;
      const [, m, d] = it.periodKey.split('-').map(Number);
      const a = Date.UTC(now.getFullYear(), m - 1, d);
      const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      if (Math.abs(a - b) <= 3 * 86_400_000) {
        out.push({ item: it, yearsAgo: now.getFullYear() - it.year });
      }
    }
    return out.slice(0, 8);
  }, [allItems]);

  // ── Sticky bar height (month headers stick right under it) ──────────────
  const barRef = useRef<HTMLDivElement>(null);
  const [barH, setBarH] = useState(112);
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const update = () => setBarH(el.getBoundingClientRect().height);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scrollToId = useCallback(
    (id: string) => {
      const el = document.getElementById(id);
      if (!el) return;
      const sc = pageScroller();
      const scTop = sc === document.body ? sc.getBoundingClientRect().top : 0;
      const top = el.getBoundingClientRect().top - scTop + sc.scrollTop - barH + 1;
      sc.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    },
    [barH],
  );

  const jumpToMonth = (key: string) => {
    setJumpOpen(false);
    // Make sure the month is in the rendered list (a filter/search may hide it).
    if (filter !== 'all' || q) {
      setFilter('all');
      setQuery('');
      setSearchOpen(false);
      window.setTimeout(() => scrollToId(monthAnchorId(key)), 60);
    } else {
      scrollToId(monthAnchorId(key));
    }
  };
  const jumpToYear = (year: number) => {
    setJumpOpen(false);
    if (filter !== 'all' || q) {
      setFilter('all');
      setQuery('');
      setSearchOpen(false);
      window.setTimeout(() => scrollToId(yearAnchorId(year)), 60);
    } else {
      scrollToId(yearAnchorId(year));
    }
  };

  const allYears = useMemo(() => groupJournal(allItems), [allItems]);
  const firstItem = allItems[allItems.length - 1];
  const sinceLabel = firstItem
    ? firstItem.scope === 'yearly'
      ? String(firstItem.year)
      : `${HEB_MONTHS[firstItem.month]} ${firstItem.year}`
    : null;

  const container = desktop ? 'max-w-3xl' : 'max-w-md';

  return (
    <div className={`${container} mx-auto -mt-5`}>
      {/* ── Sticky top bar ─────────────────────────────────────────────── */}
      <div
        ref={barRef}
        className="sticky top-0 z-20 -mx-3 sm:-mx-4 px-3 sm:px-4 pt-4 pb-2.5 bg-surface-base/90 backdrop-blur-md"
      >
        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <h1 className="text-2xl font-bold text-ink-100 leading-tight">יומן</h1>
            <p className="text-[11.5px] text-ink-300 mt-0.5 h-4">
              {allItems.length > 0 &&
                `${allItems.length} רשומות${sinceLabel ? ` · מאז ${sinceLabel}` : ''}`}
            </p>
          </div>
          <IconBtn
            label="חיפוש"
            active={searchOpen}
            onClick={() => {
              setSearchOpen((o) => !o);
              if (searchOpen) setQuery('');
            }}
          >
            <Search size={19} />
          </IconBtn>
          <IconBtn label="קפוץ לתאריך" onClick={() => setJumpOpen(true)} disabled={allItems.length === 0}>
            <CalendarSearch size={19} />
          </IconBtn>
          <button
            type="button"
            onClick={() => setDocsOpen(true)}
            aria-label="גיבוי ל-Google Docs"
            title="גיבוי ל-Google Docs"
            className="relative w-10 h-10 rounded-full flex items-center justify-center hover:bg-surface-raised transition-colors"
          >
            <DocsGlyph size={22} />
            {gdocs.status?.connected && (
              <span className="absolute bottom-1.5 left-1.5 w-2.5 h-2.5 rounded-full bg-forest-500 ring-2 ring-surface-base" />
            )}
          </button>
        </div>

        {searchOpen && (
          <div className="mt-2.5 relative animate-modal-fade-in">
            <Search size={16} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="חפש מילה, רגע, מחשבה…"
              className="w-full h-11 rounded-2xl bg-surface-card border border-surface-border pr-10 pl-10 text-[14px] text-ink-100 placeholder:text-ink-500 focus:outline-none focus:border-forest-700/60"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="נקה חיפוש"
                className="absolute left-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center text-ink-300 hover:text-ink-100"
              >
                <X size={15} />
              </button>
            )}
          </div>
        )}

        <div className="mt-2.5 -mx-3 px-3 flex gap-1.5 overflow-x-auto vision-chips">
          {FILTERS.map((f) => {
            const on = filter === f.id;
            const n = counts[f.id];
            if (f.id !== 'all' && n === 0) return null;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setFilter(f.id);
                  pageScroller().scrollTo({ top: 0 });
                }}
                className={`shrink-0 h-8 px-3.5 rounded-full text-[12.5px] font-medium transition-colors ${
                  on
                    ? 'bg-forest-700 text-on-accent'
                    : 'bg-surface-card text-ink-300 hover:text-ink-100 border border-surface-border'
                }`}
              >
                {f.label}
                {n > 0 && (
                  <span className={`mr-1.5 tabular-nums ${on ? 'opacity-80' : 'text-ink-500'}`}>
                    {n}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Body ───────────────────────────────────────────────────────── */}
      {loading ? (
        <div className="py-16 flex justify-center">
          <CompassLoader size="sm" />
        </div>
      ) : loadError && allItems.length === 0 ? (
        <p className="py-16 text-center text-sm text-ink-300">
          לא הצלחנו לטעון את היומן. בדוק את החיבור ונסה שוב.
        </p>
      ) : allItems.length === 0 ? (
        <EmptyJournal onWrite={() => navigate('/vision')} />
      ) : (
        <>
          {/* Memories — only on the unfiltered view. */}
          {filter === 'all' && !q && memories.length > 0 && (
            <section className="mt-3">
              <h2 className="text-[13px] font-semibold text-ink-300 mb-2">
                באותו זמן בשנים קודמות
              </h2>
              <div className="-mx-3 px-3 flex gap-2.5 overflow-x-auto vision-chips pb-1">
                {memories.map(({ item, yearsAgo }) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openItem(item)}
                    className="shrink-0 w-56 text-right rounded-2xl p-3.5 border border-amber-500/25 hover:border-amber-500/50 transition-colors"
                    style={{
                      background:
                        'linear-gradient(160deg, rgba(245,158,11,0.10), rgba(245,158,11,0.02) 60%), var(--color-surface-card)',
                    }}
                  >
                    <div className="text-[11px] font-semibold text-amber-500">
                      {yearsAgo === 1 ? 'לפני שנה' : `לפני ${yearsAgo} שנים`}
                    </div>
                    <div className="text-[13px] font-semibold text-ink-100 mt-0.5 truncate">
                      {item.title}
                    </div>
                    <p className="text-[12px] text-ink-300 mt-1 leading-snug line-clamp-2">
                      {visionPreviewText(item.content, 120)}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {items.length === 0 ? (
            <p className="py-16 text-center text-sm text-ink-300">
              {q ? `לא נמצא "${query.trim()}" ביומן` : 'אין רשומות מהסוג הזה'}
            </p>
          ) : (
            years.map((y) => (
              <section key={y.year} id={yearAnchorId(y.year)} className="mt-6">
                <h2 className="text-[28px] font-bold text-ink-100 leading-none tabular-nums mb-3 px-0.5">
                  {y.year}
                </h2>

                {y.yearly && (
                  <div className="mb-4">
                    <YearlyHero item={y.yearly} query={q} onOpen={() => openItem(y.yearly as JournalItem)} />
                  </div>
                )}

                {y.months.map((m) => (
                  <div
                    key={m.key}
                    id={monthAnchorId(m.key)}
                    data-journal-month
                    data-year={m.year}
                    data-label={`${HEB_MONTHS[m.month]} ${m.year}`}
                    className="mb-5"
                  >
                    <div
                      className="sticky z-10 -mx-3 sm:-mx-4 px-3 sm:px-4 py-2 bg-surface-base/90 backdrop-blur-md flex items-baseline gap-2"
                      style={{ top: barH - 1 }}
                    >
                      <h3 className="text-[15px] font-semibold text-ink-100">
                        {HEB_MONTHS[m.month]}
                        <span className="mr-1.5 text-[12px] font-medium text-ink-300 tabular-nums">
                          {m.year}
                        </span>
                      </h3>
                      <span className="text-[11px] text-ink-500 tabular-nums">
                        · {m.items.length}
                      </span>
                    </div>

                    <div className={desktop ? 'grid grid-cols-2 gap-3 mt-1' : 'flex flex-col gap-2.5 mt-1'}>
                      {m.items.map((it) => (
                        <JournalCard
                          key={it.id}
                          item={it}
                          query={q}
                          onOpen={() => openItem(it)}
                          className={desktop && it.scope === 'monthly' ? 'col-span-2' : ''}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </section>
            ))
          )}

          <JournalScrubber
            topOffset={barH + 4}
            bottomOffset={NAV_CLEARANCE}
            revision={`${items.length}:${filter}:${q}:${barH}`}
          />
        </>
      )}

      <JournalReader
        items={items}
        index={readerIndex}
        onIndex={setReaderIndex}
        onClose={() => setReaderIndex(null)}
      />
      <JumpToDateSheet
        open={jumpOpen}
        years={allYears}
        onPickMonth={jumpToMonth}
        onPickYear={jumpToYear}
        onClose={() => setJumpOpen(false)}
      />
      <GoogleDocsSheet open={docsOpen} onClose={() => setDocsOpen(false)} />
    </div>
  );
}

function IconBtn({
  label,
  onClick,
  active,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors disabled:opacity-40 ${
        active ? 'bg-forest-700/20 text-forest-500' : 'text-ink-300 hover:text-ink-100 hover:bg-surface-raised'
      }`}
    >
      {children}
    </button>
  );
}

function EmptyJournal({ onWrite }: { onWrite: () => void }) {
  return (
    <div className="py-14 flex flex-col items-center text-center">
      <span className="w-16 h-16 rounded-2xl bg-forest-700/15 text-forest-500 flex items-center justify-center">
        <CalendarSearch size={28} strokeWidth={1.6} />
      </span>
      <h2 className="mt-4 text-[16px] font-semibold text-ink-100">היומן שלך עוד ריק</h2>
      <p className="mt-1.5 text-[13px] text-ink-300 max-w-[260px] leading-relaxed">
        כל חזון וכל כתיבה יומית שתכתוב יופיעו כאן — מסודרים לפי תאריך, כדי
        שתמיד תוכל לחזור אליהם.
      </p>
      <button
        type="button"
        onClick={onWrite}
        className="mt-5 h-10 px-5 rounded-full bg-forest-700 text-on-accent text-sm font-medium hover:bg-forest-600 transition-colors"
      >
        לכתוב חזון ראשון
      </button>
    </div>
  );
}
