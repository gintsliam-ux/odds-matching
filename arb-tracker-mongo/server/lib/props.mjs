import { apiPropOdds, apiPropClose } from './sportApi.mjs';

/*
 * The markets the brands take bets on, in the order the tab lists them. The
 * same list the props collectors store (props-stream.mjs in odds-library).
 */
export const PROP_TAB_MARKETS = [
  'Player Points', 'Player Rebounds', 'Player Assists', 'Player Made Threes',
  'Player Points + Rebounds + Assists', 'Player Points + Rebounds', 'Player Points + Assists',
  'Player Rebounds + Assists', 'Player Steals', 'Player Blocks', 'Player Steals + Blocks',
  'Player Double Double', 'Player Triple Double',
  '1st Quarter Player Points', '1st Quarter Player Rebounds', '1st Quarter Player Assists',
];
const ORDER = new Map(PROP_TAB_MARKETS.map((m, i) => [m, i]));
const PER_CALL = 8;

const bookId = (b) => String(b ?? '').toLowerCase().replace(/\s*\(australia\)\s*/, '').replace(/[^a-z0-9]+/g, '');
// Books spell a player differently — "P.J. Washington", "PJ Washington".
const playerKey = (r) => String(r.normalized_selection || r.selection || '').toLowerCase().replace(/[^a-z]/g, '');
const price = (r) => {
  const p = Number(r.current_price ?? r.close_price);
  return p > 1 ? p : null;
};

/**
 * Every player-market price on one fixture, grouped player → market → line.
 *
 * `closed` is the page saying the game has started: the stored closing prices
 * are read and Optic is not asked. Before the start the live prices are asked
 * for, eight markets a call, and the surface answers from the stored closes
 * itself when a book has nothing live.
 */
export async function propsForFixture(fixtureId, { closed = false } = {}) {
  let rows = [];
  let source = 'live';
  if (closed) {
    rows = await apiPropClose(fixtureId);
    source = 'closing';
  } else {
    const calls = [];
    for (let i = 0; i < PROP_TAB_MARKETS.length; i += PER_CALL) calls.push(apiPropOdds(fixtureId, PROP_TAB_MARKETS.slice(i, i + PER_CALL)).catch(() => []));
    rows = (await Promise.all(calls)).flat();
    if (rows.length && rows.every((r) => r.status === 'closed')) source = 'closing';
  }

  const players = new Map();
  const books = new Map();
  for (const r of rows) {
    if (r.is_lay || !ORDER.has(r.market_name)) continue;
    const p = price(r);
    const pk = playerKey(r);
    if (p == null || !pk) continue;
    const book = bookId(r.sportsbook);
    const under = r.outcome_no === 2 || /^(under|no)$/i.test(String(r.selection_line ?? ''));
    const line = r.line == null ? null : Number(r.line);
    const pl = players.get(pk) ?? { key: pk, name: r.selection, names: new Map(), markets: new Map(), n: 0 };
    players.set(pk, pl);
    pl.names.set(r.selection, (pl.names.get(r.selection) ?? 0) + 1);
    const mk = pl.markets.get(r.market_name) ?? new Map();
    pl.markets.set(r.market_name, mk);
    const ln = mk.get(line) ?? { line, over: {}, under: {} };
    mk.set(line, ln);
    const side = under ? ln.under : ln.over;
    if (side[book] == null || p > side[book]) side[book] = p;
    pl.n++;
    books.set(book, (books.get(book) ?? 0) + 1);
  }

  const out = [];
  for (const pl of players.values()) {
    const markets = [...pl.markets.entries()]
      .sort((a, b) => ORDER.get(a[0]) - ORDER.get(b[0]))
      .map(([market, mk]) => {
        const lines = [...mk.values()].sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
        /*
         * The main line: the one most books price both ways, and among those
         * the nearest to even money. A ladder nobody prices an under on has no
         * main line of that kind, so the rung nearest even stands in.
         */
        let main = null;
        let best = -1;
        for (const l of lines) {
          const two = Object.keys(l.over).filter((b) => l.under[b] != null).length;
          const overs = Object.values(l.over);
          const mid = overs.length ? overs.reduce((t, x) => t + x, 0) / overs.length : 99;
          const score = two * 100 + Object.keys(l.over).length - Math.abs(mid - 1.9);
          if (score > best) { best = score; main = l; }
        }
        return { market, main: main?.line ?? null, lines };
      });
    const name = [...pl.names.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const points = markets.find((m) => m.market === 'Player Points')?.main ?? null;
    out.push({ key: pl.key, name, n: pl.n, points, markets });
  }
  // Biggest scorers first: the players a game's bets are mostly on.
  out.sort((a, b) => (b.points ?? -1) - (a.points ?? -1) || String(a.name).localeCompare(String(b.name)));

  return {
    fixture: fixtureId,
    source: out.length ? source : 'none',
    books: [...books.entries()].sort((a, b) => b[1] - a[1]).map(([b]) => b),
    markets: PROP_TAB_MARKETS.filter((m) => out.some((p) => p.markets.some((x) => x.market === m))),
    count: rows.length,
    players: out,
  };
}
