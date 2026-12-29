/**
 * The API surface, independent of how it is served.
 *
 * Two hosts use this table: `server/index.mjs` (a plain node:http server, for
 * local and on-NAS runs) and `api/index.mjs` (a Vercel function). Keeping the
 * routes here means the deployed API and the local one cannot drift.
 *
 * Several routes only have data on the Mongo source — bets and mapping join
 * tables that the public odds surface does not publish. Rather than 404 or
 * return a misleading empty list, they say which source is running and what it
 * cannot do; the UI reads `capabilities` and hides those features outright.
 */
import { coll, mirrorConfigured } from './mongo.mjs';
import { betTicker } from './ticker.mjs';
import { betsForFuture, futureDetails, futureOdds, futuresList, isFutureId } from './futures.mjs';
import { CAPABILITIES, DATA_SOURCE, isMongo } from './source.mjs';
import { marketMovers } from './movers.mjs';
import { arbTracker } from './arbs.mjs';
import { delayedSettlements, lateBets } from './exposure.mjs';
import { apiHealth } from './sportApi.mjs';
import { betsForFixture } from './bets.mjs';
import { liabilityFor, openByFixture } from './liability.mjs';
import { propHistory, propsForFixture } from './props.mjs';
import {
  addTabCompetition, clearTournamentMapping, saveTabMapping, saveTournamentMapping,
  saveTournamentMappings, tabMapping, tournamentMapping,
} from './mapping.mjs';
import { closeBets } from './betsMongo.mjs';
import { cached, invalidate } from './cache.mjs';
import { readDurable, writeDurable } from './durable.mjs';
import { fetchPulse } from './pulse.mjs';
import { attachEm, pendingBets, settledBets } from './pending.mjs';
import {
  cachedBoard,
  eventById,
  eventDetails,
  eventsForDay,
  h2hPrices,
  oddsForFixture,
  playerStats,
  searchEvents,
} from './queries.mjs';
import {
  authenticate, cookieHeader, createUser, deleteUser, listUsers, markLogin, markSeen, sessionFromCookies, verifyHandoff,
  signSession, updateUser,
} from './auth.mjs';

/* --------------------------------------------------------------- caching */

// The board and the pulse are polled on a 60s timer by every open tab, so they
// are cached just under that. Per-fixture odds are cheap (one indexed read) but
// get hammered when you click through a list, so they get a short TTL too.
/*
 * `bets` is 20s rather than 60s because the ticker is watched rather than
 * visited, and a client polling faster than this cache cannot see anything
 * newer — the same stored payload comes back. Dropping it is what makes a
 * quicker poll mean anything. It costs a rebuild every 20s on a busy instance,
 * which stale-while-revalidate hands over instantly and refreshes behind.
 */
/*
 * Board at 15s, down from 45s, now that in-play scores, clocks and prices
 * reach the source within seconds (the Optic stream on Air) rather than on a
 * five-minute settle. The browser polls on the same beat; anything longer
 * here would answer most of those polls from this cache unchanged.
 */
const TTL = { board: 15_000, pulse: 45_000, odds: 10_000, liveOdds: 5_000, liveEvent: 3_000, day: 5 * 60_000, meta: 10 * 60_000, bets: 20_000, mapping: 5 * 60_000 };

/* ---------------------------------------------------------------- routes */

const json = (res, body, status = 200) => {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(text);
};

/**
 * Reference tables, served whole. `gutsys_sport` carries the book roster, the
 * league list and the market rules that the UI currently hard-codes; exposing
 * them here is what lets the next table be wired up without touching the
 * transport.
 */
async function meta() {
  const [books, leagues, marketRules] = await Promise.all([
    (await coll('books')).find({}).project({ _id: 0 }).toArray(),
    (await coll('leagues')).find({ active: true }).project({ _id: 0 }).toArray(),
    (await coll('marketRules')).find({}).project({ _id: 0 }).toArray(),
  ]);
  return { books, leagues, marketRules };
}

