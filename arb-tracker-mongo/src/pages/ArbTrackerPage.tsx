import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, ChevronDown, Loader2, Scale } from 'lucide-react';
import { Bone, TableSkeleton } from '../components/Skeleton';
import { SignOut } from '../components/SignOut';
import { dateTime, startText } from '../lib/times';
import { Dropdown } from '../components/Dropdown';
import { BookmakerLogo } from '../components/BookmakerLogo';
import { useNumParam, useParam } from '../lib/urlState';
import { fetchArbBooks, fetchArbs, type ArbRow, type ArbTracker } from '../lib/db';
import { brandById } from '../lib/markets';
import { marketIdLabel } from '../lib/marketLabel';
import { eventSlug } from '../lib/routing';
import { sportName } from '../lib/sportName';

/**
 * Where one of our own books is the top price.
 *
 * Each row is a selection Swiftbet or Mybet prices bigger than every other
 * book that prices the same market, line and side — the price someone
 * shopping the market would take from us. The biggest gaps lead.
 *
 * The answer comes whole for a time window and is narrowed here, so the
 * brand, kind and threshold toggles are instant.
 */

const BRANDS = [
  { key: 'all', label: 'All' },
  { key: 'swiftbet', label: 'Swiftbet' },
  { key: 'mybet', label: 'Mybet' },
];
const KINDS = [
  { key: 'all', label: 'All' },
  { key: 'market', label: 'Markets' },
  { key: 'prop', label: 'Props' },
];
// 168 is the whole week ahead: everything on the board.
const HOURS = [6, 12, 24, 48, 168];
/* How many other books must price the selection for it to count. */
const MIN_BOOKS = [1, 2, 3];
/* Percent our price is over the next best. */
const EDGES = [0, 1, 2, 5, 10];
/* The long alternate lines are where the gaps are widest and matter least. */
const PRICES = [
  { key: 0, label: 'Any price' },
  { key: 3, label: '≤ 3.00' },
  { key: 5, label: '≤ 5.00' },
  { key: 10, label: '≤ 10.00' },
];

/** Rows drawn at first, and added by each "Load more". */
const PAGE = 100;
/** The window asked for first, while a longer one is being worked out. */
const QUICK_HOURS = 12;

const CHIP = 'rounded-md px-2.5 py-1 text-xs font-medium transition';
const chip = (on: boolean, tone: 'sky' | 'plain' = 'plain') =>
  `${CHIP} ${on ? (tone === 'sky' ? 'bg-sky-500/15 text-sky-300' : 'bg-white/10 text-slate-100') : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'}`;

function Book({ id, size = 14 }: { id: string; size?: number }) {
  const brand = brandById(id);
  if (!brand) return <span className="text-slate-400">{id}</span>;
  return <BookmakerLogo brand={brand} size={size} />;
}


const px = (v: number | null) => (v == null ? '–' : v.toFixed(2));

/** "Player Points + Rebounds + Assists" reads long in a narrow column. */
const propLabel = (m: string) => m.replace(/^Player /, '').replace('Points', 'Pts').replace('Rebounds', 'Reb').replace('Assists', 'Ast');

function selectionText(r: ArbRow): string {
  if (r.kind === 'prop') return `${r.selection ?? ''} ${r.line ?? ''}`.trim();
  return r.selection ?? '–';
}

/**
 * Every book on one row's selection, best price first.
 *
 * Under the row rather than as columns across the table: no two selections
 * are priced by the same set of books, so a column a book would be mostly
 * gaps. Here each row lists just the books that have it.
 */
