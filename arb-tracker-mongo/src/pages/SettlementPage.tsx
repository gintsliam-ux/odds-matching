import { Fragment, useEffect, useMemo, useState } from 'react';
import { TableSkeleton } from '../components/Skeleton';
import { useNumParam, useParam } from '../lib/urlState';
import { SignOut } from '../components/SignOut';
import { Link } from 'react-router-dom';
import { CheckCircle2, ChevronDown, Clock } from 'lucide-react';
import { fetchSettlement, type Settlement, type SettlementEvent } from '../lib/db';
import { BRAND_LABEL, brandBadge } from '../lib/brands';
import { eventSlug } from '../lib/routing';
import { sportName } from '../lib/sportName';
import { IdChip } from '../components/IdChip';

/**
 * Every game that has started and still has a bet open on it.
 *
 * Two kinds of row. A game that is OVER with bets not resulted is missing a
 * settlement, and how long it has waited is counted from the end of the game
 * (measured from kick-off, a football match at half time read as overdue). A
 * game still going is shown too, so the desk sees what is about to need
 * resulting; nothing is wrong with those.
 *
 * "Missing settlement" narrows to the first kind, and the brand toggle to one
 * book's bets. Laid out as the arb tracker and the movers are.
 */

const VIEWS = [
  { key: 'all', label: 'All started' },
  { key: 'missing', label: 'Missing settlement' },
];
const BRANDS = [
  { key: 'all', label: 'All' },
  { key: 'swiftbet', label: 'Swiftbet' },
  { key: 'mybet', label: 'Mybet' },
  { key: 'multis', label: 'Multis' },
];
const MINS = [0, 15, 30, 60, 120];
const CHIP = 'rounded-md px-2.5 py-1 text-xs font-medium transition';
const chip = (on: boolean, tone: 'amber' | 'sky' | 'plain' = 'plain') =>
  `${CHIP} ${on ? (tone === 'amber' ? 'bg-amber-500/15 text-amber-300' : tone === 'sky' ? 'bg-sky-500/15 text-sky-300' : 'bg-white/10 text-slate-100') : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'}`;
const TH = 'sticky top-0 z-10 bg-surface px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-slate-500';

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;

