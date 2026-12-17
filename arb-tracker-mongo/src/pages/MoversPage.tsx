import { useEffect, useMemo, useState } from 'react';
import { RowsSkeleton } from '../components/Skeleton';
import { useFlagParam, useNumParam, useParam } from '../lib/urlState';
import { SignOut } from '../components/SignOut';
import { Link } from 'react-router-dom';
import { ChevronDown, TrendingDown } from 'lucide-react';
import { fetchMovers, type Mover, type Movers } from '../lib/db';
import { BookmakerLogo } from '../components/BookmakerLogo';
import { brandById } from '../lib/markets';
import { eventSlug } from '../lib/routing';
import { marketIdLabel } from '../lib/marketLabel';

/** The brand record the logo wants, or just the id when we do not know it. */
function Book({ id, size = 14 }: { id: string; size?: number }) {
  const brand = brandById(id);
  if (!brand) return <span className="text-slate-400">{id}</span>;
  return <BookmakerLogo brand={brand} size={size} />;
}

/**
 * Head-to-head prices that have moved, and who has not moved with them.
 *
 * The board already answers "what is the best price". This answers the other
 * question: this market moved, is anyone still at the old number. So the move
 * leads each row, and the price still takeable is measured against both where
 * the market sits NOW and where it sat BEFORE — the second being the one that
 * says a book has not followed.
 *
 * Lagging rows come first because they are the actionable half.
 */

const WINDOWS = [
  { key: 'open', label: 'Since open' },
  { key: '6h', label: '6h' },
  { key: '3h', label: '3h' },
  { key: '1h', label: '1h' },
];

/* Percent of implied probability. 2 is a real move; 5 is enormous. */
const MOVES = [1, 2, 3, 5];

const CHIP = 'rounded-md px-2.5 py-1 text-xs font-medium transition';

/** Percent of implied probability, signed — never a percentage of the odds. */
function probText(v: number | null): string {
  if (v == null) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
}

/** Countdown-ish, matching the board's phrasing without its colour. */
function startsIn(iso: string): string {
  const m = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  if (!Number.isFinite(m)) return '';
  if (m < 0) return 'started';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${Math.floor(m / 1440)}d`;
}

const px = (v: number | null) => (v == null ? '–' : v.toFixed(2));

/** A move's colour: red where the price came in, green where it went out, grey where it barely moved. */
const moveTone = (v: number | null) =>
  v == null ? 'text-slate-600' : Math.abs(v) < 0.5 ? 'text-slate-500' : v < 0 ? 'text-rose-300' : 'text-emerald-300';

/**
 * Every book on a mover, on its own line under the row: the price, where it
 * was, how far that book itself moved and how old the price is. Best price
 * first. Laid out as the arb tracker lays out a row's books.
 */
function BooksLine({ m }: { m: Mover }) {
  const books = [...m.books].sort((a, b) => b.price - a.price);
  return (
    <tr className="border-b border-surface-border/50 bg-white/[0.02]">
      <td />
      <td colSpan={9} className="px-3 pb-2.5 pt-1">
        <span className="flex flex-wrap items-center gap-1.5">
          {books.map((b) => (
            <span
              key={b.book}
              title={`${b.then != null ? `from ${px(b.then)}, ` : ''}price ${b.ageMins}m old`}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 ${
                b.book === m.best.book ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-surface-border bg-surface'
              }`}
            >
              <Book id={b.book} size={13} />
              <span className="text-xs tabular-nums text-slate-200">{px(b.price)}</span>
              {b.then != null && <span className="text-[11px] tabular-nums text-slate-600">from {px(b.then)}</span>}
              <span className={`text-[11px] tabular-nums ${moveTone(b.movePct)}`}>{probText(b.movePct)}</span>
              <span className="text-[11px] tabular-nums text-slate-600">{b.ageMins}m</span>
            </span>
          ))}
        </span>
      </td>
    </tr>
  );
}

