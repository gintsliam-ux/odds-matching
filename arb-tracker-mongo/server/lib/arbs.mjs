import { coll } from './mongo.mjs';
import { isApi } from './source.mjs';
import { betsConfigured } from './betsMongo.mjs';
import { cachedBoard } from './queries.mjs';
import { brandOddsForMany } from './brandOdds.mjs';
import { apiBestPrices } from './sportApi.mjs';
import { propsForFixture } from './props.mjs';

/**
 * Where one of our own books is the top price.
 *
 * Every upcoming fixture a brand is mapped to, each selection Swiftbet or
 * Mybet prices set against the best price any other book has on the same
 * market, line and side. A row is an "over": ours is the bigger number, by
 * `edge` percent of the other book's price.
 *
 * Markets are the two- and three-way ones the event page's grid already lines
 * up (the brand rows come from the same reader, so the two cannot disagree
 * about which market a price belongs to). Props are the NBA player markets
 * off the props tab.
 *
 * The field's side is one bulk read, not a fixture at a time: the surface
 * answers the best price per selection for eighty fixtures a call.
 */
const OURS = ['swiftbet', 'mybet'];
const EXCHANGE = new Set(['betfair', 'betfair_lay']);
const FRESH_MS = 60 * 60_000;
const BRAND_POOL = 16;
const PROP_POOL = 3;
/** Past this the two prices are not the same bet; a mismatch, not an over. */
const MAX_EDGE = 150;

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      try { out[k] = await fn(items[k]); } catch { out[k] = null; }
    }
  }));
  return out;
}

const keyOf = (fixture, market, line, outcome) => `${fixture}|${market}|${line ?? ''}|${outcome}`;
/*
 * The markets with no home/away/draw side: a winning margin's bands, a tri
 * bet's three outcomes. Their outcomes are told apart by the selection's slug
 * and nothing else, so that is the key — with no line in it, since a tri
 * bet's threshold is already in the slug and books state the line unevenly.
 * Pinnacle's "team_by_1" is the others' "team_1".
 */
const FLAT = /(^|_)winning_margin(_5way)?$|^tri_bet$/;
const flatSel = (s) => String(s ?? '').replace(/_by_(\d+(?:_plus)?)$/, '_$1');
const flatKey = (fixture, market, sel) => `${fixture}|${market}||s:${flatSel(sel)}`;

/** The same answer as the surface's /best-prices, for a local instance. */
async function localBest(ids) {
  const now = Date.now();
  const groups = new Map();
  const rows = await (await coll('odds'))
    .find({ fixture_id: { $in: ids }, is_live: false, $or: [{ outcome_no: { $in: [1, 2, 3] } }, { market_id: FLAT }] })
    .project({ _id: 0, fixture_id: 1, market_id: 1, line: 1, outcome_no: 1, normalized_selection: 1, sportsbook: 1, is_lay: 1, current_price: 1, current_at: 1, status: 1 })
    .toArray();
  for (const r of rows) {
    const price = Number(r.current_price);
    if (!(price > 1) || r.is_lay === true || (r.status && r.status !== 'active') || EXCHANGE.has(r.sportsbook) || OURS.includes(r.sportsbook)) continue;
    const at = r.current_at ? +new Date(r.current_at) : 0;
    if (at && now - at > FRESH_MS) continue;
    const flat = FLAT.test(r.market_id) && r.normalized_selection && r.outcome_no !== 3;
    if (!flat && r.outcome_no == null) continue;
    const k = flat ? flatKey(r.fixture_id, r.market_id, r.normalized_selection) : keyOf(r.fixture_id, r.market_id, r.line, r.outcome_no);
    const g = groups.get(k) ?? { fixture_id: r.fixture_id, market_id: r.market_id, line: flat ? null : r.line ?? null, outcome_no: flat ? null : r.outcome_no, sel: flat ? flatSel(r.normalized_selection) : null, books: new Map() };
    groups.set(k, g);
    if (!(g.books.get(r.sportsbook) >= price)) g.books.set(r.sportsbook, price);
  }
  return [...groups.values()].map((g) => {
    const ps = [...g.books.entries()].sort((a, b) => b[1] - a[1]);
    const vals = ps.map((x) => x[1]);
    const mid = vals.length >> 1;
    return {
      fixture_id: g.fixture_id, market_id: g.market_id, line: g.line, outcome_no: g.outcome_no, sel: g.sel,
      best: vals[0], book: ps[0][0], next: vals[1] ?? null,
      median: vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2, n: vals.length,
    };
  });
}

const edgeOf = (ours, best) => Math.round((ours / best - 1) * 10000) / 100;

