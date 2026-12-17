import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Hourglass, Loader2, TrendingDown } from 'lucide-react';
import { BetsTableSkeleton } from '../components/Skeleton';
import { SignOut } from '../components/SignOut';
import { Dropdown } from '../components/Dropdown';
import { useParam } from '../lib/urlState';
import { fetchPending, type Pending, type PendingBet } from '../lib/db';
import { BookmakerLogo } from '../components/BookmakerLogo';
import { IdChip } from '../components/IdChip';
import { TagChip } from '../components/TagChip';
import { brandById, BOOKMAKERS } from '../lib/markets';
import { BRAND_LABEL, BRAND_TONE } from '../lib/brands';
import { marketLabel } from '../lib/marketLabel';
import { eventSlug } from '../lib/routing';

/**
 * Bets still live, and what the market has done to them since.
 *
 * The ticker's question is "what is being backed". This one's is "what are we
 * holding, and is it still a price we would offer" — so the subject of every
 * row is the pair of numbers at its centre: what the customer took, and what we
 * show on the same selection now.
 *
 * A FIRMER is the second number being shorter than the first. That is the
 * market agreeing with the customer, and it is the only thing on this page that
 * is actionable while the bet is still open.
 *
 * Admin only, gated on the server as well — see ADMIN_ONLY in routes.mjs. A
 * hidden link is not a restriction.
 */

const fmt = (n: number | null | undefined) => (n != null ? n.toFixed(2) : '–');

const money = (n: number | null | undefined) =>
  n == null
    ? '–'
    : `$${n.toLocaleString(undefined, {
        minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
        maximumFractionDigits: 2,
      })}`;

const time = (v: string | null) =>
  v ? new Date(v).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–';

/**
 * How long until the event starts, or how long since.
 *
 * On a page of open bets the absolute kick-off matters less than the distance
 * to it: a firmer on a game starting in nine minutes is a different problem
 * from the same firmer on one three days out, because only one of them can
 * still be traded out of. "Started" rather than a negative, because a bet open
 * on a game already under way is its own thing — see the Late Bets page.
 */
function untilStart(v: string | null): string {
  if (!v) return '';
  const ms = new Date(v).getTime() - Date.now();
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) {
    const mins = Math.round(-ms / 60_000);
    return mins < 60 ? `started ${mins}m ago` : `started ${Math.floor(mins / 60)}h ago`;
  }
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `in ${mins}m`;
  if (mins < 1440) return `in ${Math.floor(mins / 60)}h ${mins % 60}m`;
  return `in ${Math.floor(mins / 1440)}d`;
}

const SUB = 'text-xs text-slate-500';

/**
 * Signed percent of implied probability, as the movers page writes it.
 *
 * Negative is a firmer, and firmers are the bad news on this page, so they take
 * the warning colour. Positive means the market drifted away from the customer
 * and the bet has got better for us.
 */
function Move({ pct }: { pct: number | null }) {
  if (pct == null) return <span className="text-slate-700">–</span>;
  if (Math.abs(pct) < 0.01) return <span className="text-slate-500">level</span>;
  const firmed = pct < 0;
  return (
    <span className={firmed ? 'font-semibold text-rose-300' : 'text-emerald-300/80'}>
      {firmed ? '▼' : '▲'} {Math.abs(pct).toFixed(2)}%
    </span>
  );
}

/**
 * Expected margin, as the enrichment computed it — not recomputed here.
 *
 * `enrichment.emPercent` / `emPnl` is stamped by the matcher when the bet is
 * priced and is what the scorecards and trader stats are built on, so a second
 * calculation on this page could only disagree with every other screen.
 *
 * Signed from OUR side of the counter, which is the opposite of how it reads on
 * the row: a positive EM% is the customer's edge and therefore our expected
 * loss, so positive is the colour that means "look at this". The dollars matter
 * more than the percentage — a 122% edge on a $325 bet costs less than a 9% one
 * on $1,600 — so both are shown and the money leads on weight.
 */
