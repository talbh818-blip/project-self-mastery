// ============================================================================
// Journal screen ("יומן") — everything you ever wrote, in one place.
// ----------------------------------------------------------------------------
// Yearly / monthly / weekly visions + the daily journaling, as ONE timeline,
// newest first — a Google-Photos timeline filled with Google-Keep notes:
//
//   • Sticky top bar — title + count, search, "jump to date", Google Docs
//     backup, and a "show me…" dropdown (הכל / מועדפים / יומי · journaling /
//     שבועי / חודשי / שנתי).
//   • "באותו זמן בשנים קודמות" — what you wrote around today's date in earlier
//     years (a quiet memories strip, only when there is any).
//   • Year → month sections (Photos). The yearly vision is a hero at the top
//     of its year, the monthly vision opens its month, and the weeks + days
//     fill a balanced masonry wall of note cards (Keep) — photo covers, a
//     soft tint per kind, a star for favourites.
//   • A scrubber hugging the column's right edge: years always visible, a tick
//     per month, a clear green handle.
//   • Tap a card → the reader: big side arrows with a sliding transition,
//     favourite, and "ערוך".
//
// Writing happens in "חזון"; this is where you come back to it. The Google
// Docs mirror (features/journal/gdocs.ts) keeps a copy in the user's Drive.
// ============================================================================
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarSearch, History, Plus, Redo2, Search, Undo2, X } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useVisionLayoutPref } from '../features/vision/useVisionLayoutPref';
import { CompassLoader } from '../components/CompassLoader';
import {
  deleteJournalEntry,
  fetchJournalRows,
  getCachedJournal,
  setJournalFavorite,
} from '../features/journal/queries';
import { runJournalOp, type JournalOp } from '../features/journal/undo';
import {
  fullTitle,
  groupJournal,
  HEB_MONTHS,
  monthAnchorId,
  toJournalItems,
  yearAnchorId,
  type JournalItem,
  type JournalRow,
} from '../features/journal/timeline';
import { JournalCard, kindTint, YearlyHero } from '../features/journal/JournalCard';
import { JournalScrubber } from '../features/journal/JournalScrubber';
import { JournalReader } from '../features/journal/JournalReader';
import { JumpToDateSheet } from '../features/journal/JumpToDateSheet';
import { DocsGlyph, GoogleDocsSheet } from '../features/journal/GoogleDocsSheet';
import { JournalFilterMenu, type JournalFilter } from '../features/journal/JournalFilterMenu';
import { AddWritingSheet, type WritingChange } from '../features/journal/AddWritingSheet';
import { HistorySheet } from '../features/journal/HistorySheet';
import type { VisionScope } from '../features/vision/period';
import { useGoogleDocs } from '../features/journal/gdocs';
import { visionPreviewText } from '../features/vision/content';
import { pageScroller } from '../features/journal/pageScroll';

/** Top-bar icon size (px). */
const ICON = 25;

/** Bottom nav height (+ a hair) — where the scrubber rail stops. */
const NAV_CLEARANCE = 78;

/** Columns for the note wall, from the column's own width. */
function useColumnCount(ref: React.RefObject<HTMLElement | null>): number {
  const [n, setN] = useState(2);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const w = el.getBoundingClientRect().width;
      setN(w >= 880 ? 3 : w >= 300 ? 2 : 1);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return n;
}

/** Google-Photos-style grid: equal tiles, `cols` per row, one fixed height
 *  (the yearly vision spans two tiles). Wider tiles get a bit more height. */
