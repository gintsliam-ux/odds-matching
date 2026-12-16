import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Search, UserRound } from 'lucide-react';
import { fetchProps, fetchPropHistory, type FixtureProps, type PropHistory, type PropPlayer } from '../lib/db';
import { PriceCard, type HoverTarget } from './PriceCard';
import { useCapabilities } from '../lib/capabilitiesContext';
import { brandById } from '../lib/markets';
import { BookmakerLogo } from './BookmakerLogo';
import { TeamLogo } from './TeamLogo';
import { PanelNotice, SubTabs, type SubTab } from './EventTabs';
import { RowsSkeleton } from './Skeleton';
import { useParam, useViewParam } from '../lib/urlState';

/** "Player Points + Rebounds" -> "Points + Rebounds"; the quarter stays in front. */
const shortMarket = (m: string) => m.replace(/Player /, '').replace(/^1st Quarter /, 'Q1 ');
const PILL: Record<string, string> = {
  'Player Points + Rebounds + Assists': 'PRA',
  'Player Points + Rebounds': 'P+R',
  'Player Points + Assists': 'P+A',
  'Player Rebounds + Assists': 'R+A',
  'Player Made Threes': 'Threes',
  'Player Steals + Blocks': 'Stl+Blk',
  'Player Double Double': 'Dbl Dbl',
  'Player Triple Double': 'Trpl Dbl',
};
const pill = (m: string) => PILL[m] ?? shortMarket(m);
const YES_NO = /Double Double|Triple Double/;

const fmt = (p: number) => p.toFixed(2);
// The Markets tab's main-line tint, opaque so the sticky cell hides what scrolls under it.
const PICKEM_TINT = 'bg-[linear-gradient(rgba(16,185,129,0.06),rgba(16,185,129,0.06))]';

export interface PropTeam { name: string; logo?: string | null; country?: string | null }

// The Markets tab's tone for a pulled price: last price, red, struck through.
const SUSPENDED_TONE = 'bg-rose-500/15 text-rose-200 line-through decoration-rose-300/60';

/** Our own columns: tinted, and first in the row. */
const OURS = new Set(['mybet', 'swiftbet']);

interface Row { key: string; title: string; market: string | null; label: string; prices: Record<string, number>; off: string[]; main: boolean; start: boolean }

/** A player's markets as table rows: each line's over, then its under. */
function playerRows(player: PropPlayer, market: string, allLines: boolean): Row[] {
  const rows: Row[] = [];
  for (const m of player.markets) {
    if (market !== 'all' && m.market !== market) continue;
    const yn = YES_NO.test(m.market);
    let first = true;
    // The main line, and with it any rung Mybet prices: its ladder rarely
    // lands on the main line, and it is the price being checked.
    for (const l of allLines ? m.lines : m.lines.filter((x) => x.line === m.main || x.over.mybet != null || x.over.swiftbet != null || x.under.swiftbet != null)) {
      for (const side of ['over', 'under'] as const) {
        if (!Object.keys(l[side]).length) continue;
        rows.push({
          key: `${m.market}|${l.line ?? ''}|${side}`,
          title: `${shortMarket(m.market)} ${yn ? (side === 'over' ? 'Yes' : 'No') : `${side === 'over' ? 'Over' : 'Under'} ${l.line ?? ''}`}`,
          market: first ? shortMarket(m.market) : null,
          label: yn ? (side === 'over' ? 'Yes' : 'No') : `${side === 'over' ? 'Over' : 'Under'} ${l.line ?? ''}`,
          prices: l[side],
          off: l.off?.[side] ?? [],
          main: l.line === m.main,
          start: first,
        });
        first = false;
      }
    }
  }
  return rows;
}

/**
 * One player: a sticky name row, then his lines. Its own <tbody>, as each
 * market is on the Markets tab, so the name is pinned under the column header
 * only until the next player's pushes it out.
 */