function Em({ pct, pl }: { pct: number | null | undefined; pl: number | null | undefined }) {
  if (pct == null) return <span className="text-slate-700">–</span>;
  const against = pct > 0;
  return (
    <span className="inline-flex flex-col leading-tight">
      <span className={against ? 'font-semibold text-rose-300' : 'text-emerald-300/70'}>
        {against ? '+' : ''}
        {pct.toFixed(2)}%
      </span>
      {pl != null && (
        <span className={`text-[10px] ${against ? 'text-rose-300/60' : 'text-slate-600'}`}>
          {against ? '-' : '+'}
          {money(Math.abs(pl))}
        </span>
      )}
    </span>
  );
}

/** The reference book, for the settled view's fair column. */
const PINNACLE = brandById('pinnacle');

/** Expected dollars against the blend fair at the close: stake times that margin. */
const closePl = (b: PendingBet): number | null =>
  b.closeEmPct != null && b.stake != null ? Math.round(b.stake * b.closeEmPct) / 100 : null;

/**
 * Does any row carry a Betfair starting price?
 *
 * BSP and its EM are racing columns: 133,461 racing bets have one and no sport
 * bet does, and this view is sport singles only. Rather than ship a column
 * that is empty by construction — or leave it out and have it silently missing
 * if racing is ever added here — the column asks the data whether it belongs.
 */
const hasBsp = (bets: PendingBet[]) => bets.some((b) => b.bspEmPct != null || b.bsp != null);

/** The book columns, in the board's order, plus whatever else the feed carries. */
function bookColumns(bets: PendingBet[]): string[] {
  const core = BOOKMAKERS.map((b) => b.id);
  const seen = new Set<string>();
  for (const b of bets) for (const k of Object.keys(b.prices ?? {})) seen.add(k);
  return [...core, ...[...seen].filter((id) => !core.includes(id)).sort()];
}