const ROUTES = {
  'GET /api/events': () => cachedBoard(),

  'GET /api/events/day': (url) => {
    const date = url.searchParams.get('date') ?? '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
    return cached(`day:${date}`, TTL.day, () => eventsForDay(date));
  },

  'GET /api/event': (url) => {
    const id = url.searchParams.get('id') ?? '';
    // A single event is what the open page re-reads for its score and
    // clock, so it refreshes on the odds beat rather than the board's — and
    // with live=1, the in-play page's five-second poll, on a three-second one.
    const live = url.searchParams.get('live') === '1';
    return cached(`event:${id}${live ? ':live' : ''}`, live ? TTL.liveEvent : TTL.odds, () => eventById(id, { live }));
  },

  // Lazily loaded by the Details tab, so it is not on the board's hot path.
  'GET /api/event/details': (url) => {
    const id = url.searchParams.get('id') ?? '';
    if (isFutureId(id)) return cached(`details:${id}`, TTL.odds, () => futureDetails(id));
    // The API source is queried per sport; the Mongo path ignores it.
    const sport = url.searchParams.get('sport') ?? '';
    return cached(`details:${id}`, TTL.odds, () => eventDetails(id, sport));
  },

  // Bets live on a different cluster and are only read when the tab is opened.
  // The cross-sport bet feed. Cheap enough to serve live; see ticker.mjs.
  /*
   * Bounded staleness, for the same reason the pulse has it.
   *
   * `cached` serves a stale value for as long as you let it, which is right for
   * a payload whose meaning does not decay. A bet feed is the opposite: its
   * entire content is what has just come through. Unbounded, a function
   * instance that built the feed and then sat idle handed that same list back
   * on its next request — so a poll landing on it showed bets from before the
   * last half hour and the rows above them appeared to have been REMOVED, then
   * came back on the next poll when a busier instance answered. Exactly the
   * fault the pulse bar had, with the same cause and the same tell: it snaps
   * backwards rather than degrading.
   *
   * A minute is the line. Inside it the stale copy is served instantly and
   * refreshed behind, which is most requests; past it the caller waits the two
   * or three seconds for a real rebuild, because a feed a minute behind is
   * still a feed and a feed half an hour behind is a lie.
   */
  'GET /api/ticker': (url) => {
    // Narrowed before the cut, so each combination is a feed of its own.
    const q = (k) => (url.searchParams.get(k) ?? '').slice(0, 40);
    // Sorted, so two sports chosen in either order are one feed and one cache entry.
    const sports = (url.searchParams.get('sport') ?? '').slice(0, 300).split(',').map((x) => x.trim()).filter(Boolean).sort().join(',');
    const f = { brand: q('brand'), kind: q('type'), sport: sports, status: q('status') };
    const key = [f.brand, f.kind, f.sport, f.status].join('|');
    if (key === '|||') return cached('ticker', TTL.bets, () => betTicker(), { maxStaleMs: 60_000 });
    return cached(`ticker:${key}`, TTL.bets, () => betTicker(f), { maxStaleMs: 60_000 });
  },

  /*
   * Pending bets. Admin only — see ADMIN_ONLY below.
   *
   * Bounded staleness for the same reason the ticker has it: the whole point of
   * the page is what the market has done SINCE a bet was struck, and an idle
   * instance handing back a five-minute-old answer would report a firmer that
   * had already reversed. Costlier to build than the ticker (it joins two brand
   * stores on top of the fixtures and the field), so a longer TTL and the same
   * one-minute ceiling on how stale a served copy may be.
   */
  'GET /api/pending': async (url) => {
    /*
     * `?view=settled` is a different question and a different cache.
     *
     * Open bets are judged against our current price and go stale by the
     * minute. A settled bet is judged against the CLOSE, which cannot change —
     * the market is over — so that view is cached for an hour and its staleness
     * ceiling is the same hour. It is also the more expensive of the two, since
     * the fixtures it wants are outside the board window and have to be fetched
     * one at a time.
     */
    if (url.searchParams.get('view') === 'settled') {
      /*
       * The CLOSES are cached for an hour; the EM is joined on after.
       *
       * Only the first half is expensive — 1,283 fixtures at one upstream
       * request each. EM is a few indexed Mongo reads, and it is the half that
       * actually changes between requests, because the matcher is re-run and
       * corrects it. Inside the same cache entry a fixed EM waited up to two
       * hours behind prices that had not moved at all.
       */
      // Read from the stored copy, which the half-hourly warm call keeps
      // fresh, so nobody opening the page waits on the working-out. Held in
      // this instance's memory for five minutes on top, to save the read.
      const core = await cached('pending:settled', 5 * 60_000, settledCore, { maxStaleMs: 60 * 60_000 });
      return attachEm(core);
    }
    return cached('pending', 30_000, pendingBets, { maxStaleMs: 60_000 });
  },

  // Our position on one fixture: see liability.mjs. Over the Bets tab's own
  // cached read, so opening both costs the bets cluster one query.
  // Open singles on every fixture, for the strip across the top of the board.
  'GET /api/liability/board': () => cached('liability:board', 30_000, openByFixture, { maxStaleMs: 120_000 }),

  'GET /api/liability': async (url) => {
    const id = url.searchParams.get('fixtureId') ?? '';
    if (!id || isFutureId(id)) return { configured: false };
    return cached(`liability:${id}`, 10_000, async () =>
      liabilityFor(id, { bets: await cached(`bets:${id}`, TTL.bets, () => betsForFixture(id)) }), { maxStaleMs: 30_000 });
  },

  'GET /api/bets': async (url) => {
    const id = url.searchParams.get('fixtureId') ?? '';
    if (!id) return { configured: false };
    // A future's bets are mybet's on its mybet event; there is no fixture to map.
    if (isFutureId(id)) return cached(`bets:${id}`, TTL.bets, () => betsForFuture(id));
    return cached(`bets:${id}`, TTL.bets, () => betsForFixture(id));
  },

  // The mapping table: every optic league beside its provider counterparts.
  // Expensive (it reads squads from three feeds), so it is cached and only
  // built when the page asks.
  // Head-to-head prices that have moved, and who has not moved with them.
  /*
   * The box score for one fixture, NBA and NFL only. A played game's stats do
   * not change, so this is cached for the same five minutes as the rest of the
   * fixture reads rather than anything cleverer.
   */
  /*
   * The props tab: every player market on one fixture, grouped by player.
   * Live prices before the start, the stored closing prices after it.
   */
  'GET /api/props': (url) => {
    const id = url.searchParams.get('fixture') ?? '';
    if (!id) return { fixture: null, source: 'none', books: [], markets: [], count: 0, players: [] };
    const closed = url.searchParams.get('closed') === '1';
    const league = url.searchParams.get('league') === 'NFL' ? 'NFL' : 'NBA';
    return cached(`props:${id}:${closed ? 1 : 0}:${league}`, closed ? 5 * 60_000 : 30_000, () => propsForFixture(id, { closed, league }));
  },
  // One player's opens and price changes, for the props tab's hover card.
  // Not on the trading list: that role is served the current price only.
  'GET /api/props/history': (url) => {
    const id = url.searchParams.get('fixture') ?? '';
    const player = (url.searchParams.get('player') ?? '').toLowerCase().replace(/[^a-z]/g, '');
    if (!id || !player) return {};
    const closed = url.searchParams.get('closed') === '1';
    const league = url.searchParams.get('league') === 'NFL' ? 'NFL' : 'NBA';
    return cached(`propHist:${id}:${player}:${closed ? 1 : 0}:${league}`, closed ? 5 * 60_000 : 30_000, () => propHistory(id, player, { closed, league }));
  },
  'GET /api/player-stats': (url) => {
    const id = url.searchParams.get('fixture') ?? '';
    if (!id) return { configured: true, sport: null, teams: [], updatedAt: null };
    /*
     * Twenty seconds, not five minutes.
     *
     * The stats panel re-reads a live box score every thirty, and against a
     * five-minute cache nine of every ten of those polls were served the same
     * numbers — the panel said "updating every 30s" and the figures sat still
     * through most of a quarter. The read is one indexed find on about thirty
     * rows, so the cache here is only to absorb a burst, not to spare the
     * database.
     */
    return cached(`playerStats:${id}`, 20_000, () => playerStats(id));
  },

  // The futures tab: Optic's catalogue joined to mybet's futures, and one
  // future's prices. Both read live through the surface and are cached here
  // for a minute; the catalogue behind them refreshes every fifteen.
  'GET /api/futures': () => cached('futures', 60_000, futuresList, { maxStaleMs: 10 * 60_000 }),
  'GET /api/futures/odds': (url) => {
    const id = url.searchParams.get('id') ?? '';
    if (!id) return { error: 'id required' };
    return cached(`futures:odds:${id}`, 30_000, () => futureOdds(id));
  },

  /*
   * Where Swiftbet or Mybet is the top price. One answer per window, filtered
   * by brand and kind in the page: the cost is in reading the brands' books
   * for every mapped fixture, so it is kept two minutes and served stale while
   * the next one is built.
   */
  'GET /api/arbs': (url) => {
    const hours = [6, 12, 24, 48, 168].includes(Number(url.searchParams.get('hours'))) ? Number(url.searchParams.get('hours')) : 48;
    return cached(`arbs:${hours}`, 60_000, () => arbTracker({ hours }), { maxStaleMs: 15 * 60_000 });
  },

  'GET /api/movers': (url) => {
    const win = url.searchParams.get('window') ?? '6h';
    const minMove = Number(url.searchParams.get('minMove') ?? 5);
    const minBooks = Number(url.searchParams.get('minBooks') ?? 3);
    const key = `movers:${win}:${minMove}:${minBooks}`;
    return cached(key, TTL.board, () => marketMovers({
      window: win,
      minMove: Number.isFinite(minMove) ? minMove : 5,
      minBooks: Number.isFinite(minBooks) ? minBooks : 3,
    }));
  },

  'GET /api/mapping/tournaments': () => cached('mapping:tournaments', TTL.mapping, tournamentMapping),

  // The TAB scraper's own competition list. Its `optic_league` is what the
  // scraper reads to decide what to fetch, so this page fills that field —
  // see tabMapping.
  'GET /api/mapping/tab': () => cached('mapping:tab', TTL.mapping, tabMapping),

  'POST /api/mapping/tab': async (_url, body) => {
    const out = await saveTabMapping(body ?? {});
    invalidate('mapping:tab');
    return out;
  },

  // A competition the scrape has never listed, so there is no row to edit.
  'POST /api/mapping/tab/add': async (_url, body) => {
    const out = await addTabCompetition(body ?? {});
    invalidate('mapping:tab');
    return out;
  },

  'POST /api/mapping/tournament': async (_url, body) => {
    const out = await saveTournamentMapping(body ?? {});
    invalidate('mapping:tournaments');
    return out;
  },

  // Both providers in one batch — see saveTournamentMappings.
  'POST /api/mapping/tournaments/apply': async (_url, body) => {
    const out = await saveTournamentMappings(body?.items ?? []);
    invalidate('mapping:tournaments');
    return out;
  },

  'POST /api/mapping/tournament/clear': async (_url, body) => {
    const out = await clearTournamentMapping(body ?? {});
    invalidate('mapping:tournaments');
    return out;
  },

  'GET /api/search': (url) => searchEvents(url.searchParams.get('q') ?? ''),

  'GET /api/odds': (url) => {
    const id = url.searchParams.get('fixtureId') ?? '';
    // The API source needs the sport to know which pivot to pull.
    const sport = url.searchParams.get('sport') ?? '';
    // `live=1` is the event page's in-play view: the stream's rows, on a
    // shorter beat because the page polls them every ten seconds.
    const live = url.searchParams.get('live') === '1';
    // The sport belongs in the key. Without it the first caller's sport answered
    // for every later one, so a request that would have returned nothing was
    // served a warm, correct result instead — which is exactly what hid the
    // capitalisation bug above until the network tab showed the real URL.
    return cached(
      `odds:${id}:${sport}:${live ? 'live' : 'pre'}`,
      live ? TTL.liveOdds : TTL.odds,
      () => oddsForFixture(id, sport, { live }),
    );
  },

  // The ticker asks about the whole board at once. A POST carries the id list
  // without blowing past URL limits, but it is also uncacheable and — behind
  // Vercel's deployment protection — refused outright. So GET is the real path:
  // no ids means "whatever is on the board", which the CDN can cache like any
  // other read. POST stays for callers that want a specific subset.
  'GET /api/h2h': async () => {
    const board = await cachedBoard();
    return h2hPrices(board.filter((e) => !e.outright).map((e) => e.id));
  },

  'POST /api/h2h': (_url, body) => h2hPrices(body?.fixtureIds ?? []),

  /*
   * The one payload that must not be served stale: it reports how fresh every
   * other feed is, so an old copy of it is not slightly out of date, it is
   * wrong. Ten seconds is enough to still share one computation across a burst
   * of callers.
   */
  /*
   * Markets the book has not resulted on a game Optic says is over, and bets
   * taken after the game started. Both read the bets cluster, so both are
   * mirror-served and unavailable where the bets database is not.
   */
  'GET /api/settlement': (url) => cached(
    `settlement:${url.searchParams.get('mins') ?? ''}`,
    TTL.bets,
    () => delayedSettlements({ minMins: Number(url.searchParams.get('mins') ?? 30) }),
  ),

  'GET /api/late-bets': (url) => cached(
    `late:${url.searchParams.get('after') ?? ''}:${url.searchParams.get('hours') ?? ''}`,
    TTL.bets,
    () => lateBets({
      afterMins: Number(url.searchParams.get('after') ?? 1),
      hours: Number(url.searchParams.get('hours') ?? 24),
    }),
  ),

  'GET /api/pulse': () => cached('pulse', TTL.pulse, fetchPulse, { maxStaleMs: 10_000 }),

  'GET /api/meta': () => cached('meta', TTL.meta, meta),

  'GET /api/health': async () => {
    if (!isMongo) {
      const ok = await apiHealth();
      return { ok, source: DATA_SOURCE, upstream: process.env.SPORT_API_URL || 'https://sport.gutsysapi.com' };
    }
    const n = await (await coll('fixtures')).countDocuments({ has_odds: true }, { limit: 1 });
    return { ok: true, source: DATA_SOURCE, db: process.env.MONGO_DB || 'gutsys_sport', priceable: n > 0 };
  },
};

