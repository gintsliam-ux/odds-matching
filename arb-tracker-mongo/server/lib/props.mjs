import { apiPropOdds, apiPropClose } from './sportApi.mjs';
import { betsConfigured, mybetDb, betsDb } from './betsMongo.mjs';
import { coll } from './mongo.mjs';
import { playerStats, mirrorFixtureDoc } from './queries.mjs';
import { brandCrossed, mybetRolePairs, mybetStateOf, swiftSuspended } from './brandOdds.mjs';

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
/** The NFL's: the list the NFL props collector stores (`props-stream.mjs --league NFL`). */
export const NFL_PROP_TAB_MARKETS = [
  'Player Touchdowns', 'Player Passing Yards', 'Player Passing Touchdowns', 'Player Passing Attempts',
  'Player Passing Completions', 'Player Interceptions', 'Player Rushing Yards', 'Player Rushing Attempts',
  'Player Receiving Yards', 'Player Receptions', 'Player Rushing + Receiving Yards', 'Player Longest Reception',
  'Player Kicking Points', 'Player Field Goals Made', '1st Half Player Touchdowns', '1st Quarter Player Touchdowns',
];
const marketsOf = (league) => (String(league ?? '').toUpperCase() === 'NFL' ? NFL_PROP_TAB_MARKETS : PROP_TAB_MARKETS);
const OUR_BOOKS = new Set(['swiftbet', 'mybet']);
const ORDER = new Map([...PROP_TAB_MARKETS, ...NFL_PROP_TAB_MARKETS].map((m, i) => [m, i]));
const PER_CALL = 8;

const bookId = (b) => String(b ?? '').toLowerCase().replace(/\s*\(australia\)\s*/, '').replace(/[^a-z0-9]+/g, '');
// Books spell a player differently — "P.J. Washington", "PJ Washington".
// and one book's "Jr." is another's nothing.
const nameKey = (n) => String(n ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[._\s]+(jr|sr|ii|iii|iv)\.?$/, '').replace(/[^a-z]/g, '');
/*
 * A brand's spelling of a player onto the one the books use. Swiftbet shortens
 * the first name on some markets ("K. Thompson" for Klay Thompson) and Mybet
 * writes some in full where the books do not ("Nicolas Claxton" for Nic
 * Claxton), and either became a second player on the tab with only our price
 * on it. The surname has to match whole and one first name has to begin the
 * other; two players that fit ("J. Smith" in a game with Jalen and Josh) are
 * left alone rather than guessed.
 */
const nameParts = (n) => {
  const t = String(n ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[._\s]+(jr|sr|ii|iii|iv)\.?$/, '').replace(/[^a-z\s-]/g, '').trim().split(/\s+/).filter(Boolean);
  return t.length < 2 ? null : { first: t[0], last: t.slice(1).join('') };
};
function playerKeyFor(name, players) {
  const pk = nameKey(name);
  if (!pk || players.has(pk)) return pk;
  const want = nameParts(name);
  if (!want) return pk;
  const hits = [];
  for (const pl of players.values()) {
    const have = nameParts(pl.name);
    if (have && have.last === want.last && (have.first.startsWith(want.first) || want.first.startsWith(have.first))) hits.push(pl.key);
  }
  return hits.length === 1 ? hits[0] : pk;
}
const playerKey = (r) => nameKey(r.normalized_selection || r.selection);

/*
 * Mybet's player markets, read from its own market book.
 *
 * One market per rung — "Player to Score 20+ Points" — but the feed strips the
 * number out of the name ("Player to Make + Assists"), so the rung is read off
 * the display order instead, which is fixed: points run 1010, 1015 … for 10+,
 * 15+ …; rebounds 1102, 1104 … and assists 1202, 1204 … for 2+, 4+ …. Checked
 * against the bets, whose descriptions do carry the number: points are bet at
 * 10 to 35 in fives, rebounds at 2 to 10 and assists at 2 to 8 in twos.
 */
