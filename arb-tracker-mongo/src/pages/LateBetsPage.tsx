import { useEffect, useMemo, useState } from 'react';
import { TableSkeleton } from '../components/Skeleton';
import { useNumParam, useParam } from '../lib/urlState';
import { SignOut } from '../components/SignOut';
import { dateTime } from '../lib/times';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { fetchLateBets, type LateBets } from '../lib/db';
import { BRAND_LABEL, brandBadge } from '../lib/brands';
import { eventSlug } from '../lib/routing';
import { sportName } from '../lib/sportName';
import { IdChip } from '../components/IdChip';

/**
 * Bets taken after the game had started.
 *
 * These books do not offer online in-play betting, so a bet accepted twenty
 * minutes after kick-off is a market that should have been suspended and was
 * not. The start is the real one where the fixture has it, not the advertised
 * time: a tennis match goes on when the court is free.
 *
 * Sorted by how late, because that is the severity: a minute is two clocks
 * disagreeing, three hours is a market left open. Laid out as the arb tracker,
 * the movers and the settlement page are.
 */

const AFTER = [1, 5, 15, 60];
const HOURS = [6, 24, 48, 72];
const BRANDS = [
  { key: 'all', label: 'All' },
  { key: 'swiftbet', label: 'Swiftbet' },
  { key: 'mybet', label: 'Mybet' },
  { key: 'multis', label: 'Multis' },
];
const CHIP = 'rounded-md px-2.5 py-1 text-xs font-medium transition';
const chip = (on: boolean, tone: 'rose' | 'sky' | 'plain' = 'plain') =>
  `${CHIP} ${on ? (tone === 'rose' ? 'bg-rose-500/15 text-rose-300' : tone === 'sky' ? 'bg-sky-500/15 text-sky-300' : 'bg-white/10 text-slate-100') : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'}`;
const TH = 'sticky top-0 z-10 bg-surface px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-slate-500';

const money = (n: number | null) => (n == null ? '–' : `$${Math.round(n).toLocaleString()}`);

function late(mins: number): string {
  if (mins < 60) return `+${mins}m`;
  const h = Math.floor(mins / 60);
  return `+${h}h ${mins % 60}m`;
}

/** A minute late is noise; an hour late is a market that stayed open. */
const tone = (mins: number) =>
  mins >= 60 ? 'text-rose-300' : mins >= 15 ? 'text-amber-300' : 'text-slate-300';

/** The brand a bet is on, as the ticker and the pending page badge it. */
function Brand({ id }: { id: string }) {
  return <span className={brandBadge(id)}>{BRAND_LABEL[id] ?? id}</span>;
}