function BooksLine({ r }: { r: ArbRow }) {
  const [books, setBooks] = useState<{ book: string; price: number }[] | null>(r.all ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (r.all) return;
    let cancelled = false;
    fetchArbBooks(r)
      .then((b) => { if (!cancelled) setBooks(b); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [r]);
  return (
    <tr className="border-b border-surface-border/50 bg-white/[0.02]">
      <td />
      <td colSpan={8} className="px-3 pb-2.5 pt-1">
        {failed ? (
          <span className="text-xs text-slate-600">Could not load the other books.</span>
        ) : !books ? (
          // The books are on their way: stand-ins the size of the logo-and-price
          // pairs that replace them, so the row does not jump when they land.
          <span role="status" aria-label="Loading books" className="flex items-center gap-x-2.5">
            {Array.from({ length: Math.min(Math.max(r.books + 1, 2), 8) }, (_, i) => (
              <Bone key={i} className="h-5 w-14" />
            ))}
          </span>
        ) : books.length === 0 ? (
          <span className="text-xs text-slate-600">No other book has a price on this right now.</span>
        ) : (
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            {books.map((b) => {
              const ours = b.book === 'swiftbet' || b.book === 'mybet';
              return (
                <span
                  key={b.book}
                  className={`inline-flex items-center gap-1 rounded px-1 py-0.5 ${b.book === r.brand ? 'bg-sky-500/10' : ''}`}
                >
                  <Book id={b.book} size={12} />
                  <span className={`text-xs tabular-nums ${ours ? 'font-semibold text-sky-200' : 'text-slate-300'}`}>{px(b.price)}</span>
                </span>
              );
            })}
          </span>
        )}
      </td>
    </tr>
  );
}

function Row({ r }: { r: ArbRow }) {
  const tone = r.edge >= 5 ? 'text-emerald-300' : r.edge >= 2 ? 'text-emerald-400/80' : 'text-slate-300';
  const [open, setOpen] = useState(false);
  return (
    <>
    <tr className="border-b border-surface-border/50 hover:bg-white/[0.03]">
      <td className="whitespace-nowrap px-3 py-1.5 text-xs tabular-nums text-slate-500" title={dateTime(r.startsAt)}>{startText(r.startsAt)}</td>
      <td className="max-w-[18rem] px-3 py-1.5">
        <Link
          to={`/event/${eventSlug(r.event)}/${encodeURIComponent(r.fixtureId)}${r.kind === 'prop' ? '?tab=props' : ''}`}
          className="block truncate text-sm text-slate-200 hover:text-white"
          title={r.event}
        >
          {r.event}
        </Link>
        <span className="block truncate text-[11px] text-slate-600">{[sportName(r.sport), r.league].filter(Boolean).join(' · ')}</span>
      </td>
      <td className="whitespace-nowrap px-3 py-1.5 text-xs text-slate-400">
        {r.kind === 'prop' ? propLabel(r.market ?? '') : marketIdLabel(r.marketId)}
      </td>
      <td className="max-w-[16rem] truncate px-3 py-1.5 text-sm text-slate-200" title={selectionText(r)}>{selectionText(r)}</td>
      <td className="whitespace-nowrap px-3 py-1.5">
        <span className="flex items-center justify-end gap-2">
          <Book id={r.brand} />
          <b className="w-12 text-right text-sm tabular-nums text-sky-200">{px(r.price)}</b>
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-1.5">
        <span className="flex items-center justify-end gap-2">
          <Book id={r.bestBook} />
          <span className="w-12 text-right text-sm tabular-nums text-slate-300">{px(r.best)}</span>
        </span>
      </td>
      <td className={`whitespace-nowrap px-3 py-1.5 text-right text-sm font-semibold tabular-nums ${tone}`}>+{r.edge.toFixed(1)}%</td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right text-xs tabular-nums text-slate-500" title="The middle price across the other books">{px(r.median)}</td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          title={open ? 'Hide the books' : 'Show every book with a price on this'}
          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs tabular-nums transition hover:bg-white/5 hover:text-slate-200 ${open ? 'bg-white/10 text-slate-100' : 'text-slate-500'}`}
        >
          {r.books}
          <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </td>
    </tr>
    {open && <BooksLine r={r} />}
    </>
  );
}

/** A column heading that orders the list; the arrow shows on the one in use. */
function SortTh({ label, on, dir, right, onClick }: { label: string; on: boolean; dir: 'asc' | 'desc'; right?: boolean; onClick: () => void }) {
  const Arrow = dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className={`${TH} ${right ? 'text-right' : ''}`} aria-sort={on ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={onClick}
        title={`Sort by ${label.toLowerCase()}`}
        className={`inline-flex items-center gap-1 uppercase tracking-wide transition hover:text-slate-200 ${on ? 'text-emerald-300' : ''}`}
      >
        {/* Before the label on a right-aligned column, so the label stays over its figures. */}
        {right && <Arrow size={11} className={on ? '' : 'opacity-0'} />}
        {label}
        {!right && <Arrow size={11} className={on ? '' : 'opacity-0'} />}
      </button>
    </th>
  );
}

const TH = 'sticky top-0 z-10 bg-surface px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-slate-500';

export function ArbTrackerPage() {
  const [brand, setBrand] = useParam('brand', 'all');
  const [kind, setKind] = useParam('kind', 'all');
  const [sport, setSport] = useParam('sport', 'all');
  const [hours, setHours] = useNumParam('hours', 48);
  const [minEdge, setMinEdge] = useNumParam('edge', 0);
  const [minBooks, setMinBooks] = useNumParam('books', 1);
  const [maxPrice, setMaxPrice] = useNumParam('max', 0);
  // Which column orders the list: how far over (biggest first) unless chosen.
  const [sort, setSort] = useParam('sort', 'edge-desc');
  const [sortKey, sortDir] = sort.split('-') as ['edge' | 'start', 'asc' | 'desc'];
  // A first click on a column takes its natural order (soonest, or biggest); a second flips it.
  const sortBy = (key: 'edge' | 'start') =>
    setSort(sortKey === key ? `${key}-${sortDir === 'asc' ? 'desc' : 'asc'}` : key === 'start' ? 'start-asc' : 'edge-desc');

  const [data, setData] = useState<ArbTracker | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  // True while only the quick first answer is on screen.
  const [partial, setPartial] = useState(false);
  // Rows on the page: the first hundred, and a hundred more a press.
  const [shown, setShown] = useState(PAGE);

  // Refreshed each minute; `loading` only while there is nothing to show.
  useEffect(() => {
    let cancelled = false;
    setState((prev) => (prev === 'ready' ? prev : 'loading'));
    /*
     * The answer for a long window takes the server most of a minute when
     * nobody has asked lately. So the next twelve hours are asked for first —
     * a few seconds — and shown while the whole window is on its way; it
     * replaces them when it lands. `partial` says which is on screen.
     */
    let whole = false;
    const quick = hours > QUICK_HOURS;
    setPartial(quick);
    const load = () =>
      fetchArbs(hours)
        .then((d) => {
          if (cancelled) return;
          whole = true;
          setPartial(false);
          setData(d);
          setState('ready');
        })
        .catch((e) => {
          if (cancelled) return;
          setError(e instanceof Error ? e.message : 'could not load');
          setState('error');
        });
    /*
     * One after the other, not side by side. Asked for together, the two
     * answers were worked out at once on the same server and arrived together:
     * measured on the live page, the first rows took 32 seconds, exactly as
     * long as the whole window. The quick one alone is a fraction of that.
     */
    const first = quick
      ? fetchArbs(QUICK_HOURS)
          .then((d) => {
            if (cancelled || whole) return;
            setData(d);
            setState('ready');
          })
          .catch(() => {})
      : Promise.resolve();
    let id: ReturnType<typeof setInterval> | undefined;
    first.then(() => {
      if (cancelled) return;
      load();
      id = setInterval(load, 60_000);
    });
    return () => {
      cancelled = true;
      if (id) clearInterval(id);
    };
  }, [hours]);

  const scoped = useMemo(() => {
    let rows = data?.rows ?? [];
    if (brand !== 'all') rows = rows.filter((r) => r.brand === brand);
    if (kind !== 'all') rows = rows.filter((r) => r.kind === kind);
    return rows;
  }, [data, brand, kind]);

  const sports = useMemo(() => Array.from(new Set(scoped.map((r) => r.sport))).sort(), [scoped]);

  const visible = useMemo(() => {
    let rows = scoped.filter((r) => r.edge >= minEdge && r.books >= minBooks);
    if (sport !== 'all') rows = rows.filter((r) => r.sport === sport);
    if (maxPrice > 0) rows = rows.filter((r) => r.price <= maxPrice);
    const flip = sortDir === 'asc' ? 1 : -1;
    // Ties fall back to the other column, so games starting together list biggest first.
    return [...rows].sort((a, b) =>
      sortKey === 'start'
        ? flip * a.startsAt.localeCompare(b.startsAt) || b.edge - a.edge
        : flip * (a.edge - b.edge) || a.startsAt.localeCompare(b.startsAt));
  }, [scoped, sport, minEdge, maxPrice, minBooks, sortKey, sortDir]);

  // The foot of the list: scrolled into view, it draws the next hundred.
  const foot = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = foot.current;
    if (!el || visible.length <= shown) return;
    const io = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) setShown((n) => n + PAGE); },
      { rootMargin: '400px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible.length, shown]);

  // A change of filter starts the list from the top again.
  useEffect(() => { setShown(PAGE); }, [brand, kind, sport, hours, minEdge, maxPrice, minBooks, sort]);

  const count = (b: string) => (data?.rows ?? []).filter((r) => (b === 'all' || r.brand === b) && (kind === 'all' || r.kind === kind)).length;

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface text-slate-200">
      <header className="shrink-0 border-b border-surface-border bg-surface">
        <div className="flex flex-wrap items-center gap-3 px-4 py-2.5">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-slate-100">
              <Scale size={16} className="text-sky-400" />
              Arb Tracker
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              Where Swiftbet or Mybet is bigger than every other bookmaker on the same market, line and side
            </p>
          </div>
          {data && (
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
              <span><b className="tabular-nums text-slate-300">{data.counts.rows}</b> overs</span>
              <span title="Upcoming fixtures in the window that one of the brands is mapped to">
                <b className="tabular-nums text-slate-400">{data.counts.mapped}</b> of {data.counts.fixtures} fixtures priced by us
              </span>
              <span>as of {new Date(data.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
          )}
          <span className="ml-auto"><SignOut /></span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-surface-border/60 px-4 py-2">
          {BRANDS.map((b) => (
            <button key={b.key} type="button" onClick={() => setBrand(b.key)} className={chip(brand === b.key, 'sky')}>
              {b.label}
              {data && <span className="ml-1.5 tabular-nums opacity-60">{count(b.key)}</span>}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-surface-border" />
          {KINDS.map((k) => (
            <button key={k.key} type="button" onClick={() => setKind(k.key)} className={chip(kind === k.key)}>{k.label}</button>
          ))}
          <span className="mx-1 h-4 w-px bg-surface-border" />
          <span className="text-xs text-slate-600" title="Percent our price is over the best other book's">over by ≥</span>
          {EDGES.map((v) => (
            <button key={v} type="button" onClick={() => setMinEdge(v)} className={chip(minEdge === v)}>{v}%</button>
          ))}
          <span className="mx-1 h-4 w-px bg-surface-border" />
          {PRICES.map((p) => (
            <button key={p.key} type="button" onClick={() => setMaxPrice(p.key)} className={chip(maxPrice === p.key)}>{p.label}</button>
          ))}
          <span className="mx-1 h-4 w-px bg-surface-border" />
          <span className="text-xs text-slate-600" title="Other books pricing the same selection">books ≥</span>
          {MIN_BOOKS.map((v) => (
            <button key={v} type="button" onClick={() => setMinBooks(v)} className={chip(minBooks === v)}>{v}</button>
          ))}
          <span className="mx-1 h-4 w-px bg-surface-border" />
          <span className="text-xs text-slate-600">starting within</span>
          {HOURS.map((h) => (
            <button key={h} type="button" onClick={() => setHours(h)} className={chip(hours === h)}>{h === 168 ? '7d' : `${h}h`}</button>
          ))}
          <span className="mx-1 h-4 w-px bg-surface-border" />
          <Dropdown value={sport} onChange={setSport} label="Sport" active={sport !== 'all'}>
            <option value="all">All sports</option>
            {sports.map((s) => <option key={s} value={s}>{sportName(s)}</option>)}
          </Dropdown>
          <span className="ml-auto text-xs text-slate-600">
            {Math.min(shown, visible.length)} of {visible.length} shown
          </span>
        </div>
      </header>

      {state === 'loading' && !data && <TableSkeleton rows={14} lead="w-12" mid={2} nums={5} />}

      {state === 'error' && !data && (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-slate-500">
          {error ?? 'Could not load the arb tracker.'}
        </div>
      )}

      {data && (
        <div className="min-h-0 flex-1 overflow-auto">
          {visible.length === 0 && partial ? (
            <div className="flex h-full items-center justify-center gap-2 px-6 text-xs text-slate-500">
              <Loader2 size={14} className="animate-spin text-slate-400" />
              Nothing in the next {QUICK_HOURS} hours. Loading events further out…
            </div>
          ) : visible.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
              <p className="text-sm text-slate-400">Neither book is over the market on anything here.</p>
              <p className="max-w-md text-xs text-slate-600">Try a lower threshold, a longer window or any price.</p>
            </div>
          ) : (
            <>
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-surface-border">
                  <SortTh label="Starts" on={sortKey === 'start'} dir={sortDir} onClick={() => sortBy('start')} />
                  <th className={TH}>Event</th>
                  <th className={TH}>Market</th>
                  <th className={TH}>Selection</th>
                  <th className={`${TH} text-right`}>Ours</th>
                  <th className={`${TH} text-right`}>Best other</th>
                  <SortTh label="Over by" right on={sortKey === 'edge'} dir={sortDir} onClick={() => sortBy('edge')} />
                  <th className={`${TH} text-right`}>Median</th>
                  <th className={`${TH} text-right`}>Books</th>
                </tr>
              </thead>
              <tbody>
                {visible.slice(0, shown).map((r) => (
                  <Row key={`${r.fixtureId}|${r.brand}|${r.kind}|${r.marketId ?? r.market}|${r.selection}|${r.line ?? ''}`} r={r} />
                ))}
              </tbody>
            </table>
            {/*
              The foot of the list says what is still to come. More rows are
              drawn as it scrolls into view — nothing to press — and while the
              whole window is still being worked out it says so here, where
              the rows will arrive, with a spinner.
            */}
            {(visible.length > shown || partial) && (
              <div ref={foot} className="flex items-center justify-center gap-2 px-3 py-5 text-xs text-slate-500">
                <Loader2 size={14} className="animate-spin text-slate-400" />
                {visible.length > shown
                  ? `Loading more… ${visible.length - shown} to go`
                  : `Loading events more than ${QUICK_HOURS} hours away…`}
              </div>
            )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default ArbTrackerPage;