/**
 * Keep the two polled reads warm. Only the long-lived host calls this — a
 * serverless function has no process to keep anything warm in.
 */
export function warmCaches() {
  const tick = async () => {
    try {
      await cachedBoard();
      if (isMongo) await cached('pulse', TTL.pulse, fetchPulse);
    } catch (err) {
      console.warn('[warm] refresh failed:', err instanceof Error ? err.message : err);
    }
  };
  tick();
  setInterval(tick, 30_000).unref();
}

/** A route that needs Mongo, when Mongo is not what is running. */
function unavailable(feature) {
  return {
    error: 'unavailable',
    feature,
    source: DATA_SOURCE,
    detail:
      `This instance reads the public odds surface, which does not publish ${feature}. ` +
      'Run against gutsys_sport directly for that.',
  };
}

/**
 * Routes the Atlas mirror can serve on its own.
 *
 * The mirror carries event_mapping, competition_mapping, entities, leagues and
 * the precomputed league_squads summary — enough for bets (whose own rows are
 * already on Atlas and only needed the fixture join) and for the mapping table.
 * It deliberately does NOT carry `odds` (10.7 GB), so event details, which
 * aggregates it for the coverage block, stays NAS-only.
 *
 * Mapping writes are included: they land on the mirror (so the page updates at
 * once) and queue an intent that the hourly tailnet agent replays onto the NAS
 * before rebuilding the mirror from it.
 */