const MYBET_PROP = {
  'players-target-points': { market: 'Player Points', base: 1010, first: 10, max: 60 },
  'players-target-rebounds': { market: 'Player Rebounds', base: 1102, first: 2, max: 20 },
  'players-target-assists': { market: 'Player Assists', base: 1202, first: 2, max: 20 },
  // The NFL's ladders carry the yards themselves: 5250 is 250+ passing, 7050
  // is 50+ receiving, 8030 is 30+ rushing. Read off one game's book, where the
  // prices step the way those rungs would (Mahomes 250+ at 2.00, 300+ at 4.50).
  'passing-yards-target': { market: 'Player Passing Yards', base: 5000, first: 0, max: 600, min: 50 },
  'receiving-yards-target': { market: 'Player Receiving Yards', base: 7000, first: 0, max: 300, min: 5 },
  'rushing-yards-target': { market: 'Player Rushing Yards', base: 8000, first: 0, max: 300, min: 5 },
  // One market each, no ladder: anytime is 1+, and its own 2+.
  'touchdown-scorer-anytime': { market: 'Player Touchdowns', rung: 1 },
  'touchdown-scorer-2-plus': { market: 'Player Touchdowns', rung: 2 },
};
/** The rung a Mybet market stands for, or null when its display order is not one. */
function mybetRung(def, order) {
  if (def.rung != null) return def.rung;
  const rung = def.first + (Number(order) - def.base);
  return Number.isInteger(rung) && rung >= (def.min ?? def.first) && rung <= def.max ? rung : null;
}
async function mybetPropRows(fixtureId) {
  if (!betsConfigured) return [];
  try {
    const link = await (await coll('eventMapping')).findOne({ optic_fixture_id: fixtureId, provider: 'mybet', gutsy_event_id: { $ne: null } });
    const db = link && (await mybetDb());
    if (!db) return [];
    const docs = await db.collection('markets')
      .find({ generationwebEventId: String(link.gutsy_event_id), market_type_code: { $in: Object.keys(MYBET_PROP) } })
      .project({ _id: 0, market_type_code: 1, display_order: 1, betting_status: 1, display_status: 1, 'selections.name': 1, 'selections.role': 1, 'selections.betting_status': 1, 'selections.display_status': 1, 'selections.products.FixedWin.price': 1 })
      .toArray();
    const out = [];
    // The book's home and away beside the teams they name, so the caller can
    // tell when it lists the game the other way round (see brandCrossed).
    out.pairs = mybetRolePairs(await db.collection('markets')
      .find({ generationwebEventId: String(link.gutsy_event_id), 'selections.role': { $regex: '_(HOME|AWAY)$' }, market_type_code: { $nin: Object.keys(MYBET_PROP) } })
      .project({ _id: 0, 'selections.name': 1, 'selections.role': 1 })
      .limit(6)
      .toArray()
      .catch(() => []));
    for (const d of docs) {
      const def = MYBET_PROP[d.market_type_code];
      const rung = mybetRung(def, d.display_order);
      if (rung == null) continue;
      for (const x of d.selections ?? []) {
        const role = String(x.role ?? '');
        out.push({
          market: def.market, line: rung - 0.5, name: x.name,
          side: role.endsWith('_HOME') ? 'home' : role.endsWith('_AWAY') ? 'away' : null,
          price: Number(x.products?.FixedWin?.price),
          state: mybetStateOf(d, x),
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

// Swiftbet's player markets, from its own events feed (gutsy.events). The
// event also lists each side's players (NBA), which gives the team.
const SWIFT_STAT = {
  // NBA
  'points': 'Player Points', 'rebounds': 'Player Rebounds', 'assists': 'Player Assists',
  'three pointers': 'Player Made Threes', 'steals': 'Player Steals', 'blocks': 'Player Blocks',
  'points + assists + rebounds': 'Player Points + Rebounds + Assists',
  'points + rebounds': 'Player Points + Rebounds', 'points + assists': 'Player Points + Assists',
  'assists + rebounds': 'Player Rebounds + Assists', 'blocks + steals': 'Player Steals + Blocks',
  'double double': 'Player Double Double', 'triple double': 'Player Triple Double',
  // NFL, as the market is named
  'touchdowns': 'Player Touchdowns', 'touchdowns in the 1st half': '1st Half Player Touchdowns',
  'touchdowns in the 1st quarter': '1st Quarter Player Touchdowns',
  'pass yards': 'Player Passing Yards', 'rush yards': 'Player Rushing Yards', 'receive yards': 'Player Receiving Yards',
  'receptions': 'Player Receptions', 'rushing + receiving yards': 'Player Rushing + Receiving Yards',
  'total passes attempted': 'Player Passing Attempts', 'passes completed': 'Player Passing Completions',
  'pass touchdowns': 'Player Passing Touchdowns', 'throw interceptions': 'Player Interceptions',
  'kicking points': 'Player Kicking Points', 'field goals': 'Player Field Goals Made',
  'longest reception': 'Player Longest Reception',
  // NFL, as the "Player stats - …" selections word it
  'passing yds': 'Player Passing Yards', 'rushing yds': 'Player Rushing Yards', 'receiving yds': 'Player Receiving Yards',
  'pass attempts': 'Player Passing Attempts', 'pass completions': 'Player Passing Completions',
  'pass interceptions': 'Player Interceptions', 'passing tds': 'Player Passing Touchdowns',
  'pass touchdowns thrown': 'Player Passing Touchdowns', 'rush attempts': 'Player Rushing Attempts',
};
const SWIFT_YES_NO = new Set(['Player Double Double', 'Player Triple Double']);
/*
 * One Swiftbet selection as { market, who, under, line }, or null.
 *
 * Four spellings. The ladder is a market a player, "points - Davion
 * Mitchell", with the rung in the selection ("Davion Mitchell 10+ Points", a
 * bare "… 15+", or " … Anytime " for a touchdown); the over/under is a market
 * a line, "points over/under - Davion Mitchell 14.5", with "… - Over 14.5".
 * The second writes "Player points Tre Jones" and puts everything in the
 * selection: "Player points - Tre Jones 5+ (Match)". The third is the NFL's:
 * "Player stats - Spencer Rattler 150+ Passing yds (Game)". Some players are
 * listed one way only. A period other than the whole game named in the
 * brackets is a different market.
 */
function swiftParse(marketName, selName) {
  const name = String(marketName ?? '');
  const sn = String(selName ?? '').trim();
  // The fourth, the NFL's touchdown scorers: "Player TDs - J. Jacobs Score
  // anytime (Game)", "… 2+ (1st half)". Each half and either half are other bets.
  const td = sn.match(/^Player TDs - (.+?) (?:Score anytime|(\d+)\+) \((.+)\)$/i);
  if (td) {
    const market = { 'game': 'Player Touchdowns', 'match': 'Player Touchdowns', '1st half': '1st Half Player Touchdowns', '1st quarter': '1st Quarter Player Touchdowns' }[td[3].toLowerCase()];
    return market ? { market, who: td[1], under: false, line: td[2] ? Number(td[2]) - 0.5 : 0.5 } : null;
  }
  let y = sn.match(/^Player stats - (.+?) (?:(over|under) (\d+(?:\.\d+)?)|(\d+)\+) (.+?) \((.+)\)$/i);
  if (y) {
    const market = /^(game|match)$/i.test(y[6]) ? SWIFT_STAT[y[5].toLowerCase()] : null;
    return market ? { market, who: y[1], under: /under/i.test(y[2] ?? ''), line: y[2] ? Number(y[3]) : Number(y[4]) - 0.5 } : null;
  }
  if (/^Player /i.test(name)) {
    y = sn.match(/^(?:Player )?(.+?) - (.+?)(?: (over|under) (\d+(?:\.\d+)?)| (\d+)\+)?(?: \((.+)\))?$/i);
    if (!y || (y[6] && !/^(match|game)$/i.test(y[6]))) return null;
    const market = SWIFT_STAT[y[1].toLowerCase()];
    if (!market) return null;
    const line = y[3] ? Number(y[4]) : y[5] ? Number(y[5]) - 0.5 : SWIFT_YES_NO.has(market) ? 0.5 : null;
    return line == null ? null : { market, who: y[2], under: /under/i.test(y[3] ?? ''), line };
  }
  let x = name.match(/^(.+?) over\/under - (.+?) (\d+(?:\.\d+)?)$/i);
  if (x) {
    const market = SWIFT_STAT[x[1].toLowerCase()];
    const o = sn.match(/ - (Over|Under) (\d+(?:\.\d+)?)$/i);
    return market && o ? { market, who: x[2], under: /under/i.test(o[1]), line: Number(o[2]) } : null;
  }
  x = name.match(/^(.+?) - (.+)$/);
  const market = x && SWIFT_STAT[x[1].toLowerCase()];
  if (!market) return null;
  if (SWIFT_YES_NO.has(market)) return { market, who: x[2], under: false, line: 0.5 };
  if (/Touchdowns$/.test(market) && /\bAnytime$/i.test(sn)) return { market, who: x[2], under: false, line: 0.5 };
  const rung = sn.match(/ (\d+)\+(?: [A-Za-z ]+)?$/);
  return rung ? { market, who: x[2], under: false, line: Number(rung[1]) - 0.5 } : null;
}
async function swiftPropRows(fixtureId) {
  if (!betsConfigured) return [];
  try {
    const link = await (await coll('eventMapping')).findOne({ optic_fixture_id: fixtureId, provider: 'swift', gutsy_event_id: { $ne: null } });
    const db = link && (await betsDb());
    if (!db) return [];
    const ev = await db.collection('events').findOne(
      { _id: String(link.gutsy_event_id) },
      { projection: { 'teams.name': 1, 'teams.team_position': 1, 'teams.players.name': 1, 'markets.name': 1, 'markets.status': 1, 'markets.selections.name': 1, 'markets.selections.odds': 1, 'markets.selections.status': 1, 'markets.selections.prop.team_side': 1 } },
    );
    if (!ev) return [];
    const sideOf = new Map();
    for (const t of ev.teams ?? []) {
      const side = /^home$/i.test(t.team_position ?? '') ? 'home' : /^away$/i.test(t.team_position ?? '') ? 'away' : null;
      if (side) for (const p of t.players ?? []) if (p?.name) sideOf.set(nameKey(p.name), side);
    }
    const out = [];
    // Swiftbet's home and away by name, for the caller to check against ours.
    out.pairs = (ev.teams ?? []).map((t) => ({ name: t.name, side: /^home$/i.test(t.team_position ?? '') ? 1 : /^away$/i.test(t.team_position ?? '') ? 2 : null }));
    for (const m of ev.markets ?? []) {
      for (const sel of m.selections ?? []) {
        const r = swiftParse(m.name, sel.name);
        // The selection says whose player it is; the squad list is the fallback
        // (the NFL events list no squads at all).
        const told = /^(home|away)$/i.test(sel.prop?.team_side ?? '') ? sel.prop.team_side.toLowerCase() : null;
        if (r) out.push({ market: r.market, line: r.line, name: r.who, side: told ?? sideOf.get(nameKey(r.who)) ?? null, under: r.under, price: Number(sel.odds), off: swiftSuspended(m, sel) });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Which team each player is on, from the box score. Empty before the start. */
async function boxScoreSides(fixtureId) {
  const sides = new Map();
  try {
    const ps = await playerStats(fixtureId);
    for (const t of ps?.teams ?? []) {
      if (t.side !== 'home' && t.side !== 'away') continue;
      for (const p of t.players) if (p.player) sides.set(nameKey(p.player), t.side);
    }
  } catch { /* no box score, no sides from it */ }
  return sides;
}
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
async function propRows(fixtureId, closed, markets = PROP_TAB_MARKETS) {
  let rows = [];
  let source = 'live';
  if (closed) {
    rows = await apiPropClose(fixtureId);
    source = 'closing';
  } else {
    const calls = [];
    for (let i = 0; i < markets.length; i += PER_CALL) calls.push(apiPropOdds(fixtureId, markets.slice(i, i + PER_CALL)).catch(() => []));
    rows = (await Promise.all(calls)).flat();
    if (rows.length && rows.every((r) => r.status === 'closed')) source = 'closing';
  }
  return { rows, source };
}

/**
 * One player's price history on a fixture: for each of his prices, where it
 * opened and how it moved. Asked for when a player's block is first hovered
 * rather than sent with the tab — nine thousand ladders nobody looks at would
 * be most of the payload. Keyed `market|line|side` then book, the shape the
 * hover card's PriceDetail takes.
 *
 * A game the stream collector watched has every change; one filled in from
 * Optic's history afterwards has the open and the close and nothing between.
 */
export async function propHistory(fixtureId, player, { closed = false, league = 'NBA' } = {}) {
  const { rows } = await propRows(fixtureId, closed, marketsOf(league));
  const out = {};
  for (const r of rows) {
    if (r.is_lay || playerKey(r) !== player) continue;
    const p = price(r);
    if (p == null) continue;
    const under = r.outcome_no === 2 || /^(under|no)$/i.test(String(r.selection_line ?? ''));
    const k = `${r.market_name}|${r.line == null ? '' : Number(r.line)}|${under ? 'under' : 'over'}`;
    const isClose = r.status === 'closed';
    (out[k] ??= {})[bookId(r.sportsbook)] = {
      bookId: bookId(r.sportsbook),
      price: p,
      open: r.open_price ?? null,
      openAt: r.open_at ?? null,
      flucs: (r.flucs ?? []).filter((f) => f && typeof f.p === 'number' && f.t),
      snapshots: isClose ? [{ label: 'Close', price: p }] : [],
      daily: [],
      updatedAt: isClose ? null : r.current_at ?? null,
      status: isClose ? 'closed' : r.status ?? null,
    };
  }
  return out;
}

export async function propsForFixture(fixtureId, { closed = false, league = 'NBA' } = {}) {
  const tabMarkets = marketsOf(league);
  const wanted = new Set(tabMarkets);
  const extras = Promise.all([mybetPropRows(fixtureId), boxScoreSides(fixtureId), closed ? [] : swiftPropRows(fixtureId), mirrorFixtureDoc(fixtureId).catch(() => null)]);
  const { rows, source } = await propRows(fixtureId, closed, tabMarkets);

  const players = new Map();
  const books = new Map();
  const ours = new Set();
  for (const r of rows) {
    if (r.is_lay || !wanted.has(r.market_name)) continue;
    const p = price(r);
    const pk = playerKey(r);
    if (p == null || !pk) continue;
    const book = bookId(r.sportsbook);
    // Our own books are in the feed too now (the collector that keeps their
    // history and their closing prices). Before the start the brands' own
    // feeds are read below and are minutes fresher, so those rows stand in;
    // after it the feed's closing prices are all there is.
    if (OUR_BOOKS.has(book)) {
      if (!closed) continue;
      ours.add(book);
    }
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

  // Mybet beside them, on the players the books already list. Its roles are
  // also the one place a player's team is stated before the game is played.
  const [mybet, sides, swift, fxDoc] = await extras;
  /*
   * A brand's "home" is its own. Where it lists the game the other way round
   * from the fixture, its players' sides are turned round before anything
   * reads them, or each squad is drawn under the other team's name.
   */
  for (const list of [swift, mybet]) {
    if (!brandCrossed(list.pairs, fxDoc?.home_team, fxDoc?.away_team)) continue;
    for (const r of list) if (r.side) r.side = r.side === 'home' ? 'away' : 'home';
  }
  // Swiftbet the same way, both sides of its over/unders. Its event stops
  // carrying markets once the game starts, so it is a pre-start column.
  let swiftN = 0;
  for (const r of swift) {
    const pk = playerKeyFor(r.name, players);
    if (!pk) continue;
    // The team is worth having whatever the market.
    if (r.side && !sides.has(pk)) sides.set(pk, r.side);
    if (!wanted.has(r.market)) continue;
    if (!(r.price > 1)) continue;
    const pl = players.get(pk) ?? { key: pk, name: r.name, names: new Map([[r.name, 1]]), markets: new Map(), n: 0 };
    players.set(pk, pl);
    const mk = pl.markets.get(r.market) ?? new Map();
    pl.markets.set(r.market, mk);
    const ln = mk.get(r.line) ?? { line: r.line, over: {}, under: {} };
    mk.set(r.line, ln);
    (r.under ? ln.under : ln.over).swiftbet = r.price;
    // Suspended: the last price stays, marked as not takeable.
    if (r.off) (ln.off ??= { over: [], under: [] })[r.under ? 'under' : 'over'].push('swiftbet');
    pl.n++;
    swiftN++;
  }
  let mybetN = 0;
  for (const r of mybet) {
    if (!wanted.has(r.market)) continue;
    const pk = playerKeyFor(r.name, players);
    if (!pk) continue;
    if (r.side && !sides.has(pk)) sides.set(pk, r.side);
    // The stored closing price, where there is one, is the price at the start.
    if (ours.has('mybet')) continue;
    if (!(r.price > 1)) continue;
    // Before the start a market Mybet has taken down is not on offer.
    if (!closed && r.state === 'closed') continue;
    const pl = players.get(pk) ?? { key: pk, name: r.name, names: new Map([[r.name, 1]]), markets: new Map(), n: 0 };
    players.set(pk, pl);
    const mk = pl.markets.get(r.market) ?? new Map();
    pl.markets.set(r.market, mk);
    const ln = mk.get(r.line) ?? { line: r.line, over: {}, under: {} };
    mk.set(r.line, ln);
    ln.over.mybet = r.price;
    // Suspended before the start: the last price stays, marked not takeable.
    if (r.state === 'suspended' && !closed) (ln.off ??= { over: [], under: [] }).over.push('mybet');
    pl.n++;
    mybetN++;
  }

  // "Green Bay Packers D/ST" is not a player, and its team is in its name.
  const teamNames = { home: fxDoc?.home_team ?? null, away: fxDoc?.away_team ?? null };
  const teamOfName = (n) => (teamNames.home && String(n).startsWith(teamNames.home) ? 'home' : teamNames.away && String(n).startsWith(teamNames.away) ? 'away' : null);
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
          const score = two * 100 + Object.keys(l.over).filter((b) => b !== 'mybet' && b !== 'swiftbet').length - Math.abs(mid - 1.9);
          if (score > best) { best = score; main = l; }
        }
        return { market, main: main?.line ?? null, lines };
      });
    const name = [...pl.names.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const points = markets.find((m) => m.market === 'Player Points')?.main ?? null;
    out.push({ key: pl.key, name, team: sides.get(pl.key) ?? teamOfName(name) ?? null, n: pl.n, points, markets });
  }
  // Biggest scorers first: the players a game's bets are mostly on.
  // (No points line in the NFL: there the players the books price most lead.)
  out.sort((a, b) => (b.points ?? -1) - (a.points ?? -1) || b.n - a.n || String(a.name).localeCompare(String(b.name)));

  return {
    fixture: fixtureId,
    source: out.length ? source : 'none',
    // Ours first, then the field by how much of the game each prices.
    books: [
      ...['swiftbet', 'mybet'].filter((b) => ours.has(b) || (b === 'swiftbet' ? swiftN : mybetN)),
      ...[...books.entries()].filter(([b]) => !OUR_BOOKS.has(b)).sort((a, b) => b[1] - a[1]).map(([b]) => b),
    ],
    mybet: mybetN,
    swiftbet: swiftN,
    markets: tabMarkets.filter((m) => out.some((p) => p.markets.some((x) => x.market === m))),
    count: rows.length + mybetN + swiftN,
    players: out,
  };
}