export default function LateBetsPage() {
  const [data, setData] = useState<LateBets | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  // A changed filter is being fetched while the old rows are still shown.
  const [busy, setBusy] = useState(false);
  const [after, setAfter] = useNumParam('after', 1);
  const [hours, setHours] = useNumParam('hours', 24);
  const [brand, setBrand] = useParam('brand', 'all');

  // Refreshed every thirty seconds; `loading` only while there is nothing to show.
  useEffect(() => {
    let cancelled = false;
    // The rows on screen are the last filter's until this lands; say so.
    setBusy(true);
    const load = () =>
      fetchLateBets({ after, hours })
        .then((d) => {
          if (cancelled) return;
          setData(d);
          setState('ready');
          setBusy(false);
        })
        .catch((e) => {
          if (cancelled) return;
          setError(e instanceof Error ? e.message : 'could not load');
          setState('error');
          setBusy(false);
        });
    load();
    const id = setInterval(load, 30_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [after, hours]);

  const visible = useMemo(
    () => (data?.bets ?? []).filter((b) => brand === 'all' || b.source === brand),
    [data, brand],
  );
  const count = (b: string) => (data?.bets ?? []).filter((x) => b === 'all' || x.source === b).length;
  const c = data?.counts;
  const stake = visible.reduce((n, b) => n + (b.stake ?? 0), 0);
  const inPlay = visible.filter((b) => b.stillLive).length;

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface text-slate-200">
      <header className="shrink-0 border-b border-surface-border bg-surface">
        <div className="flex flex-wrap items-center gap-3 px-4 py-2.5">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-slate-100">
              <AlertTriangle size={16} className="text-rose-400" />
              Late Bets
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">Bets accepted after the game was under way</p>
          </div>

          {c && (
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
              <span>
                <b className="tabular-nums text-rose-300">{visible.length}</b> late
              </span>
              <span title="Bets, across all brands, whose event start could be established at all. The rest carry no start time and cannot be judged either way.">
                of <b className="tabular-nums text-slate-400">{c.comparable}</b> checked
              </span>
              <span>
                <b className="tabular-nums text-slate-300">{money(stake)}</b> staked
              </span>
              {inPlay > 0 && (
                <span
                  className="rounded bg-rose-500/15 px-1.5 py-0.5 font-medium text-rose-300"
                  title="These games are still in play, so the market may be open right now."
                >
                  {inPlay} still in play
                </span>
              )}
            </div>
          )}
          <span className="ml-auto">
            <SignOut />
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-surface-border/60 px-4 py-2">
          {BRANDS.map((b) => (
            <button key={b.key} type="button" onClick={() => setBrand(b.key)} className={chip(brand === b.key, 'sky')}>
              {b.label}
              {data && <span className="ml-1.5 tabular-nums opacity-60">{count(b.key)}</span>}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-surface-border" />
          <span className="text-xs text-slate-600">later than</span>
          {AFTER.map((m) => (
            <button key={m} type="button" onClick={() => setAfter(m)} className={chip(after === m, 'rose')}>
              {m}m
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-surface-border" />
          <span className="text-xs text-slate-600">placed in the last</span>
          {HOURS.map((h) => (
            <button key={h} type="button" onClick={() => setHours(h)} className={chip(hours === h)}>
              {h}h
            </button>
          ))}
          <span className="ml-auto flex items-center gap-2 text-xs text-slate-600">
            {busy && data && <Loader2 size={13} className="animate-spin text-slate-500" aria-label="Loading" />}
            {visible.length} shown
          </span>
        </div>
      </header>

      {state === 'loading' && !data && <TableSkeleton rows={12} lead="w-14" mid={3} nums={5} />}

      {state === 'error' && !data && (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-slate-500">
          {error ?? 'Could not load late bets.'}
        </div>
      )}

      {data && visible.length === 0 && (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <CheckCircle2 size={22} className="text-emerald-400" />
          <p className="text-sm text-slate-300">Nothing taken late.</p>
          <p className="max-w-md text-xs text-slate-600">
            {c?.comparable
              ? `${c.comparable} bets had a start time to check against, and none ${brand === 'all' ? '' : 'on this brand '}was struck more than ${after}m after it.`
              : 'No bets in the window carried a start time to check against.'}
          </p>
        </div>
      )}

      {data && visible.length > 0 && (
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-surface-border">
                <th className={TH}>Late by</th>
                <th className={TH}>Event</th>
                <th className={TH}>Market</th>
                <th className={TH}>Selection</th>
                <th className={TH}>Book</th>
                <th className={`${TH} text-right`}>Stake</th>
                <th className={`${TH} text-right`}>Price</th>
                <th className={TH}>Placed</th>
                <th className={TH}>Status</th>
                <th className={`${TH} text-right`}>Bet · user</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((b) => (
                <tr
                  key={`${b.source}:${b.betId}`}
                  className={`border-b border-surface-border/50 hover:bg-white/[0.03] ${b.stillLive ? 'bg-rose-500/[0.05]' : ''}`}
                >
                  <td className={`whitespace-nowrap px-3 py-1.5 text-sm font-semibold tabular-nums ${tone(b.afterMins)}`}>
                    {late(b.afterMins)}
                  </td>
                  <td className="max-w-[18rem] px-3 py-1.5">
                    {b.fixtureId ? (
                      <Link
                        to={`/event/${eventSlug(b.event ?? '')}/${encodeURIComponent(b.fixtureId)}`}
                        className="block truncate text-sm text-slate-200 hover:text-white"
                        title={b.event ?? ''}
                      >
                        {b.event ?? '(unnamed)'}
                      </Link>
                    ) : (
                      <span className="block truncate text-sm text-slate-200" title={b.event ?? ''}>{b.event ?? '(unnamed)'}</span>
                    )}
                    <span className="block truncate text-[11px] text-slate-600">{sportName(b.sport)}</span>
                  </td>
                  <td className="max-w-[12rem] truncate px-3 py-1.5 text-xs text-slate-400" title={b.market ?? ''}>{b.market ?? '–'}</td>
                  <td className="max-w-[16rem] truncate px-3 py-1.5 text-sm text-slate-200" title={b.outcome ?? ''}>{b.outcome ?? '–'}</td>
                  <td className="whitespace-nowrap px-3 py-1.5"><Brand id={b.source} /></td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right text-sm font-semibold tabular-nums text-slate-100">{money(b.stake)}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right text-sm tabular-nums text-slate-300">{b.price != null ? b.price.toFixed(2) : '–'}</td>
                  <td
                    className="whitespace-nowrap px-3 py-1.5 text-xs tabular-nums text-slate-500"
                    title={`Game started ${dateTime(b.startedAt)}`}
                  >
                    {dateTime(b.placedAt)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5">
                    <span className="flex items-center gap-1.5">
                      {b.stillLive && (
                        <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-rose-300">In play</span>
                      )}
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
                          b.settled ? 'bg-white/5 text-slate-400' : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {b.settled ? 'Settled' : 'Open'}
                      </span>
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5">
                    <span className="flex items-center justify-end gap-1.5">
                      <IdChip value={b.betId} title="Bet" />
                      <IdChip value={b.userId} title="User" />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