const MIRROR_SERVES = new Set([
  'GET /api/bets',
  'GET /api/liability',
  'GET /api/liability/board',
  'GET /api/ticker',
  'GET /api/settlement',
  'GET /api/late-bets',
  'GET /api/mapping/tournaments',
  // Writes land on the mirror and queue an intent the tailnet agent replays
  // onto gutsys_sport — see queueForNas in mapping.mjs. Without that queue a
  // save here would be erased by the next sync, which is why these were
  // refused until the loop was closed.
  'POST /api/mapping/tournament',
  'POST /api/mapping/tournaments/apply',
  'POST /api/mapping/tournament/clear',
  // Same loop for the TAB list: the row lands on the mirror and the agent
  // replays the optic_league onto the NAS, which is where the scraper reads it.
  'GET /api/mapping/tab',
  'POST /api/mapping/tab',
  'POST /api/mapping/tab/add',
  // Assembled from the board row, the mirrored mapping tables and the odds the
  // event page already holds — see apiEventDetails. Not everything the Mongo
  // path shows, but the mapping block is the point of the tab.
  'GET /api/event/details',
]);

/** Routes whose data only exists on the Mongo source, and why. */
const MONGO_ONLY = {
  'GET /api/bets': 'bets',
  'GET /api/liability': 'bets',
  'GET /api/liability/board': 'bets',
  'GET /api/ticker': 'the bet feed',
  'GET /api/settlement': 'the bet feed',
  'GET /api/late-bets': 'the bet feed',
  'GET /api/mapping/tournaments': 'the mapping tables',
  'POST /api/mapping/tournament': 'the mapping tables',
  'POST /api/mapping/tournaments/apply': 'the mapping tables',
  'POST /api/mapping/tournament/clear': 'the mapping tables',
  'GET /api/mapping/tab': 'the TAB competition list',
  'POST /api/mapping/tab': 'the TAB competition list',
  'POST /api/mapping/tab/add': 'the TAB competition list',
  'GET /api/meta': 'the reference tables',
  'GET /api/event/details': 'fixture detail',
};