export default function PendingBetsPage() {
  const [data, setData] = useState<Pending | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  /*
   * Three views on one page, because they are three readings of the same book.
   *
   * `all` and `firmers` are open bets against our current price. `settled` is a
   * different question with a different answer: a bet that is over can only be
   * judged against the CLOSE, and the ones that beat it were mispriced whether
   * or not they won. All is the default — the page is the book, not the alarm.
   */
  // Two tabs, Pending and Settled. Pending opens on the firmers, which is what
  // the page is for; `all` is every open bet that can be compared. (`firmers`
  // is the old name for the default and still read from a saved link.)
  const [view, setView] = useParam('view', 'pending');
  const settled = view === 'settled';
  const firmersOnly = !settled && view !== 'all';
  const [brand, setBrand] = useParam('brand', 'all');
  const [sport, setSport] = useParam('sport', 'all');

  useEffect(() => {
    let cancelled = false;
    /*
     * The other view's payload is DISCARDED, not left on screen.
     *
     * This effect re-runs only when the view changes, and it used to keep
     * whatever was already loaded until the new fetch returned — so clicking
     * Settled rendered the open book for a moment, and since `beatClose` is
     * undefined on an open bet every row filtered out. What showed was "Nobody
     * beat the close" above the OPEN view's own counts: "177 open singles, 13
     * of them with both our price and another book's". Both true of the data
     * on screen and neither true of the view asked for.
     *
     * `loading` unconditionally here for the same reason — the poll below still
     * refreshes in place, because it does not re-run this effect.
     */
    setData(null);
    setState('loading');
    const load = () =>
      fetchPending(settled ? 'settled' : 'open')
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
    /*
     * Each view polls at its own server TTL, because a poll that beats the
     * cache cannot return anything but the payload already on screen.
     *
     * Open: a minute, which is the route's TTL and the order the brand stores
     * are scraped on.
     *
     * Settled: an hour, which is the route's TTL — the comment here already
     * said "an hour" while the code said ten minutes, so five of every six
     * polls fetched a byte-identical cached payload.
     *
     * The trade is phase. The route serves stale-while-revalidate, so the first
     * request after the TTL lapses gets the OLD payload and kicks off the
     * rebuild behind it — which means an hourly poll shows data up to two hours
     * old, and nobody ever waits on those 1,283 fixtures to be re-priced. For a
     * settled view that is the right side of the trade: the rows are immutable
     * and the only thing a refresh adds is bets that have settled since.
     */
    const id = setInterval(load, settled ? 60 * 60_000 : 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [settled]);

  // Memoised so the three lists below are not rebuilt on every render: `data?.bets
  // ?? []` is a new array each time, which is enough to invalidate all of them.
  const bets = useMemo(() => data?.bets ?? [], [data]);
  const sports = useMemo(
    () => [...new Set(bets.map((b) => b.sport).filter(Boolean))].sort() as string[],
    [bets],
  );

  const shown = useMemo(() => {
    const rows = bets.filter(
      (b) =>
        (!firmersOnly || b.firmed) &&
        (!settled || b.beatClose) &&
        (brand === 'all' || b.brand === brand) &&
        (sport === 'all' || b.sport === sport),
    );
    /*
     * Settled sorts by the MONEY, not the date.
     *
     * The open views are a feed and read newest-first, which is what you want
     * from something still live. A settled list is a post-mortem: every row is
     * over, nothing will change, and the only question is which prices cost
     * the most. Ordering by expected dollars puts a 5% edge on $5,000 above a
     * 174% edge on $12 — the percentage alone has the two the wrong way round.
     */
    return settled
      ? [...rows].sort((a, b) => Math.abs(closePl(b) ?? 0) - Math.abs(closePl(a) ?? 0))
      : rows;
  }, [bets, firmersOnly, settled, brand, sport]);

  const columns = useMemo(() => bookColumns(bets), [bets]);
  // As on the ticker: the other books on a line under each bet, only the ones
  // that price it, or a fixed column a book.
  const [booksParam, setBooks] = useParam('books', 'line');
  const booksInline = booksParam !== 'cols';
  const showBsp = useMemo(() => settled && hasBsp(bets), [settled, bets]);
  const c = data?.counts;
  /*
   * The settled window, from the server, with ONE fallback for the render
   * before any payload has arrived.
   *
   * It was written out as "the last 7 days" in four separate strings, and the
   * day the server's constant went from 7 to 14 all four became wrong at once
   * with nothing to catch them. A single binding keeps the copy honest and
   * leaves exactly one literal to get stale instead of four.
   */
  const days = c?.days ?? 14;
  const CHIP = 'rounded-md px-2.5 py-1 text-xs font-medium transition';

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface text-slate-200">
      <header className="shrink-0 border-b border-surface-border">
        <div className="flex flex-wrap items-center gap-3 px-4 py-2.5">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-slate-100">
              <Hourglass size={16} className="text-sky-400" />
              Bet Firmers
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              {settled
                ? `Settled in the last ${days} days where the customer beat the closing price: where the price ended up, and the margin against the blend fair`
                : 'Open bets whose price has shortened since the customer took it'}
            </p>
          </div>

          {c && (
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
              <span>
                <b className="tabular-nums text-rose-300">{c.firmed}</b>{' '}
                {settled ? 'beat the close' : 'firmed'}
              </span>
              <span>
                <b className="tabular-nums text-amber-300">{money(c.firmedStake)}</b> on them
              </span>
              <span>
                <b className="tabular-nums text-slate-300">{c.judgeable}</b> judgeable ·{' '}
                {money(c.stake)}
              </span>
              {settled && shown.length > 0 && (() => {
                // What the bets on screen cost against the blend fair at the close.
                const total = shown.reduce((n, b) => n + (closePl(b) ?? 0), 0);
                return (
                  <span title="Expected dollars against the blend fair at the close, over the bets shown: stake times each bet's margin. Red is against us.">
                    EM vs fair{' '}
                    <b className={`tabular-nums ${total > 0 ? 'text-rose-300' : 'text-emerald-300/80'}`}>
                      {total > 0 ? '-' : '+'}
                      {money(Math.abs(Math.round(total)))}
                    </b>
                  </span>
                );
              })()}
              <span
                title={
                  settled
                    ? `Of ${c.open} settled singles in the last ${days} days${c.from ? ` (back to ${c.from})` : ''}, ${c.noClose ?? 0} have no usable closing price to judge against — a market the close cannot be divided to 100% on, usually because a book closed only part of it.${c.dropped ? ` ${c.dropped} fixtures were left unpriced by the build's time budget.` : ''}`
                    : `Of ${c.open} open singles: ${c.noOurPrice} have no current price of our own on that selection, ${c.noFieldPrice} have no other book priced on it. A row missing either cannot be compared, so it is counted here rather than shown as a bet nobody has an opinion on.`
                }
              >
                of <b className="tabular-nums text-slate-400">{c.open}</b>{' '}
                {settled ? 'settled' : 'open'}
              </span>
              {state === 'loading' && <Loader2 size={13} className="animate-spin text-slate-600" />}
            </div>
          )}
          <span className="ml-auto">
            <SignOut />
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-surface-border/60 px-4 py-2">
          {([
            ['pending', 'Pending', 'Open bets whose price has shortened since they were struck: the market moving towards the customer.'],
            ['settled', 'Settled', `Settled in the last ${days} days where the customer took a longer price than the market closed at: where it ended up, and the expected margin against the blend fair.`],
          ] as const).map(([key, label, title]) => {
            const on = key === 'settled' ? settled : !settled;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setView(key)}
                title={title}
                aria-pressed={on}
                className={`${CHIP} ${on ? 'bg-rose-500/15 text-rose-300' : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'}`}
              >
                <span className="inline-flex items-center gap-1">
                  <TrendingDown size={12} /> {label}
                </span>
                {on && <span className="ml-1.5 tabular-nums opacity-60">{shown.length}</span>}
              </button>
            );
          })}
          {!settled && (
            <button
              type="button"
              onClick={() => setView(firmersOnly ? 'all' : 'pending')}
              aria-pressed={!firmersOnly}
              title="Every open bet that can be compared, firmed or not"
              className={`${CHIP} ${!firmersOnly ? 'bg-white/10 text-slate-100' : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'}`}
            >
              Include not firmed
            </button>
          )}
          <span className="mx-1 h-4 w-px bg-surface-border" />
          {(['all', 'swiftbet', 'mybet', 'multis'] as const).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setBrand(b)}
              className={`${CHIP} ${
                brand === b
                  ? 'bg-sky-500/15 text-sky-300'
                  : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'
              }`}
            >
              {b === 'all' ? 'All' : BRAND_LABEL[b] ?? b}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-surface-border" />
          <Dropdown value={sport} onChange={setSport} label="Sport" active={sport !== 'all'}>
            <option value="all">All sports</option>
            {sports.map((s) => <option key={s} value={s}>{s}</option>)}
          </Dropdown>
          <span className="mx-1 h-4 w-px bg-surface-border" />
          <span className="text-xs text-slate-600">books</span>
          {([['line', 'Priced only', 'The books that price each bet, in its row, best first'], ['cols', 'All columns', 'A fixed column for each book']] as const).map(([key, label, title]) => (
            <button
              key={key}
              type="button"
              onClick={() => setBooks(key)}
              title={title}
              className={`${CHIP} ${
                (key === 'line') === booksInline ? 'bg-white/10 text-slate-100' : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
          <span className="ml-auto text-xs text-slate-600">{shown.length} shown</span>
        </div>
      </header>

      {state === 'loading' && !data && (
        <div className="min-h-0 flex-1">
          {/*
            * Thirteen columns, because that is how many the table has.
            * A skeleton narrower than the thing it stands in for reflows the
            * whole page the moment the data lands, which reads as a glitch
            * rather than as loading.
            */}
          <BetsTableSkeleton rows={12} cols={settled ? 9 : 7} books={booksInline} />
          {/*
            * And the settled view SAYS why it is slow.
            *
            * Every settled fixture's closing price is one upstream request, a
            * thousand-odd of them for the window, so a cold build runs to a
            * minute or more where the open view answers in seconds. An
            * unexplained minute of skeleton reads as broken; the same minute
            * with a reason reads as work. No day count in this copy on purpose
            * — the number lives on the server and there are no counts to read
            * until the payload arrives.
            */}
          {settled && (
            <p className="px-4 pt-3 text-xs text-slate-600">
              Reading every settled single in the window and the market's closing price on each
              one. The first load after an hour takes a minute or so; after that it is instant.
            </p>
          )}
        </div>
      )}

      {state === 'error' && (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-slate-500">
          {error ?? 'Could not load the bets.'}
        </div>
      )}

      {data && state !== 'error' && shown.length === 0 && (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <p className="text-sm text-slate-300">
            {settled ? 'Nobody beat the close.' : firmersOnly ? 'Nothing has firmed.' : 'Nothing open to compare.'}
          </p>
          <p className="max-w-md text-xs text-slate-600">
            {!c
              ? ''
              : settled
                ? `${c.open} settled singles in the last ${days} days, ${c.judgeable} of them with a closing price to judge against. None was struck longer than the close.`
                : `${c.open} open singles, ${c.judgeable} of them with both our price and another book's on the same selection.`}
          </p>
        </div>
      )}

      {data && state !== 'error' && shown.length > 0 && (
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-surface text-[11px] uppercase tracking-wide text-slate-500">
              <tr className="border-b border-surface-border">
                <th className="w-[5rem] px-3 py-2 text-left font-medium">Brand</th>
                {/* Both copyable: these are the two ids you quote when asking
                    about a bet, and reading a UUID off a screen is not a thing
                    anyone should be asked to do. */}
                {/* The client tag sits under the id: it describes the punter,
                    not the bet. */}
                <th className="w-[10rem] px-2 py-2 text-left font-medium">User</th>
                <th className="w-[7.5rem] px-2 py-2 text-left font-medium">Bet</th>
                {/* The ticker's columns, in the ticker's order, so a bet reads
                    the same on both pages: placed over start, then the event,
                    the selection, the stake and the price. */}
                <th
                  className="w-[7rem] px-2 py-2 text-left font-medium"
                  title="When the bet was struck, over when the event starts"
                >
                  Placed · Starts
                </th>
                <th className="px-2 py-2 text-left font-medium">Event</th>
                <th className="px-2 py-2 text-left font-medium">Selection</th>
                <th className="border-l border-surface-border px-2 py-2 text-right font-medium">
                  Stake
                </th>
                {/*
                  The three columns the page is for, in their own block: what
                  they took, what we show, and the distance between the two.
                */}
                <th className="border-l border-surface-border px-2 py-2 text-center font-medium">
                  Price
                </th>
                {settled && (
                  <th
                    className="border-l border-surface-border px-2 py-2 font-medium"
                    title="Pinnacle's closing price on this outcome with its margin divided out"
                  >
                    <div className="flex flex-col items-center gap-1">
                      {PINNACLE ? <BookmakerLogo brand={PINNACLE} size={15} /> : <span>Pinn</span>}
                      <span>Fair</span>
                    </div>
                  </th>
                )}
                <th
                  className="px-2 py-2 text-center font-medium"
                  title={
                    settled
                      ? "Where the market closed on this selection, with the margin divided out: every book that closed the whole market, de-vigged individually and averaged. Not any one book's quoted close — that still carries its margin, so beating it is a lower bar than beating the true price — and not Pinnacle alone, because this is the fair the EM column totals against. Pinnacle's own reading is in each row's tooltip where it has one."
                      : "Our own current price on the same selection, from the book the bet was struck on. A multis bet reads mybet's price: the two are one platform behind two front ends and share a single event store."
                  }
                >
                  {settled ? (
                    <div className="flex flex-col items-center gap-1">
                      <span
                        className="rounded border border-surface-border bg-white/5 px-1 py-px text-[10px] font-semibold uppercase leading-[1.3] tracking-wide text-slate-400"
                        style={{ minHeight: 15 }}
                      >
                        BLEND
                      </span>
                      <span>Fair</span>
                    </div>
                  ) : (
                    'Ours now'
                  )}
                </th>
                <th className="px-2 py-2 text-center font-medium">
                  {settled ? 'vs close' : 'Move'}
                </th>
                {settled && (
                  <th
                    className="px-2 py-2 text-center font-medium"
                    title="Expected margin against the blend fair at the close: the price taken over the de-vigged closing price, as a percent of stake, with the dollars under it. Positive (red) is against us."
                  >
                    EM vs fair
                  </th>
                )}
                {showBsp && (
                  <th
                    className="px-2 py-2 text-center font-medium"
                    title="Expected margin against the Betfair starting price — the closing price on the exchange. A racing column: no sport bet carries a BSP, so this appears only when a row has one."
                  >
                    BSP EM
                  </th>
                )}
                {booksInline && (
                  <th className="border-l border-surface-border px-2 py-2 text-left font-medium" title="Every book that prices this selection, best first">
                    Books
                  </th>
                )}
                {!booksInline && columns.map((id) => {
                  const b = brandById(id);
                  return (
                    <th key={id} className="border-l border-surface-border px-1.5 py-2">
                      <div className="flex justify-center">
                        {b ? <BookmakerLogo brand={b} size={15} /> : id}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {shown.map((b) => {
                const tint = (settled ? b.beatClose : b.firmed) ? 'bg-rose-500/[0.05]' : '';
                // Every book on this bet, best first, for the line under it.
                const bookLine = booksInline
                  ? Object.entries(b.prices ?? {}).filter(([, p]) => p != null).sort((x, y) => (y[1] as number) - (x[1] as number))
                  : [];
                const top = bookLine.find(([id]) => id !== 'betfair' && id !== 'betfair_lay')?.[1];
                return (
                <Fragment key={`${b.brand}:${b.id}`}>
                <tr
                  className={`border-b border-surface-border/50 hover:bg-white/[0.02] ${tint}`}
                >
                  <td className="whitespace-nowrap px-3 py-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                        BRAND_TONE[b.brand] ?? 'bg-white/10 text-slate-300'
                      }`}
                    >
                      {BRAND_LABEL[b.brand] ?? b.brand}
                    </span>
                  </td>
                  <td className="min-w-0 px-2 py-1.5">
                    <IdChip
                      value={b.userPin ?? b.userId}
                      title={b.userPin ? `Backoffice pin (account ${b.userId})` : 'User'}
                    />
                    {(b.tags ?? []).length > 0 && (
                      <div className="mt-0.5">
                        <TagChip tags={b.tags ?? []} />
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-1.5 align-top">
                    <IdChip value={b.betId} title="Bet" />
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 tabular-nums" title={b.startsAt ? `Starts ${time(b.startsAt)}` : ''}>
                    <div className="text-slate-200">{time(b.placedAt)}</div>
                    <div className={SUB}>{settled ? time(b.startsAt) : untilStart(b.startsAt) || time(b.startsAt)}</div>
                  </td>
                  <td className="max-w-[15rem] px-2 py-1.5" title={b.event ?? ''}>
                    <div className="truncate text-slate-200">
                      {b.fixtureId && b.event ? (
                        <Link
                          to={`/event/${eventSlug(b.event)}/${b.fixtureId}`}
                          className="hover:text-emerald-300"
                        >
                          {b.event}
                        </Link>
                      ) : (
                        b.event ?? '–'
                      )}
                    </div>
                    <div className={`truncate ${SUB}`}>
                      {[b.sport, b.tournament].filter(Boolean).join(' · ') || '–'}
                    </div>
                  </td>
                  <td className="max-w-[14rem] px-2 py-1.5" title={b.outcome ?? ''}>
                    <div className="truncate text-slate-200">{b.outcome ?? '–'}</div>
                    <div className={`truncate ${SUB}`}>{marketLabel(b.market) || '–'}</div>
                  </td>
                  <td className="whitespace-nowrap border-l border-surface-border px-2 py-1.5 text-right tabular-nums text-slate-300">
                    {money(b.stake)}
                  </td>
                  <td className="border-l border-surface-border px-2 py-1.5 text-center font-semibold tabular-nums text-slate-100">
                    {fmt(b.price)}
                  </td>
                  {settled && (
                    <td
                      className="border-l border-surface-border px-2 py-1.5 text-center tabular-nums text-slate-400"
                      title={b.fairPinnacle != null ? `Pinnacle closed ${fmt(b.fairPinnacle)} with its margin divided out` : 'No closing fair from Pinnacle'}
                    >
                      {b.fairPinnacle != null ? fmt(b.fairPinnacle) : <span className="text-slate-700">–</span>}
                    </td>
                  )}
                  <td
                    className="px-2 py-1.5 text-center tabular-nums"
                    title={
                      settled
                        ? `closing fair from ${b.closeFrom ?? 'the market'}`
                        : b.ourAt
                          ? `${BRAND_LABEL[b.ourBook ?? ''] ?? b.ourBook ?? 'our book'}'s own price${
                              b.ourBook && b.ourBook !== b.brand
                                ? ' (one platform behind both front ends)'
                                : ''
                            }, last seen ${new Date(b.ourAt).toLocaleString()}${
                              b.ourOpen != null ? ` — opened ${fmt(b.ourOpen)}` : ''
                            }`
                          : undefined
                    }
                  >
                    {settled ? (
                      <span
                        className="text-slate-200"
                        title={
                          b.closeFair != null
                            ? `Blend close ${fmt(b.closeFair)}${
                                b.closeEmPct != null
                                  ? ` — ${b.closeEmPct.toFixed(2)}% against the close`
                                  : ''
                              }${b.fairPinnacle != null ? ` · Pinnacle closed ${fmt(b.fairPinnacle)}` : ''}`
                            : undefined
                        }
                      >
                        {fmt(b.closeFair)}
                      </span>
                    ) : (
                      <span className={b.ourSuspended ? 'text-slate-600 line-through' : 'text-slate-200'}>
                        {fmt(b.ourNow)}
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-center tabular-nums">
                    <Move pct={b.movePct} />
                  </td>
                  {settled && (
                    <td
                      className="whitespace-nowrap px-2 py-1.5 text-center tabular-nums"
                      title={
                        b.closeEmPct == null
                          ? 'No blend fair at the close for this bet.'
                          : `Took ${fmt(b.price)} against a blend fair of ${fmt(b.closeFair)} at the close.${
                              b.emPct != null ? ` The enrichment's own figure, against the fair when the bet was struck, is ${b.emPct.toFixed(2)}%.` : ''
                            }`
                      }
                    >
                      <Em pct={b.closeEmPct} pl={closePl(b)} />
                    </td>
                  )}
                  {showBsp && (
                    <td
                      className="whitespace-nowrap px-2 py-1.5 text-center tabular-nums"
                      title={b.bsp != null ? `Betfair SP ${fmt(b.bsp)}` : undefined}
                    >
                      <Em pct={b.bspEmPct} pl={b.bspEmPl} />
                    </td>
                  )}
                  {/* As on the ticker: every book on the bet, in its row, in
                      slots of one width so the prices read down the page. */}
                  {booksInline && (
                    <td className="border-l border-surface-border px-2 py-1.5 align-middle">
                      {bookLine.length === 0 ? (
                        <span className="text-slate-700">–</span>
                      ) : (
                        <span className="grid grid-cols-[repeat(6,3.5rem)] gap-x-1.5 gap-y-0.5">
                          {bookLine.map(([id, p]) => {
                            const info = brandById(id);
                            const isBest = p === top && id !== 'betfair' && id !== 'betfair_lay';
                            return (
                              <span key={id} title={info?.name ?? id} className="inline-flex items-center gap-1">
                                {info ? <BookmakerLogo brand={info} size={12} /> : <span className="text-[10px] text-slate-500">{id.slice(0, 3)}</span>}
                                <span className={`text-xs tabular-nums ${isBest ? 'font-semibold text-emerald-300' : 'text-slate-400'}`}>{fmt(p as number)}</span>
                              </span>
                            );
                          })}
                        </span>
                      )}
                    </td>
                  )}
                  {!booksInline && columns.map((id) => {
                    const p = (b.prices ?? {})[id];
                    return (
                      <td
                        key={id}
                        className={`border-l border-surface-border px-1.5 py-1.5 text-center tabular-nums ${
                          p != null ? 'text-slate-300' : 'text-slate-700'
                        }`}
                      >
                        {fmt(p)}
                      </td>
                    );
                  })}
                </tr>
                </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
