import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Search, UserRound } from 'lucide-react';
import { fetchProps, type FixtureProps, type PropLine, type PropPlayer } from '../lib/db';
import { brandById } from '../lib/markets';
import { BookmakerLogo } from './BookmakerLogo';
import { TeamLogo } from './TeamLogo';
import { PanelNotice, SubTabs, type SubTab } from './EventTabs';
import { RowsSkeleton } from './Skeleton';
import { useParam } from '../lib/urlState';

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

const fmt = (p: number) => (p >= 10 ? p.toFixed(1) : p.toFixed(2));

export interface PropTeam { name: string; logo?: string | null; country?: string | null }

/** One side of one line: the label, then a price under each book. */
function SideRow({
  label, prices, books, lead,
}: {
  label: string;
  prices: Record<string, number>;
  books: string[];
  /** The market name, on the first row of a market only. */
  lead: string | null;
}) {
  const best = Math.max(0, ...Object.values(prices));
  return (
    <tr className="border-b border-surface-border/40 last:border-0 hover:bg-white/[0.03]">
      <td className="whitespace-nowrap px-3 py-1 text-slate-300">{lead ?? ''}</td>
      <td className="whitespace-nowrap px-2 py-1 text-slate-400">{label}</td>
      {books.map((b) => {
        const p = prices[b];
        return (
          <td
            key={b}
            className={`px-2 py-1 text-right tabular-nums ${
              p == null ? 'text-slate-700' : p === best ? 'font-semibold text-emerald-300' : 'text-slate-300'
            }`}
          >
            {p == null ? '–' : fmt(p)}
          </td>
        );
      })}
    </tr>
  );
}

function linesRows(market: string, lines: PropLine[], books: string[]) {
  const rows: React.ReactNode[] = [];
  let first = true;
  for (const l of lines) {
    const yn = YES_NO.test(market);
    const hasOver = Object.keys(l.over).length > 0;
    const hasUnder = Object.keys(l.under).length > 0;
    if (hasOver) {
      rows.push(
        <SideRow
          key={`${market}|${l.line}|o`}
          lead={first ? shortMarket(market) : null}
          label={yn ? 'Yes' : `Over ${l.line ?? ''}`}
          prices={l.over}
          books={books}
        />,
      );
      first = false;
    }
    if (hasUnder) {
      rows.push(
        <SideRow
          key={`${market}|${l.line}|u`}
          lead={first ? shortMarket(market) : null}
          label={yn ? 'No' : `Under ${l.line ?? ''}`}
          prices={l.under}
          books={books}
        />,
      );
      first = false;
    }
  }
  return rows;
}

function PlayerCard({
  player, team, books, market, allLines, open, onToggle,
}: {
  player: PropPlayer;
  team: PropTeam | null;
  books: string[];
  market: string;
  allLines: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const markets = market === 'all' ? player.markets : player.markets.filter((m) => m.market === market);
  if (!markets.length) return null;
  return (
    // No overflow-hidden here: it would make the card its own scroll box and
    // the name could not stick to the panel's.
    <section className="rounded-lg border border-surface-border bg-surface-raised/40">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        // Pinned while his rows scroll under it, and pushed off by the next
        // player's — so the name on screen is always whose prices these are.
        className={`sticky top-0 z-10 flex w-full items-center gap-2 bg-surface-raised px-3 py-2 text-left hover:bg-[#161b27] ${
          open ? 'rounded-t-lg border-b border-surface-border/60' : 'rounded-lg'
        }`}
      >
        {open ? <ChevronDown size={14} className="text-slate-500" /> : <ChevronRight size={14} className="text-slate-500" />}
        {team && <TeamLogo name={team.name} size={18} country={team.country} logo={team.logo} />}
        <span className="text-sm font-semibold text-slate-100">{player.name}</span>
        <span className="text-[11px] text-slate-500">
          {markets.length} {markets.length === 1 ? 'market' : 'markets'}
          {player.points != null && ` · points line ${player.points}`}
        </span>
      </button>
      {open && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-surface-border/60 text-[10px] uppercase tracking-wide text-slate-500">
                <th className="px-3 py-1.5 text-left font-medium">Market</th>
                <th className="px-2 py-1.5 text-left font-medium">Line</th>
                {books.map((b) => {
                  const brand = brandById(b);
                  return (
                    <th key={b} className="px-2 py-1.5 text-right font-medium">
                      {brand ? <BookmakerLogo brand={brand} size={16} /> : b}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {markets.flatMap((m) =>
                // The main line, and with it any rung Mybet prices: its ladder
                // rarely lands on the main line, and it is the price being checked.
                linesRows(m.market, allLines ? m.lines : m.lines.filter((l) => l.line === m.main || l.over.mybet != null), books),
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/**
 * Player props for one fixture, a card per player.
 *
 * Grouped by player because that is how the bets arrive — three legs on one
 * man across points, rebounds and assists — and a market-first grid would put
 * those three prices on three screens. The main line of each market shows by
 * default; the ladders either side are a toggle, since a full game is seven
 * to nine thousand prices.
 */
export function PropsPanel({
  fixtureId, closed, home, away,
}: {
  fixtureId: string;
  closed: boolean;
  home: PropTeam;
  away: PropTeam;
}) {
  const [data, setData] = useState<FixtureProps | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [market, setMarket] = useParam('prop', 'all');
  const [lines, setLines] = useParam('lines', 'main');
  const [query, setQuery] = useState('');
  const [shut, setShut] = useState<Set<string>>(new Set());

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    const load = () =>
      fetchProps(fixtureId, closed)
        .then((d) => { if (live) { setData(d); setError(null); } })
        .catch((e) => { if (live) setError(String(e?.message ?? e)); });
    load();
    // Prices before the start move; a close does not.
    const timer = closed ? null : setInterval(load, 60_000);
    return () => { live = false; if (timer) clearInterval(timer); };
  }, [fixtureId, closed]);

  const tabs = useMemo<SubTab<string>[]>(
    () => [{ key: 'all', label: 'All' }, ...(data?.markets ?? []).map((m) => ({ key: m, label: pill(m) }))],
    [data],
  );
  const active = tabs.some((t) => t.key === market) ? market : 'all';
  const players = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.players ?? []).filter(
      (p) => (!q || p.name.toLowerCase().includes(q)) && (active === 'all' || p.markets.some((m) => m.market === active)),
    );
  }, [data, query, active]);

  if (error && !data) return <PanelNotice icon={UserRound} title="Player props could not be loaded">{error}</PanelNotice>;
  if (!data) return <div className="p-3"><RowsSkeleton rows={10} /></div>;
  if (!data.players.length) {
    return (
      <PanelNotice icon={UserRound} title="No player props for this game">
        {closed
          ? 'No closing prices were stored. They are kept for NBA games, and arrive within a day of the start.'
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
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
        <p className="pt-3 text-[11px] text-slate-500">
          {data.source === 'closing' ? 'Closing prices' : 'Current prices'} · {players.length} players ·{' '}
          {data.count.toLocaleString()} prices from {data.books.length} books · best price in green
        </p>
        {players.map((p) => (
          <PlayerCard
            key={p.key}
            player={p}
            team={p.team === 'home' ? home : p.team === 'away' ? away : null}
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
        {!players.length && <p className="p-6 text-center text-xs text-slate-500">No player matches.</p>}
      </div>
    </div>
  );
}