/**
 * Everything behind a sign-in, with the two exceptions that cannot be.
 *
 * `/api/auth` is how you sign in (and `/api/auth/handoff` how you arrive signed
 * in from the Margin Comparison dashboard), and `/api/capabilities` is what the
 * shell reads before it knows who you are. Everything else is the desk's own data.
 */
/**
 * What a RESTRICTED account may read — see ALLOWED_BY_ROLE below.
 *
 * Two roles are restricted and they differ by one route. Both get the board
 * exactly as an admin sees it, minus the price history; trading also gets the
 * bet ticker. Admin and anything else is unrestricted.
 *
 * What neither of them gets, and why none of it is the board:
 *
 *   /api/movers        ranks fixtures BY price movement. It is the history in
 *                      page form, so serving it from a stripped payload would
 *                      either fail or lie.
 *   /api/settlement    their own pages, reached from Tools, not the board.
 *   /api/late-bets
 *   /api/mapping/*     the tables behind the desk's matching.
 *   /api/pending       admin only for everyone — see ADMIN_ONLY.
 *
 * Enforced HERE rather than only in the client's routing, because a hidden
 * link is not a restriction — the endpoints are a cookie and a curl away. The
 * client-side redirects exist so a restricted user is never shown a page that
 * would then fail to load; this is the part that decides.
 *
 * An allow-list, so a route added later is denied to both until someone
 * decides otherwise. The opposite default would hand every new endpoint over
 * silently.
 */