function tileGrid(cols: number): React.CSSProperties {
  return {
    gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
    gridAutoRows: cols >= 3 ? '250px' : '232px',
  };
}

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

  const [filter, setFilter] = useState<JournalFilter>('all');
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  const [readerIndex, setReaderIndex] = useState<number | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  /** After "הוסף כתיבה" saves: open that entry once it's in the list. */
  const [openAfterLoad, setOpenAfterLoad] = useState<string | null>(null);

  const gdocs = useGoogleDocs();
  const columnRef = useRef<HTMLDivElement>(null);
  const cols = useColumnCount(columnRef);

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

  // ── Favourites (optimistic) ─────────────────────────────────────────────
  const toggleFavorite = useCallback(
    (it: JournalItem) => {
      if (!uid) return;
      const next = !it.favorite;
      const flip = (v: boolean) =>
        setRows((rs) =>
          rs.map((r) =>
            r.scope === it.scope && r.period_key === it.periodKey ? { ...r, is_favorite: v } : r,
          ),
        );
      flip(next);
      const title = fullTitle(it);
      setJournalFavorite(uid, it.scope, it.periodKey, next, title)
        .then(() =>
          remember({
            t: 'favorite',
            scope: it.scope,
            periodKey: it.periodKey,
            title,
            label: next ? 'סימון ⭐' : 'הסרת ⭐',
            value: !next,
          }),
        )
        .catch((err) => {
          console.error('[journal] favourite failed', err);
          flip(!next);
        });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [uid],
  );

  // ── Toast (with "בטל" right after a delete) ─────────────────────────────
  const [toast, setToast] = useState<{ text: string; undo?: JournalOp } | null>(null);
  const toastTimer = useRef<number | null>(null);
  const showToast = (t: { text: string; undo?: JournalOp }) => {
    setToast(t);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), t.undo ? 8000 : 3500);
  };
  useEffect(
    () => () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  const deleteItem = (it: JournalItem) => {
    if (!uid) return;
    setReaderIndex(null);
    const before = rows;
    setRows((rs) => rs.filter((r) => !(r.scope === it.scope && r.period_key === it.periodKey)));
    const title = fullTitle(it);
    deleteJournalEntry(uid, it.scope, it.periodKey, title)
      .then((res) => {
        const op: JournalOp | undefined = res
          ? {
              t: 'restore',
              scope: it.scope,
              periodKey: it.periodKey,
              title,
              label: 'מחיקה',
              row: res.row,
              activityId: res.activityId,
            }
          : undefined;
        if (op) remember(op);
        showToast({ text: 'הרשומה נמחקה — אפשר לשחזר גם מ״היסטוריה״', undo: op });
      })
      .catch((err) => {
        console.error('[journal] delete failed', err);
        setRows(before);
        showToast({ text: 'המחיקה נכשלה — נסה שוב' });
      });
  };

  const reloadRows = () =>
    uid ? fetchJournalRows(uid).then(setRows) : Promise.resolve();

  // ── אחורה / קדימה (undo / redo) — what was done here this visit ─────────
  const [undoStack, setUndoStack] = useState<JournalOp[]>([]);
  const [redoStack, setRedoStack] = useState<JournalOp[]>([]);
  const [stepBusy, setStepBusy] = useState(false);
  function remember(op: JournalOp) {
    setUndoStack((s) => [...s.slice(-49), op]);
    setRedoStack([]);
  }
  /** Undo (or redo) the latest action — or `pick`, e.g. the toast's "בטל". */
  const step = async (dir: 'undo' | 'redo', pick?: JournalOp) => {
    if (!uid || stepBusy) return;
    const from = dir === 'undo' ? undoStack : redoStack;
    const op = pick ?? from[from.length - 1];
    if (!op || !from.includes(op)) return;
    setStepBusy(true);
    setToast(null);
    setReaderIndex(null);
    try {
      const inverse = await runJournalOp(uid, op);
      const drop = (s: JournalOp[]) => s.filter((x) => x !== op);
      const add = (s: JournalOp[]) => (inverse ? [...s, inverse] : s);
      if (dir === 'undo') {
        setUndoStack(drop);
        setRedoStack(add);
      } else {
        setRedoStack(drop);
        setUndoStack(add);
      }
      await reloadRows();
      showToast({ text: `${dir === 'undo' ? 'בוטל' : 'בוצע שוב'}: ${op.label}` });
    } catch (err) {
      console.error('[journal] undo/redo failed', err);
      showToast({ text: dir === 'undo' ? 'הביטול נכשל — נסה שוב' : 'הפעולה נכשלה — נסה שוב' });
    } finally {
      setStepBusy(false);
    }
  };

  // ── Derived timeline ────────────────────────────────────────────────────
  const allItems = useMemo(() => toJournalItems(rows), [rows]);

  const counts = useMemo(() => {
    const c: Record<JournalFilter, number> = {
      all: allItems.length,
      favorites: 0,
      daily: 0,
      weekly: 0,
      monthly: 0,
      yearly: 0,
    };
    for (const it of allItems) {
      c[it.scope]++;
      if (it.favorite) c.favorites++;
    }
    return c;
  }, [allItems]);

  const q = query.trim().toLowerCase();
  const items = useMemo(() => {
    const words = q.split(/\s+/).filter(Boolean);
    return allItems.filter(
      (it) =>
        (filter === 'all' || (filter === 'favorites' ? it.favorite : it.scope === filter)) &&
        words.every((w) => it.searchText.includes(w)),
    );
  }, [allItems, filter, q]);

  const years = useMemo(() => groupJournal(items), [items]);
  const indexById = useMemo(() => new Map(items.map((it, i) => [it.id, i])), [items]);
  const openItem = (it: JournalItem) => setReaderIndex(indexById.get(it.id) ?? null);

  // A freshly added entry → reload, show everything, open it in the reader.
  const onWritingSaved = (
    scope: VisionScope,
    periodKey: string,
    change: WritingChange,
    keepOpen: boolean,
  ) => {
    // "אחורה" = remove a new entry, or put back the text it was added to.
    remember(
      change.before == null
        ? { t: 'delete', scope, periodKey, title: change.title, label: 'הוספת כתיבה' }
        : {
            t: 'content',
            scope,
            periodKey,
            title: change.title,
            label: 'הוספת כתיבה',
            content: change.before,
            inverse: change.after,
          },
    );
    // "שמור והבא" → the sheet stays open for the next entry; just refresh.
    if (!keepOpen) {
      setAddOpen(false);
      setFilter('all');
      setQuery('');
      setSearchOpen(false);
      setOpenAfterLoad(`${scope}:${periodKey}`);
    }
    if (uid) {
      fetchJournalRows(uid)
        .then(setRows)
        .catch((err) => console.error('[journal] reload failed', err));
    }
  };
  useEffect(() => {
    if (!openAfterLoad) return;
    const i = indexById.get(openAfterLoad);
    if (i === undefined) return;
    setOpenAfterLoad(null);
    setReaderIndex(i);
  }, [openAfterLoad, indexById]);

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

  const showEverything = (then: () => void) => {
    if (filter !== 'all' || q) {
      setFilter('all');
      setQuery('');
      setSearchOpen(false);
      window.setTimeout(then, 60);
    } else {
      then();
    }
  };
  const jumpToMonth = (key: string) => {
    setJumpOpen(false);
    showEverything(() => scrollToId(monthAnchorId(key)));
  };
  const jumpToYear = (year: number) => {
    setJumpOpen(false);
    showEverything(() => scrollToId(yearAnchorId(year)));
  };

  const allYears = useMemo(() => groupJournal(allItems), [allItems]);
  const firstItem = allItems[allItems.length - 1];
  const sinceLabel = firstItem
    ? firstItem.scope === 'yearly'
      ? String(firstItem.year)
      : `${HEB_MONTHS[firstItem.month]} ${firstItem.year}`
    : null;

  const container = desktop ? 'max-w-5xl' : 'max-w-md';

  return (
    <div ref={columnRef} className={`${container} mx-auto -mt-5`}>
      {/* ── Sticky top bar ─────────────────────────────────────────────── */}
      <div
        ref={barRef}
        className="sticky top-0 z-20 -mx-3 sm:-mx-4 px-3 sm:px-4 pt-4 pb-3 bg-surface-base/90 backdrop-blur-md"
      >
        <div className="flex items-center gap-0.5 sm:gap-1">
          <div className="flex-1 min-w-0">
            <h1 className="text-[28px] font-bold text-ink-100 leading-tight">יומן</h1>
            <p className="text-[13.5px] text-ink-300 mt-0.5 min-h-5">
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
            <Search size={ICON} />
          </IconBtn>
          <IconBtn label="קפוץ לתאריך" onClick={() => setJumpOpen(true)} disabled={allItems.length === 0}>
            <CalendarSearch size={ICON} />
          </IconBtn>
          <IconBtn label="היסטוריה" onClick={() => setHistoryOpen(true)}>
            <History size={ICON} />
          </IconBtn>
          {/* RTL: "back" points right and sits to the right of "forward". */}
          <IconBtn
            label={undoStack.length ? `אחורה — בטל: ${undoStack[undoStack.length - 1].label}` : 'אחורה (אין מה לבטל)'}
            onClick={() => void step('undo')}
            disabled={!undoStack.length || stepBusy}
          >
            <Undo2 size={ICON} className="-scale-x-100" />
          </IconBtn>
          <IconBtn
            label={redoStack.length ? `קדימה — בצע שוב: ${redoStack[redoStack.length - 1].label}` : 'קדימה (אין מה לבצע שוב)'}
            onClick={() => void step('redo')}
            disabled={!redoStack.length || stepBusy}
          >
            <Redo2 size={ICON} className="-scale-x-100" />
          </IconBtn>
          <button
            type="button"
            onClick={() => setDocsOpen(true)}
            aria-label="גיבוי ל-Google Docs"
            title="גיבוי ל-Google Docs"
            className="relative w-11 h-11 sm:w-12 sm:h-12 shrink-0 rounded-full flex items-center justify-center hover:bg-surface-raised transition-colors"
          >
            <DocsGlyph size={ICON + 3} />
            {gdocs.status?.connected && (
              <span className="absolute bottom-1.5 left-1.5 w-3 h-3 rounded-full bg-forest-500 ring-2 ring-surface-base" />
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
              className="w-full h-11 rounded-2xl bg-surface-card border border-surface-border pr-10 pl-10 text-[15px] text-ink-100 placeholder:text-ink-500 focus:outline-none focus:border-forest-700/60"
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

        <div className="mt-2.5 flex items-center gap-2">
          {allItems.length > 0 && (
            <JournalFilterMenu
              value={filter}
              counts={counts}
              onChange={(f) => {
                setFilter(f);
                pageScroller().scrollTo({ top: 0 });
              }}
            />
          )}
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            aria-label="כתיבה חדשה"
            className="group mr-auto h-11 pr-4 pl-5 rounded-2xl bg-forest-700 text-on-accent text-[16px] font-bold tracking-tight flex items-center gap-1.5 shadow-md shadow-forest-900/25 ring-1 ring-inset ring-white/10 hover:bg-forest-600 hover:shadow-lg hover:-translate-y-px active:translate-y-0 transition-all"
          >
            <Plus
              size={20}
              strokeWidth={2.8}
              className="transition-transform duration-300 group-hover:rotate-90"
            />
            כתיבה
          </button>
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
              <h2 className="text-[15px] font-semibold text-ink-300 mb-2">
                באותו זמן בשנים קודמות
              </h2>
              <div className="-mx-3 px-3 flex gap-2.5 overflow-x-auto vision-chips pb-1">
                {memories.map(({ item, yearsAgo }) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openItem(item)}
                    className="shrink-0 w-64 text-right rounded-2xl p-4 border border-amber-500/25 hover:border-amber-500/50 transition-colors"
                    style={{ background: kindTint('monthly', 0.05) }}
                  >
                    <div className="text-[13px] font-semibold text-amber-500">
                      {yearsAgo === 1 ? 'לפני שנה' : `לפני ${yearsAgo} שנים`}
                    </div>
                    <div className="text-[15.5px] font-semibold text-ink-100 mt-0.5 truncate">
                      {item.title}
                    </div>
                    <p className="text-[14px] text-ink-100/80 mt-1 leading-snug line-clamp-2">
                      {visionPreviewText(item.content, 120)}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {items.length === 0 ? (
            <p className="py-16 text-center text-sm text-ink-300">
              {q
                ? `לא נמצא "${query.trim()}" ביומן`
                : filter === 'favorites'
                  ? 'עוד אין מועדפים — סמן ⭐ על רשומה כדי שתופיע כאן'
                  : 'אין רשומות מהסוג הזה'}
            </p>
          ) : (
            years.map((y) => (
              <section key={y.year} id={yearAnchorId(y.year)} className="mt-6">
                <h2 className="text-[34px] font-bold text-ink-100 leading-none tabular-nums mb-3 px-0.5">
                  {y.year}
                </h2>

                {y.yearly && (
                  <div className="mb-5 grid gap-3" style={tileGrid(cols)}>
                    <YearlyHero
                      item={y.yearly}
                      query={q}
                      onOpen={() => openItem(y.yearly as JournalItem)}
                      onToggleFavorite={() => toggleFavorite(y.yearly as JournalItem)}
                      className={cols >= 2 ? 'col-span-2' : ''}
                    />
                  </div>
                )}

                {y.months.map((m) => {
                  // The monthly vision is just the first tile of its month.
                  const tiles = [
                    ...m.items.filter((it) => it.scope === 'monthly'),
                    ...m.items.filter((it) => it.scope !== 'monthly'),
                  ];
                  return (
                    <div
                      key={m.key}
                      id={monthAnchorId(m.key)}
                      data-journal-month
                      data-year={m.year}
                      data-month={m.month}
                      data-label={`${HEB_MONTHS[m.month]} ${m.year}`}
                      className="mb-6"
                    >
                      <div
                        className="sticky z-10 -mx-3 sm:-mx-4 px-3 sm:px-4 py-2 bg-surface-base/90 backdrop-blur-md flex items-baseline gap-2"
                        style={{ top: barH - 1 }}
                      >
                        <h3 className="text-[19px] font-semibold text-ink-100">
                          {HEB_MONTHS[m.month]}
                          <span className="mr-1.5 text-[14px] font-medium text-ink-300 tabular-nums">
                            {m.year}
                          </span>
                        </h3>
                        <span className="text-[13px] text-ink-300 tabular-nums">· {m.items.length}</span>
                      </div>

                      <div className="mt-1 grid gap-3" style={tileGrid(cols)}>
                        {tiles.map((it) => (
                          <JournalCard
                            key={it.id}
                            item={it}
                            query={q}
                            onOpen={() => openItem(it)}
                            onToggleFavorite={() => toggleFavorite(it)}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </section>
            ))
          )}

          <JournalScrubber
            anchorRef={columnRef}
            topOffset={barH + 4}
            bottomOffset={NAV_CLEARANCE}
            revision={`${items.length}:${filter}:${q}:${barH}:${cols}`}
          />
        </>
      )}

      <JournalReader
        items={items}
        index={readerIndex}
        onIndex={setReaderIndex}
        onClose={() => {
          setReaderIndex(null);
          // The popup edits in place; its last save flushes as it closes —
          // refresh the cards once that's had a moment to land.
          window.setTimeout(() => void reloadRows().catch(() => {}), 1200);
        }}
        onToggleFavorite={toggleFavorite}
        onDelete={deleteItem}
      />
      {toast && (
        <div
          role="status"
          className="fixed z-[60] bottom-24 left-1/2 -translate-x-1/2 flex items-center gap-4 rounded-full bg-ink-100 text-surface-base pl-2 pr-5 h-12 shadow-2xl animate-modal-rise-in"
        >
          <span className="text-[14px] font-medium whitespace-nowrap">{toast.text}</span>
          {toast.undo ? (
            <button
              type="button"
              onClick={() => void step('undo', toast.undo)}
              className="h-9 px-4 rounded-full text-[14px] font-bold underline underline-offset-4 hover:bg-black/10 transition-colors"
            >
              בטל
            </button>
          ) : (
            <span className="w-1" />
          )}
        </div>
      )}
      <JumpToDateSheet
        open={jumpOpen}
        years={allYears}
        onPickMonth={jumpToMonth}
        onPickYear={jumpToYear}
        onClose={() => setJumpOpen(false)}
      />
      <GoogleDocsSheet open={docsOpen} onClose={() => setDocsOpen(false)} />
      {uid && (
        <HistorySheet
          open={historyOpen}
          uid={uid}
          onClose={() => setHistoryOpen(false)}
          onRestored={(outcome, scope, periodKey, title) => {
            // A clean restore can be taken back with "אחורה" (= delete again).
            if (outcome === 'restored') {
              remember({ t: 'delete', scope, periodKey, title, label: 'שחזור' });
            }
            void reloadRows();
            showToast({
              text:
                outcome === 'merged'
                  ? 'שוחזר — נוסף לסוף הכתיבה שכבר יש באותו תאריך'
                  : 'הרשומה שוחזרה',
            });
          }}
          onOpenEntry={(scope, periodKey) => {
            setHistoryOpen(false);
            setFilter('all');
            setQuery('');
            setSearchOpen(false);
            setOpenAfterLoad(`${scope}:${periodKey}`);
          }}
        />
      )}
      {uid && (
        <AddWritingSheet
          open={addOpen}
          uid={uid}
          rows={rows}
          onClose={() => setAddOpen(false)}
          onSaved={onWritingSaved}
        />
      )}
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
      className={`w-11 h-11 sm:w-12 sm:h-12 shrink-0 rounded-full flex items-center justify-center transition-colors disabled:opacity-30 disabled:pointer-events-none ${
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
      <span
        className="w-16 h-16 rounded-2xl text-forest-500 flex items-center justify-center"
        style={{ background: kindTint('daily', 0.12) }}
      >
        <CalendarSearch size={28} strokeWidth={1.6} />
      </span>
      <h2 className="mt-4 text-[18px] font-semibold text-ink-100">היומן שלך עוד ריק</h2>
      <p className="mt-1.5 text-[15px] text-ink-300 max-w-[300px] leading-relaxed">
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