function waited(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  if (h < 48) return `${h}h ${mins % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** Past an hour overdue it is no longer a lag, it is something stuck. */
const tone = (mins: number) =>
  mins >= 120 ? 'text-rose-300' : mins >= 60 ? 'text-amber-300' : 'text-slate-300';

/** The brand a bet is on, as the ticker and the pending page badge it. */
function Brand({ id }: { id: string }) {
  return <span className={brandBadge(id)}>{BRAND_LABEL[id] ?? id}</span>;
}

export default function SettlementPage() {
  const [data, setData] = useState<Settlement | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useParam('view', 'all');
  const [brand, setBrand] = useParam('brand', 'all');
  const [mins, setMins] = useNumParam('mins', 30);
  const [open, setOpen] = useState<string | null>(null);

  // Refreshed every thirty seconds; `loading` only while there is nothing to show.
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetchSettlement()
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
    const id = setInterval(load, 30_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  // One brand's bets only, with each game's count and stake worked out again.
  const scoped = useMemo<SettlementEvent[]>(() => {
    const events = data?.events ?? [];
    if (brand === 'all') return events;
    return events
      .map((e) => {
        const bets = e.bets.filter((b) => b.source === brand);
        return { ...e, bets, stake: bets.reduce((n, b) => n + (b.stake ?? 0), 0) };
      })
      .filter((e) => e.bets.length > 0);
  }, [data, brand]);

  // A finished game counts as missing once it has waited `mins`; inside that it is still just "finished".
  const overdue = (e: SettlementEvent) => e.state === 'finished' && e.waitingMins >= mins;
  const visible = useMemo(
    () => (view === 'missing' ? scoped.filter(overdue) : scoped),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scoped, view, mins],
  );

  const missing = scoped.filter(overdue);
  const live = scoped.filter((e) => e.state === 'live');
  const count = (b: string) =>
    (data?.events ?? []).reduce((n, e) => n + e.bets.filter((x) => b === 'all' || x.source === b).length, 0);
  const c = data?.counts;

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface text-slate-200">
      <header className="shrink-0 border-b border-surface-border bg-surface">
        <div className="flex flex-wrap items-center gap-3 px-4 py-2.5">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-slate-100">
              <Clock size={16} className="text-amber-400" />
              Settlement
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              Games that have started with bets still open: the ones over and not resulted, and the ones still going
            </p>
          </div>

          {data && (
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
              <span>
                <b className="tabular-nums text-amber-300">{missing.length}</b> missing settlement
              </span>
              <span>
                <b className="tabular-nums text-slate-300">{money(missing.reduce((n, e) => n + e.stake, 0))}</b> staked on them
              </span>
              <span>
                <b className="tabular-nums text-slate-300">{live.length}</b> still going
              </span>
              {c && (
                <span title="Every unsettled single in the last three days. Most are on games not yet played; some could not be tied to a fixture at all (mostly golf outrights) and are left out.">
                  <b className="tabular-nums text-slate-400">{c.openTotal}</b> open in all, {c.unjudgeable} with no fixture
                </span>
              )}
            </div>
          )}
          <span className="ml-auto">
            <SignOut />
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-surface-border/60 px-4 py-2">
          {VIEWS.map((v) => (
            <button key={v.key} type="button" onClick={() => setView(v.key)} className={chip(view === v.key, 'amber')}>
              {v.label}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-surface-border" />
          {BRANDS.map((b) => (
            <button key={b.key} type="button" onClick={() => setBrand(b.key)} className={chip(brand === b.key, 'sky')}>
              {b.label}
              {data && <span className="ml-1.5 tabular-nums opacity-60">{count(b.key)}</span>}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-surface-border" />
          <span className="text-xs text-slate-600" title="How long a finished game may sit before it counts as missing a settlement">
            missing after
          </span>
          {MINS.map((m) => (
            <button key={m} type="button" onClick={() => setMins(m)} className={chip(mins === m)}>
              {m}m
            </button>
          ))}
          <span className="ml-auto text-xs text-slate-600">{visible.length} shown</span>
        </div>
      </header>

      {state === 'loading' && !data && <TableSkeleton rows={10} lead="w-16" mid={1} nums={3} />}

      {state === 'error' && !data && (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-slate-500">
          {error ?? 'Could not load settlement.'}
        </div>
      )}

      {data && visible.length === 0 && (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <CheckCircle2 size={22} className="text-emerald-400" />
          <p className="text-sm text-slate-300">
            {view === 'missing' ? 'Nothing is missing a settlement.' : 'No started game has a bet open.'}
          </p>
          <p className="max-w-md text-xs text-slate-600">
            {view === 'missing' && live.length
              ? `${live.length} game${live.length === 1 ? ' is' : 's are'} still going with bets open.`
              : c?.openTotal
                ? `${c.openTotal} bets are unsettled, on games that have not started.`
                : 'No unsettled bets in the window at all.'}
          </p>
        </div>
      )}

      {data && visible.length > 0 && (
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-surface-border">
                <th className={TH}>Status</th>
                <th className={TH}>Event</th>
                <th className={TH}>Books</th>
                <th className={`${TH} text-right`} title="Since the game finished, or since it started while it is still going">Waiting</th>
                <th className={`${TH} text-right`}>Staked</th>
                <th className={`${TH} text-right`}>Bets</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((e) => {
                const isOpen = open === e.key;
                const late = overdue(e);
                const sources = Array.from(new Set(e.bets.map((b) => b.source)));
                return (
                  <Fragment key={e.key}>
                    <tr className={`border-b border-surface-border/50 hover:bg-white/[0.03] ${late ? 'bg-amber-500/[0.04]' : ''}`}>
                      <td className="whitespace-nowrap px-3 py-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
                            late
                              ? 'bg-amber-500/15 text-amber-300'
                              : e.state === 'finished'
                                ? 'bg-white/5 text-slate-400'
                                : 'bg-emerald-500/15 text-emerald-300'
                          }`}
                        >
                          {late ? 'Missing' : e.state === 'finished' ? 'Finished' : 'In play'}
                        </span>
                      </td>
                      <td className="max-w-[22rem] px-3 py-1.5">
                        {e.fixtureId ? (
                          <Link
                            to={`/event/${eventSlug(e.name ?? '')}/${encodeURIComponent(e.fixtureId)}`}
                            className="block truncate text-sm text-slate-200 hover:text-white"
                            title={e.name ?? e.key}
                          >
                            {e.name ?? e.key}
                          </Link>
                        ) : (
                          <span className="block truncate text-sm text-slate-200">{e.name ?? e.key}</span>
                        )}
                        <span className="block truncate text-[11px] text-slate-600">
                          {[sportName(e.sport), e.tournament].filter(Boolean).join(' · ')}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5">
                        <span className="flex items-center gap-1.5">
                          {sources.map((s) => <Brand key={s} id={s} />)}
                        </span>
                      </td>
                      <td
                        className={`whitespace-nowrap px-3 py-1.5 text-right text-sm tabular-nums ${
                          e.state === 'finished' ? `font-semibold ${tone(e.waitingMins)}` : 'text-slate-500'
                        }`}
                        title={e.state === 'finished' ? 'Since the game finished' : 'Since the game started'}
                      >
                        {waited(e.waitingMins)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right text-sm font-semibold tabular-nums text-slate-200">
                        {money(e.stake)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() => setOpen(isOpen ? null : e.key)}
                          aria-expanded={isOpen}
                          title={isOpen ? 'Hide the bets' : 'Show the open bets'}
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs tabular-nums transition hover:bg-white/5 hover:text-slate-200 ${isOpen ? 'bg-white/10 text-slate-100' : 'text-slate-500'}`}
                        >
                          {e.bets.length}
                          <ChevronDown size={12} className={`transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                        </button>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="border-b border-surface-border/50 bg-white/[0.02]">
                        <td />
                        <td colSpan={5} className="px-3 pb-2.5 pt-1">
                          {e.bets.map((b) => (
                            <div key={`${b.source}:${b.betId}`} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1 text-xs">
                              <span className="flex w-16 shrink-0 items-center"><Brand id={b.source} /></span>
                              <span className="w-20 shrink-0 font-semibold tabular-nums text-slate-200">{money(b.stake ?? 0)}</span>
                              <span className="w-14 shrink-0 tabular-nums text-slate-400">{b.price != null ? b.price.toFixed(2) : '–'}</span>
                              <span className="min-w-0 truncate text-slate-400">
                                {b.market}
                                {b.outcome ? ` · ${b.outcome}` : ''}
                              </span>
                              <span className="ml-auto flex shrink-0 items-center gap-1.5">
                                <IdChip value={b.betId} title="Bet" />
                                <IdChip value={b.userId} title="User" />
                              </span>
                            </div>
                          ))}
                        </td>
                      </tr>
                    )}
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