/**
 * Routes only an admin may call, whatever else their role can do.
 *
 * The mirror image of the allow-lists and enforced in the same place, for the
 * same reason: a link the client does not draw is not a restriction. A
 * DENY-list rather than an allow-list, because the default for a new route
 * should be "available to the roles that can already see the page", and an
 * admin-only route is the exception somebody has chosen.
 */
const ADMIN_ONLY = new Set([
  // Pending bets shows our own current price beside what each customer took —
  // the book's position, bet by bet. That is a trading-desk view, not a
  // support one.
  'GET /api/pending',
]);

/**
 * The board, and everything the event page under it needs.
 *
 * This is what a restricted account has. None of these payloads carries any
 * price history — checked field by field against HISTORY_FIELDS rather than
 * assumed — except `/api/odds`, which is stripped on the way out.
 *
 * `/api/search` is here for the rail's own search box, not for a page of its
 * own: the board has a "search teams or players" field and it would be dead
 * without this.
 */
const BOARD_ONLY = [
  'GET /api/events',
  'GET /api/events/day',
  'GET /api/pulse',
  'GET /api/h2h',
  'POST /api/h2h',
  'GET /api/event',
  'GET /api/event/details',
  'GET /api/odds',
  // The event page's own tabs.
  'GET /api/player-stats',
  'GET /api/props',
  'GET /api/bets',
  // The rail's search box, the reference tables the page renders from, and
  // the health probe.
  'GET /api/search',
  'GET /api/meta',
  'GET /api/health',
];

/** Trading: the board, plus the bet ticker it lives on. */
// The arb tracker is trading's as well as the desk's: current prices only, no history.
// And our position on a game (the Liability tab and the strip's line): the
// desk that prices the game is the one that needs to know what is riding on it.
// Support does not get it.
const TRADING_ALLOWED = new Set([...BOARD_ONLY, 'GET /api/ticker', 'GET /api/arbs', 'GET /api/liability', 'GET /api/liability/board']);

/**
 * Support: the same board and nothing else — no ticker.
 *
 * Support used to be the unrestricted baseline, with every desk tool and the
 * full price history, and admin differed from it by two routes. It mirrors
 * trading now, minus the ticker: the role is for looking at a game, not at
 * what the book has taken on it.
 */
const SUPPORT_ALLOWED = new Set(BOARD_ONLY);

/** What each restricted role may read. A role absent here is unrestricted. */
const ALLOWED_BY_ROLE = { trading: TRADING_ALLOWED, support: SUPPORT_ALLOWED };

/** The roles served the current price and no history at all. */
const NO_HISTORY_ROLES = new Set(['trading', 'support']);

/**
 * Price history a trading account does not get: the current price only.
 *
 * Stripped from the payload rather than hidden in the client, for the same
 * reason the route list is enforced here — a column the browser is told not to
 * draw is still a column it was sent. `current_price` and the per-book status
 * survive; the ladder, the opening and closing prices and the daily series do
 * not.
 *
 * `/api/odds` is the only allowed route that carries any of this, which was
 * measured rather than assumed: of the payloads a trading account can now
 * reach, the board list, the day list, the pulse, h2h, the event, its details,
 * the player stats and the bets hold none of these fields, and `/api/odds`
 * holds all eleven — on a flat array of price rows, which is the shape
 * `stripHistory` needs to be able to see them.
 */
const HISTORY_FIELDS = [
  'flucs', 'daily_prices', 'open_price', 'open_at', 'close_price', 'closed_at',
  'price_6h', 'price_3h', 'price_1h', 'price_30m', 'price_10m',
];

/**
 * The allowed routes whose payload holds any HISTORY_FIELDS.
 *
 * A set rather than the `key === 'GET /api/odds'` this used to compare against,
 * because the list of routes a trading account can reach has stopped being two
 * pages' worth — the next payload that carries a ladder should be added here
 * and not have the condition rewritten around it.
 */
const HISTORY_ROUTES = new Set(['GET /api/odds']);

function stripHistory(body) {
  if (!Array.isArray(body)) return body;
  return body.map((row) => {
    if (!row || typeof row !== 'object') return row;
    const out = { ...row };
    for (const f of HISTORY_FIELDS) delete out[f];
    return out;
  });
}

const PUBLIC = new Set(['/api/auth', '/api/auth/handoff', '/api/capabilities', '/api/warm/settled']);