// One other book is enough to be compared against: the page narrows to two
// or three with its own toggle, so nothing is held back here.
export async function arbTracker({ hours = 48, minBooks = 1 } = {}) {
  const empty = { generatedAt: new Date().toISOString(), hours, minBooks, counts: { fixtures: 0, mapped: 0, rows: 0 }, rows: [] };
  if (!betsConfigured) return empty;
  const now = Date.now();
  const board = await cachedBoard();
  const upcoming = (Array.isArray(board) ? board : []).filter((e) => {
    const s = Date.parse(e.startsAt);
    return !e.isLive && s > now && s - now <= hours * 3600_000;
  });
  if (!upcoming.length) return empty;

  const links = await (await coll('eventMapping'))
    .find({ optic_fixture_id: { $in: upcoming.map((e) => e.id) }, gutsy_event_id: { $ne: null } })
    .project({ _id: 0, optic_fixture_id: 1 })
    .toArray();
  const mappedIds = new Set(links.map((l) => l.optic_fixture_id));
  const mapped = upcoming.filter((e) => mappedIds.has(e.id));
  if (!mapped.length) return { ...empty, counts: { fixtures: upcoming.length, mapped: 0, rows: 0 } };

  const [brandRows, best] = await Promise.all([
    // Upcoming games and current prices only, read for all of them at once.
    brandOddsForMany(mapped.map((e) => ({ id: e.id, home: e.home, away: e.away, sport: e.league?.id ?? e.sport, league: e.league?.id ?? null })), { width: BRAND_POOL }),
    (isApi ? apiBestPrices(mapped.map((e) => e.id)) : localBest(mapped.map((e) => e.id))).catch(() => []),
  ]);
  const field = new Map(best.map((b) => [b.sel ? flatKey(b.fixture_id, b.market_id, b.sel) : keyOf(b.fixture_id, b.market_id, b.line, b.outcome_no), b]));

  const rows = [];
  const base = (e) => ({
    fixtureId: e.id, event: e.name, sport: e.sport, league: e.league?.name ?? null, leagueId: e.league?.id ?? null, startsAt: e.startsAt,
  });
  mapped.forEach((e, i) => {
    const seen = new Set();
    for (const r of brandRows[i] ?? []) {
      const ours = Number(r.current_price);
      // A pulled price is not overs: nobody can take it.
      if (!(ours > 1) || !OURS.includes(r.sportsbook) || r.status === 'suspended') continue;
      const flat = FLAT.test(r.market_id) && r.normalized_selection && r.outcome_no !== 3;
      if (!flat && r.outcome_no == null) continue;
      const f = field.get(flat ? flatKey(e.id, r.market_id, r.normalized_selection) : keyOf(e.id, r.market_id, r.line, r.outcome_no));
      if (!f || f.n < minBooks || !(ours > f.best)) continue;
      const edge = edgeOf(ours, f.best);
      if (edge > MAX_EDGE) continue;
      const k = flat ? `${r.sportsbook}|${r.market_id}|s:${r.normalized_selection}` : `${r.sportsbook}|${r.market_id}|${r.line ?? ''}|${r.outcome_no}`;
      if (seen.has(k)) continue;
      seen.add(k);
      rows.push({
        ...base(e), kind: 'market', brand: r.sportsbook, marketId: r.market_id, market: null,
        selection: r.selection ?? null, line: flat ? null : r.line ?? null, outcomeNo: flat ? null : r.outcome_no, sel: flat ? flatSel(r.normalized_selection) : null,
        price: ours, best: f.best, bestBook: f.book, next: f.next, median: f.median, books: f.n, edge,
      });
    }
  });

  // Props: the NBA and NFL games, off the props tab's own reader.
  const nba = mapped.filter((e) => /^(nba|nfl|nbl|euroleague)$/i.test(String(e.league?.name ?? '')));
  const props = await pool(nba, PROP_POOL, (e) => propsForFixture(e.id, { league: /^nfl$/i.test(e.league.name) ? 'NFL' : 'NBA' }));
  nba.forEach((e, i) => {
    for (const pl of props[i]?.players ?? []) {
      for (const m of pl.markets) {
        for (const l of m.lines) {
          for (const side of ['over', 'under']) {
            const prices = l[side];
            const others = Object.entries(prices).filter(([b]) => !OURS.includes(b) && !EXCHANGE.has(b)).sort((a, b) => b[1] - a[1]);
            if (others.length < minBooks) continue;
            for (const brand of OURS) {
              const ours = prices[brand];
              if (!(ours > others[0][1]) || l.off?.[side]?.includes(brand)) continue;
              const edge = edgeOf(ours, others[0][1]);
              if (edge > MAX_EDGE) continue;
              const vals = others.map((x) => x[1]);
              const mid = vals.length >> 1;
              rows.push({
                ...base(e), kind: 'prop', brand, marketId: null, market: m.market,
                selection: `${pl.name} ${side === 'over' ? 'Over' : 'Under'}`, line: l.line,
                // Every book on this side of the line, ours included: the row's "all books".
                all: Object.entries(prices).filter(([b, p]) => !EXCHANGE.has(b) && p > 1).sort((a, b) => b[1] - a[1]).map(([book, price]) => ({ book, price })),
                price: ours, best: others[0][1], bestBook: others[0][0], next: vals[1] ?? null,
                median: vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2, books: vals.length, edge,
              });
            }
          }
        }
      }
    }
  });

  rows.sort((a, b) => b.edge - a.edge);
  return {
    generatedAt: new Date().toISOString(), hours, minBooks,
    counts: { fixtures: upcoming.length, mapped: mapped.length, rows: rows.length },
    rows,
  };
}