function Row({ m }: { m: Mover }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <tr className={`border-b border-surface-border/50 hover:bg-white/[0.03] ${m.lagging ? 'bg-emerald-500/[0.04]' : ''}`}>
        <td className="whitespace-nowrap px-3 py-1.5 text-xs tabular-nums text-slate-500">{startsIn(m.startsAt)}</td>
        <td className="max-w-[18rem] px-3 py-1.5">
          <Link
            to={`/event/${eventSlug(m.name)}/${encodeURIComponent(m.fixtureId)}`}
            className="block truncate text-sm text-slate-200 hover:text-white"
            title={m.name}
          >
            {m.name}
          </Link>
          <span className="block truncate text-[11px] text-slate-600">{[m.sport, m.league].filter(Boolean).join(' · ')}</span>
        </td>
        <td className="whitespace-nowrap px-3 py-1.5 text-xs text-slate-400">{marketIdLabel(m.market)}</td>
        <td className="max-w-[16rem] truncate px-3 py-1.5 text-sm text-slate-200" title={m.selection}>
          {m.selection}
          {m.lagging && (
            <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-300">
              not followed
            </span>
          )}
        </td>
        <td className="whitespace-nowrap px-3 py-1.5 text-right text-xs tabular-nums text-slate-500">
          {px(m.then)} <span className="text-slate-600">→</span> <span className="text-sm text-slate-200">{px(m.now)}</span>
        </td>
        <td className="whitespace-nowrap px-3 py-1.5 text-right text-sm font-semibold tabular-nums text-rose-300">{probText(m.movePct)}</td>
        <td className="whitespace-nowrap px-3 py-1.5">
          <span className="flex items-center justify-end gap-2">
            <Book id={m.best.book} />
            <b className="w-12 text-right text-sm tabular-nums text-slate-100">{px(m.best.price)}</b>
          </span>
        </td>
        <td className="whitespace-nowrap px-3 py-1.5 text-right text-xs tabular-nums text-slate-500">{probText(m.bestVsNowPct)}</td>
        <td className={`whitespace-nowrap px-3 py-1.5 text-right text-xs tabular-nums ${m.lagging ? 'font-semibold text-emerald-300' : 'text-slate-500'}`}>
          {probText(m.bestVsThenPct)}
        </td>
        <td className="whitespace-nowrap px-3 py-1.5 text-right">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            title={open ? 'Hide the books' : 'Show every book and how far each has moved'}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs tabular-nums transition hover:bg-white/5 hover:text-slate-200 ${open ? 'bg-white/10 text-slate-100' : 'text-slate-500'}`}
          >
            {m.books.length}
            <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </td>
      </tr>
      {open && <BooksLine m={m} />}
    </>
  );
}

const TH = 'sticky top-0 z-10 bg-surface px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-slate-500';

export function MoversPage() {
  const [data, setData] = useState<Movers | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [win, setWin] = useParam('window', 'open');
  const [minMove, setMinMove] = useNumParam('move', 2);
  const [sport, setSport] = useParam('sport', 'all');
  const [onlyLagging, setOnlyLagging] = useFlagParam('lagging', false);

  /*
   * Refreshed on a timer, which it was not.
   *
   * This page fetched once on mount and on a filter change, and never again —
   * so a price that moved after you opened it did not appear until you
   * reloaded. On a page whose entire subject is movement that is the one thing
   * it had to do. Measured per book, the newest price we hold is a median 3
   * minutes old at Pinnacle and 7 to 30 at the others, so a minute is faster
   * than the data and there is nothing to gain by going below it.
   *
   * `loading` only while there is nothing to show. A poll that flipped the
   * state back would replace a readable page with a skeleton every minute.
   */
  useEffect(() => {
    let cancelled = false;
    setState((prev) => (prev === 'ready' ? prev : 'loading'));
    const load = () =>
      fetchMovers({ window: win, minMove })
        .then((d) => {
          if (cancelled) return;
          setData(d);
          setState('ready');
        })
        .catch((e) => {
          if (cancelled) return;
          setError(e instanceof Error ? e.message : 'could not load');
          setState('error');
        });
    load();
    const id = setInterval(load, 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [win, minMove]);

  const sports = useMemo(
    () => Array.from(new Set((data?.movers ?? []).map((m) => m.sport))).sort(),
    [data],
  );

  const visible = useMemo(() => {
    let rows = data?.movers ?? [];
    if (sport !== 'all') rows = rows.filter((m) => m.sport === sport);
    if (onlyLagging) rows = rows.filter((m) => m.lagging);
    return rows;
  }, [data, sport, onlyLagging]);

  const c = data?.counts;

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface text-slate-200">
      <header className="shrink-0 border-b border-surface-border bg-surface">
        <div className="flex flex-wrap items-center gap-3 px-4 py-2.5">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-slate-100">
              <TrendingDown size={16} className="text-emerald-400" />
              Movers
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              Head-to-head markets that have come in, and who has not followed —
              measured as a change in implied probability
            </p>
          </div>

          {c && (
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
              <span>
                <b className="text-slate-300 tabular-nums">{c.movers}</b> movers
              </span>
              <span>
                <b className="text-emerald-300 tabular-nums">{c.lagging}</b> not followed
              </span>
              <span title="Markets with enough live books publishing a price at this window to be judged">
                <b className="text-slate-400 tabular-nums">{c.comparable}</b> of {c.markets}{' '}
                comparable
              </span>
              <span
                title={`Prices untouched for over ${data?.thresholds.freshMins}m are ignored entirely — a book whose capture has frozen keeps its last number, and that number is often the biggest on the row.`}
              >
                <b className="text-slate-400 tabular-nums">{c.staleRowsIgnored}</b> stale ignored
              </span>
            </div>
          )}
          <span className="ml-auto">
            <SignOut />
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-surface-border/60 px-4 py-2">
          {WINDOWS.map((w) => (
            <button
              key={w.key}
              type="button"
              onClick={() => setWin(w.key)}
              className={`${CHIP} ${
                win === w.key
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'
              }`}
            >
              {w.label}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-surface-border" />
          <span className="text-xs text-slate-600" title="Change in implied probability: (1/before − 1/now) × 100">
            move ≥
          </span>
          {MOVES.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setMinMove(v)}
              className={`${CHIP} ${
                minMove === v
                  ? 'bg-white/10 text-slate-100'
                  : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'
              }`}
            >
              {v}%
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-surface-border" />
          <button
            type="button"
            onClick={() => setOnlyLagging(!onlyLagging)}
            className={`${CHIP} ${
              onlyLagging
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'
            }`}
          >
            Not followed only
          </button>
          <span className="mx-1 h-4 w-px bg-surface-border" />
          <span className="relative inline-flex items-center">
            <select
              value={sport}
              onChange={(e) => setSport(e.target.value)}
              aria-label="Sport"
              className="cursor-pointer appearance-none rounded-md border border-surface-border bg-surface py-1.5 pl-3 pr-8 text-xs text-slate-300 outline-none transition hover:border-slate-600 focus:border-emerald-500/60"
            >
              <option value="all" className="bg-surface-raised text-slate-100">All sports</option>
              {sports.map((s) => (
                <option key={s} value={s} className="bg-surface-raised text-slate-100">{s}</option>
              ))}
            </select>
            <ChevronDown size={13} className="pointer-events-none absolute right-2.5 text-slate-500" />
          </span>
          <span className="ml-auto text-xs text-slate-600">{visible.length} shown</span>
        </div>
      </header>

      {state === 'loading' && !data && <RowsSkeleton rows={11} lead="w-16" />}

      {state === 'error' && (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-slate-500">
          {error ?? 'Could not load movers.'}
        </div>
      )}

      {state === 'ready' && (
        <div className="min-h-0 flex-1 overflow-auto">
          {visible.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
              <p className="text-sm text-slate-400">Nothing has moved that far.</p>
              <p className="max-w-md text-xs text-slate-600">
                {win !== 'open'
                  ? `Few books publish a ${win} price — ${c?.comparable ?? 0} of ${c?.markets ?? 0} markets could be judged at this window. "Since open" is the only rung the surface fills in reliably.`
                  : 'Try a smaller move threshold.'}
              </p>
            </div>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-surface-border">
                  <th className={TH}>Starts</th>
                  <th className={TH}>Event</th>
                  <th className={TH}>Market</th>
                  <th className={TH}>Selection</th>
                  <th className={`${TH} text-right`} title="The middle price across the books, before and now">Before → now</th>
                  <th className={`${TH} text-right`} title="Change in implied probability: (1/before − 1/now) × 100">Move</th>
                  <th className={`${TH} text-right`}>Best now</th>
                  <th className={`${TH} text-right`} title="Probability the best price gives away against the market now">vs now</th>
                  <th className={`${TH} text-right`} title="And against where the market sat before the move: the number that says a book has not followed">vs before</th>
                  <th className={`${TH} text-right`}>Books</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((m) => <Row key={`${m.fixtureId}|${m.market}|${m.selection}`} m={m} />)}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

export default MoversPage;