/*
 * The settled bets' closing prices, worked out at most once at a time.
 *
 * `settledCore` is what a page request reads: the stored copy if there is one
 * no older than SETTLED_MAX_AGE_MS, else it works the answer out and stores
 * it (the first request after a long silence, or an instance with no store).
 *
 * `warmSettled` is what the schedule calls. It needs no sign-in because it
 * gives nothing away (it answers with a time and a count), and it cannot be
 * used to load the server: a copy younger than SETTLED_FRESH_MS is left alone,
 * and two refreshes never run at once on an instance.
 */
const SETTLED_KEY = 'pending:settled';
const SETTLED_FRESH_MS = 20 * 60_000;
const SETTLED_MAX_AGE_MS = 3 * 60 * 60_000;
let settledRefresh = null;
function refreshSettled() {
  if (!settledRefresh) {
    settledRefresh = settledBets()
      .then(async (value) => {
        if (value?.configured) await writeDurable(SETTLED_KEY, value);
        return value;
      })
      .finally(() => { settledRefresh = null; });
  }
  return settledRefresh;
}
async function settledCore() {
  const stored = await readDurable(SETTLED_KEY);
  if (stored && Date.now() - stored.at < SETTLED_MAX_AGE_MS) return stored.value;
  return refreshSettled();
}
async function warmSettled() {
  const stored = await readDurable(SETTLED_KEY);
  const age = stored ? Date.now() - stored.at : null;
  if (age != null && age < SETTLED_FRESH_MS) return { ok: true, refreshed: false, ageMins: Math.round(age / 60_000) };
  const value = await refreshSettled();
  return { ok: Boolean(value?.configured), refreshed: true, judgeable: value?.counts?.judgeable ?? null };
}

/** Auth is on when there is a secret to sign with. */
const AUTH_CONFIGURED = Boolean(process.env.AUTH_SECRET);

/* ------------------------------------------------------------- auth routes */

/**
 * Look at the desk as another role, on the local build only.
 *
 * `VIEW_AS=trading npm run dev` serves every request as though the signed-in
 * account held that role — the nav loses what it cannot reach, the ticker locks
 * to the over-the-odds rows, and the price grid arrives with its history
 * stripped. It exists because the trading view could not be reviewed any other
 * way without someone's password, and a restricted view nobody can see is one
 * nobody can check.
 *
 * Two deliberate limits, because this is a role override and those are worth
 * being careful with:
 *
 *   It only ever RESTRICTS. `trading` is the one value accepted, so this cannot
 *   hand anybody admin — the failure mode is a view that shows too little.
 *
 *   It is ignored unless this instance reads Mongo directly, which only the
 *   tailnet build does. Setting it in the deployed environment does nothing at
 *   all; `isApi` is checked, not an env flag that could be set by mistake.
 *
 * The COOKIE keeps the real role. Nothing is written, so unsetting the variable
 * restores the account with no trace left behind.
 */
const VIEW_AS = isMongo && process.env.VIEW_AS === 'trading' ? 'trading' : null;

/** The session as this instance should treat it. */
const whoami = (cookies) => {
  const me = sessionFromCookies(cookies);
  return me && VIEW_AS ? { ...me, role: VIEW_AS } : me;
};

async function authRoute(method, searchParams, body, cookies) {
  if (method === 'GET') {
    const me = whoami(cookies);
    if (!me) return { status: 401, body: { error: 'not signed in' } };
    await markSeen(me.id);
    // Slide the window forward, so a desk in use never expires — only a real
    // absence long enough to outrun the cookie's life signs you out.
    return { status: 200, body: { user: me }, headers: { 'set-cookie': cookieHeader(signSession(me)) } };
  }
  if (method !== 'POST') return { status: 405, body: { error: 'GET or POST only' } };

  const b = body ?? {};
  if (b.action === 'logout') {
    return { status: 200, body: { ok: true }, headers: { 'set-cookie': cookieHeader(null) } };
  }
  if (!b.username || !b.password) {
    return { status: 400, body: { error: 'username and password required' } };
  }
  const user = await authenticate(b.username, b.password);
  // Deliberately vague — do not say which half was wrong.
  if (!user) return { status: 401, body: { error: 'Incorrect username or password' } };
  await markLogin(user.id).catch(() => {});
  // The cookie carries the real role; the body carries the role being viewed,
  // so the client does not believe it is an admin until its next session poll.
  return {
    status: 200,
    body: { user: VIEW_AS ? { ...user, role: VIEW_AS } : user },
    headers: { 'set-cookie': cookieHeader(signSession(user)) },
  };
}