function PlayerRows({
  player, team, books, market, allLines, open, onToggle, history, onNeedHistory, onHover,
}: {
  player: PropPlayer;
  team: PropTeam | null;
  /** His opens and price changes, once fetched; null until then. */
  history: PropHistory | null;
  /** The pointer is over his block: fetch the history if it is not here yet. */
  onNeedHistory: (() => void) | null;
  onHover: (t: HoverTarget | null) => void;
  books: string[];
  market: string;
  allLines: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const rows = playerRows(player, market, allLines);
  if (!rows.length) return null;
  return (
    <tbody onMouseEnter={onNeedHistory ?? undefined} onFocus={onNeedHistory ?? undefined}>
      <tr>
        <td colSpan={books.length + 2} className="sticky top-14 z-20 border-b border-surface-border bg-surface p-0">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="sticky left-0 inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-slate-100"
          >
            {open ? <ChevronDown size={13} className="text-slate-500" /> : <ChevronRight size={13} className="text-slate-500" />}
            {team && <TeamLogo name={team.name} size={18} country={team.country} logo={team.logo} />}
            {player.name}
            {player.points != null && (
              <span className="font-normal text-[11px] text-slate-500">points line {player.points}</span>
            )}
          </button>
        </td>
      </tr>
      {open && rows.map((row, i) => {
        // The biggest price on the row, whoever has it. Ours counts: when
        // Swiftbet or Mybet is top of the market that is the thing to see.
        // A pulled price cannot be the best one: nobody can take it.
        const best = Object.entries(row.prices).reduce<[string, number] | null>((t, e) => (row.off.includes(e[0]) ? t : !t || e[1] > t[1] ? e : t), null);
        const bestBrand = best ? brandById(best[0]) : undefined;
        const cellBg = row.main ? `bg-surface-raised ${PICKEM_TINT}` : 'bg-surface-raised';
        return (
          <tr
            key={row.key}
            className={`border-b border-surface-border/50 hover:bg-white/[0.02] ${
              row.start && i > 0 ? 'border-t border-surface-border' : ''
            } ${row.main ? 'bg-emerald-500/[0.06]' : ''}`}
          >
            <td className={`sticky left-0 z-10 whitespace-nowrap px-3 py-2 text-slate-200 ${cellBg}`}>
              <span className="flex items-baseline gap-2">
                <span className="w-48 shrink-0 whitespace-nowrap text-xs text-slate-400">{row.market ?? ''}</span>
                {row.label}
              </span>
            </td>
            <td className="border-l border-surface-border px-2 py-2 text-center">
              {best ? (
                <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/15 px-2 py-0.5">
                  {bestBrand && <BookmakerLogo brand={bestBrand} size={16} />}
                  <span className="font-semibold tabular-nums text-emerald-300">{fmt(best[1])}</span>
                </span>
              ) : (
                <span className="text-slate-600">–</span>
              )}
            </td>
            {books.map((b) => {
              const p = row.prices[b];
              const pulled = p != null && row.off.includes(b);
              const isBest = !pulled && p != null && best != null && p === best[1];
              // The same card the Markets tab raises: open, moves, close.
              const detail = p != null ? history?.[row.key]?.[b] : undefined;
              const show = (el: HTMLTableCellElement) =>
                detail && onHover({ detail, title: `${player.name} ${row.title}`, column: brandById(b)?.name ?? b, rect: el.getBoundingClientRect() });
              return (
                <td
                  key={b}
                  tabIndex={detail ? 0 : undefined}
                  onMouseEnter={(e) => show(e.currentTarget)}
                  onMouseLeave={(e) => { if (document.activeElement !== e.currentTarget) onHover(null); }}
                  onFocus={(e) => show(e.currentTarget)}
                  onBlur={() => onHover(null)}
                  className={`${detail ? 'cursor-help transition-colors hover:bg-white/[0.07] ' : ''}border-l border-surface-border px-1.5 py-2 text-center tabular-nums ${
                    pulled
                      ? SUSPENDED_TONE
                      : isBest
                      ? 'bg-emerald-500/10 font-semibold text-emerald-300'
                      : p != null
                        ? OURS.has(b) ? 'bg-sky-500/[0.06] text-sky-200' : 'text-slate-300'
                        : 'text-slate-700'
                  }`}
                >
                  {p == null ? '–' : <span title={pulled ? 'Suspended' : undefined}>{fmt(p)}</span>}
                </td>
              );
            })}
          </tr>
        );
      })}
    </tbody>
  );
}

/**
 * Player props for one fixture, in the Markets tab's table, a block per player.
 *
 * Grouped by player because that is how the bets arrive — three legs on one
 * man across points, rebounds and assists — and a market-first grid would put
 * those three prices on three screens. The main line of each market shows by
 * default; the ladders either side are a toggle, since a full game is seven
 * to nine thousand prices.
 */
export function PropsPanel({
  fixtureId, closed, home, away, league = 'NBA',
}: {
  fixtureId: string;
  closed: boolean;
  home: PropTeam;
  away: PropTeam;
  /** 'NBA' or 'NFL': which league's player markets to ask for. */
  league?: string;
}) {
  const [data, setData] = useState<FixtureProps | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [market, setMarket] = useViewParam('prop', 'all');
  const [lines, setLines] = useParam('lines', 'main');
  const [side, setSide] = useParam('team', 'all');
  const [query, setQuery] = useState('');
  const [shut, setShut] = useState<Set<string>>(new Set());
  // Price history per player, fetched the first time his block is pointed at.
  const canHover = useCapabilities().priceHistory;
  const [history, setHistory] = useState<Record<string, PropHistory | 'loading'>>({});
  const [hover, setHover] = useState<HoverTarget | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const needHistory = (key: string) => {
    if (history[key]) return;
    setHistory((h) => ({ ...h, [key]: 'loading' }));
    fetchPropHistory(fixtureId, key, closed, league)
      .then((d) => setHistory((h) => ({ ...h, [key]: d })))
      .catch(() => setHistory((h) => { const n = { ...h }; delete n[key]; return n; }));
  };

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    setHistory({});
    setHover(null);
    const load = () =>
      fetchProps(fixtureId, closed, league)
        .then((d) => { if (live) { setData(d); setError(null); } })
        .catch((e) => { if (live) setError(String(e?.message ?? e)); });
    load();
    // Prices before the start move; a close does not.
    const timer = closed ? null : setInterval(load, 60_000);
    return () => { live = false; if (timer) clearInterval(timer); };
  }, [fixtureId, closed, league]);

  const tabs = useMemo<SubTab<string>[]>(
    () => [{ key: 'all', label: 'All' }, ...(data?.markets ?? []).map((m) => ({ key: m, label: pill(m) }))],
    [data],
  );
  const active = tabs.some((t) => t.key === market) ? market : 'all';
  const players = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.players ?? []).filter(
      (p) => (!q || p.name.toLowerCase().includes(q))
        && (active === 'all' || p.markets.some((m) => m.market === active))
        // One team's players. A player whose team is not known yet is under All only.
        && (side === 'all' || p.team === side),
    );
  }, [data, query, active, side]);

  if (error && !data) return <PanelNotice icon={UserRound} title="Player props could not be loaded">{error}</PanelNotice>;
  if (!data) return <div className="p-3"><RowsSkeleton rows={10} /></div>;
  if (!data.players.length) {
    return (
      <PanelNotice icon={UserRound} title="No player props for this game">
        {closed
          ? 'No closing prices were stored. They are kept for NBA, NFL, NBL and Euroleague games, and arrive within a day of the start.'
          : 'No book is quoting player markets on this game yet.'}
      </PanelNotice>
    );
  }

  const allLines = lines === 'all';
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SubTabs
        tabs={tabs}
        active={active}
        onChange={setMarket}
        label="Prop markets"
        trailing={
          <div className="ml-auto flex shrink-0 items-center gap-2 pl-3">
            <label className="flex items-center gap-1.5 rounded-full border border-surface-border px-2 py-1 text-xs text-slate-400">
              <Search size={12} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Player"
                aria-label="Filter players"
                className="w-24 bg-transparent text-slate-200 placeholder:text-slate-600 focus:outline-none"
              />
            </label>
            <button
              type="button"
              onClick={() => setLines(allLines ? 'main' : 'all')}
              aria-pressed={allLines}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                allLines ? 'bg-emerald-500/15 text-emerald-300' : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'
              }`}
            >
              All lines
            </button>
          </div>
        }
      />
      <p className="shrink-0 px-3 py-1.5 text-[11px] text-slate-500">
        {data.source === 'closing' ? 'Closing prices' : 'Current prices'} · {players.length} players ·{' '}
        {data.count.toLocaleString()} prices from {data.books.length} books
      </p>
      {/* Scrolling detaches the card from the cell it describes, so drop it. */}
      <div className="min-h-0 flex-1 overflow-auto" onScroll={() => setHover(null)}>
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="h-14">
              <th className="sticky left-0 top-0 z-40 border-b border-surface-border bg-surface-raised px-3 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <span className="flex items-center gap-2">
                  Selection
                  <span className="flex items-center gap-1 normal-case tracking-normal">
                    <button
                      type="button"
                      onClick={() => setSide('all')}
                      aria-pressed={side === 'all'}
                      className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                        side === 'all' ? 'bg-emerald-500/15 text-emerald-300' : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'
                      }`}
                    >
                      All
                    </button>
                    {([['home', home], ['away', away]] as const).map(([k, t]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setSide(side === k ? 'all' : k)}
                        aria-pressed={side === k}
                        aria-label={`${t.name} players only`}
                        title={`${t.name} players only`}
                        className={`flex items-center rounded-full p-1 transition ${
                          side === k ? 'bg-emerald-500/15 ring-1 ring-emerald-400/50' : 'opacity-60 hover:bg-white/5 hover:opacity-100'
                        }`}
                      >
                        <TeamLogo name={t.name} size={20} country={t.country} logo={t.logo} />
                      </button>
                    ))}
                  </span>
                </span>
              </th>
              <th className="sticky top-0 z-30 border-b border-l border-surface-border bg-surface-raised px-2 text-xs font-medium uppercase tracking-wide text-slate-500">
                Best
              </th>
              {data.books.map((b) => {
                const brand = brandById(b);
                return (
                  <th key={b} className="sticky top-0 z-30 border-b border-l border-surface-border bg-surface-raised px-1.5">
                    <div className="flex justify-center">
                      {brand ? <BookmakerLogo brand={brand} /> : <span className="text-xs text-slate-500">{b}</span>}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          {players.map((p) => (
            <PlayerRows
              key={p.key}
              player={p}
              team={p.team === 'home' ? home : p.team === 'away' ? away : null}
              history={typeof history[p.key] === 'object' ? (history[p.key] as PropHistory) : null}
              onNeedHistory={canHover && !history[p.key] ? () => needHistory(p.key) : null}
              onHover={(t) => { if (t) setNow(Date.now()); setHover(t); }}
              books={data.books}
              market={active}
              allLines={allLines}
              open={!shut.has(p.key)}
              onToggle={() =>
                setShut((s) => {
                  const n = new Set(s);
                  if (n.has(p.key)) n.delete(p.key); else n.add(p.key);
                  return n;
                })
              }
            />
          ))}
        </table>
        {!players.length && <p className="p-6 text-center text-xs text-slate-500">No player matches.</p>}
      </div>
      {canHover && hover && <PriceCard target={hover} now={now} />}
    </div>
  );
}