/**
 * GET /api/auth/handoff?t=<ticket>&to=/event/...: sign in from a Margin
 * Comparison ticket (see verifyHandoff), then go to the page. A bad, expired
 * or reused ticket just goes to the page without a session, where the usual
 * sign-in shows.
 */
async function handoffRoute(method, searchParams) {
  if (method !== 'GET') return { status: 405, body: { error: 'GET only' } };
  const raw = searchParams.get('to');
  // only a path on this site, never another host
  const to = raw && /^\/(?!\/)[\w\-./%?=&]*$/.test(raw) ? raw : '/';
  const user = AUTH_CONFIGURED ? await verifyHandoff(searchParams.get('t')).catch(() => null) : null;
  const headers = { location: to, 'referrer-policy': 'no-referrer' };
  if (user) {
    headers['set-cookie'] = cookieHeader(signSession(user));
    await markLogin(user.id).catch(() => {});
  }
  return { status: 302, body: null, headers };
}

async function usersRoute(method, body, me) {
  if (me.role !== 'admin') return { status: 403, body: { error: 'admins only' } };
  try {
    if (method === 'GET') return { status: 200, body: { users: await listUsers() } };
    if (method === 'POST') {
      return { status: 200, body: { user: await createUser(body?.username, body?.password, body?.role) } };
    }
    if (method === 'PATCH') {
      const { id, ...patch } = body ?? {};
      return { status: 200, body: { user: await updateUser(id, patch) } };
    }
    if (method === 'DELETE') {
      await deleteUser(body?.id, me.id);
      return { status: 200, body: { ok: true } };
    }
  } catch (e) {
    return { status: 400, body: { error: String(e?.message ?? e) } };
  }
  return { status: 405, body: { error: 'unsupported method' } };
}

/**
 * Run one request against the table. Returns `{ status, body, headers? }` so
 * each host only has to deal with its own transport.
 */
export async function handleApi({ method, pathname, searchParams, body, cookies }) {
  const path = pathname.replace(/\/$/, '') || '/';
  const key = `${method} ${path}`;

  if (key === 'GET /api/capabilities') {
    /*
     * Role-aware, though the route stays public: a trading account is served
     * the current price and no history, so the UI must not offer a hover card
     * that would open onto nothing. Read from the cookie when there is one and
     * fall through to the instance's own answer when there is not.
     */
    const who = AUTH_CONFIGURED ? whoami(cookies) : null;
    const noHistory = NO_HISTORY_ROLES.has(who?.role)
      ? { priceHistory: false, priceSeries: false }
      : null;
    return { status: 200, body: { ...CAPABILITIES, ...noHistory, auth: AUTH_CONFIGURED } };
  }

  /*
   * Fail CLOSED when there is no secret. Serving the desk's data because a
   * config value went missing is the one outcome worth refusing outright, and
   * a 503 that says why is findable where a silently public site is not.
   */
  if (!AUTH_CONFIGURED && !PUBLIC.has(path)) {
    return { status: 503, body: { error: 'auth is not configured on this instance (AUTH_SECRET is unset)' } };
  }

  if (path === '/api/warm/settled') return { status: 200, body: await warmSettled() };
  if (path === '/api/auth') return authRoute(method, searchParams, body, cookies);
  if (path === '/api/auth/handoff') return handoffRoute(method, searchParams);

  const me = AUTH_CONFIGURED ? whoami(cookies) : null;
  if (AUTH_CONFIGURED && !me) return { status: 401, body: { error: 'not signed in' } };
  if (me) await markSeen(me.id);

  if (path === '/api/users') return usersRoute(method, body, me);

  const handler = ROUTES[key];
  if (!handler) return { status: 404, body: { error: 'not found' } };

  const allowed = ALLOWED_BY_ROLE[me?.role];
  if (allowed && !allowed.has(key)) {
    return { status: 403, body: { error: 'not available to this account' } };
  }

  if (ADMIN_ONLY.has(key) && me?.role !== 'admin') {
    return { status: 403, body: { error: 'admins only' } };
  }

  if (!isMongo && MONGO_ONLY[key] && !(mirrorConfigured && MIRROR_SERVES.has(key))) {
    // 200, not an error: the client asked a reasonable question and the honest
    // answer is "not here", which it renders as a notice rather than a failure.
    return { status: 200, body: unavailable(MONGO_ONLY[key]) };
  }

  const url = { searchParams };
  const out = await handler(url, body);
  // The current price only — see HISTORY_FIELDS.
  if (NO_HISTORY_ROLES.has(me?.role) && HISTORY_ROUTES.has(key)) {
    return { status: 200, body: stripHistory(out) };
  }
  return { status: 200, body: out };
}
