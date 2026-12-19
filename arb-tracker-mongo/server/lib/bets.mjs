import { coll } from './mongo.mjs';
import { COUNTER_ENTRY, SATELLITE_SKEW_MS, VOID_BET } from './betVocab.mjs';
import { betsConfigured, betsDb } from './betsMongo.mjs';
import { cachedBoard, eventById, mirrorFixtureDoc } from './queries.mjs';

/**
 * Bets placed on one fixture, by brand.
 *
 * Three brands, two collections, two different join keys — and the bridge
 * between the odds world and the bets world is `gutsys_sport.event_mapping`,
 * which carries one row per (optic fixture, provider):
 *
 *   Swiftbet  optic fixture -> provider "swift" -> a gutsy UUID
 *                           -> gutsy.bets.derived.legs_event_ids   (indexed)
 *   Mybet     optic fixture -> provider "mybet" -> a numeric event id
 *   Multis                  -> the same numeric id
 *                           -> gutsy.multi_bets.event_identifier   (NOT indexed)
 *
 * Mybet and Multis are the same collection, split on `transaction_licenseid`.
 */

/**
 * Bet timestamps are Sydney wall-clock with a `Z` stuck on the end.
 *
 * `gutsy.bets.bet_time` and `multi_bets.transaction_date` both store the local
 * reading rather than the instant: at 11:57 AEDT the newest rows read
 * `11:47:31Z` and `11:55:15Z`, while `multi_bets._synced_at` — written by the
 * scraper itself — correctly read `00:56:20Z`. So the clock is right and the
 * zone is a lie, and the browser then renders it in the viewer's zone and adds
 * the eleven hours a second time: a bet struck at 10:40am displayed as 21:40.
 *
 * Reinterpreted here rather than shifted by a constant, because the offset is
 * +11 in daylight saving and +10 outside it — a fixed subtraction would be an
 * hour out for half the year, which is worse than being eleven hours out all of
 * it, since nobody would notice.
 *
 * The right fix is upstream, in whatever writes these. This keeps the page
 * honest until that happens; when it is fixed, these calls come out.
 */
const BET_TZ = 'Australia/Sydney';
const TZ_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: BET_TZ, hour12: false,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

/**
 * How far ahead of UTC the Sydney clock reads at a given instant.
 *
 * Computed on whole seconds and rounded to whole minutes, because
 * `formatToParts` has no milliseconds: comparing a second-precision reading
 * against a millisecond-precision instant folds the remainder into the offset,
 * and applying that twice moved 11:55:15.483 to 00:55:16.449. Every real zone
 * offset is a whole number of minutes.
 */
function tzOffsetMs(instantMs) {
  const whole = Math.floor(instantMs / 1000) * 1000;
  const p = Object.fromEntries(
    TZ_PARTS.formatToParts(new Date(whole))
      .filter((x) => x.type !== 'literal')
      .map((x) => [x.type, Number(x.value)]),
  );
  const raw = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - whole;
  return Math.round(raw / 60_000) * 60_000;
}

/** A stored wall-clock reading -> the instant it actually happened. */
export function betInstant(v) {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  const naive = d.getTime();
  // Two passes so a timestamp inside a DST transition resolves to the offset
  // that applies at the real instant, not the naive one.
  let off = tzOffsetMs(naive);
  off = tzOffsetMs(naive - off);
  return new Date(naive - off);
}

/** Nothing before this is trusted — 2022 was anomalous and is ignored everywhere. */
const BET_CUTOFF = new Date('2023-01-01T00:00:00.000Z');

/*
 * A guard against a runaway read, not a filter.
 *
 * The old 400 was doing the second job without saying so and silently dropped
 * two thirds of a tip-off window. Now that the query asks for the fixture's
 * own name, a game's satellites number in the dozens, so this only ever fires
 * if something has gone wrong upstream.
 */
const SATELLITE_SCAN_CAP = 5000;

/** Cap per brand — an event page is a summary, not an export. */
const MAX_PER_BRAND = 300;

const iso = (v) => (v instanceof Date ? v.toISOString() : v ?? null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The gutsy ids this fixture maps to, per provider. */
async function mappingFor(fixtureId) {
  const rows = await (await coll('eventMapping'))
    .find({ optic_fixture_id: fixtureId })
    .project({ _id: 0, gutsy_event_id: 1, provider: 1, confidence: 1 })
    .toArray();
  const out = {};
  for (const r of rows) {
    // Several mappings can exist for one fixture; keep the most confident.
    const prev = out[r.provider];
    if (!prev || (r.confidence ?? 0) > (prev.confidence ?? 0)) out[r.provider] = r;
  }
  return out;
}

/**
 * A result stamped before the event started is not a result.
 *
 * Bet adc63185 on Clippers v Lakers showed "Lost" while swiftbet's own
 * `bet_status` said "Unresulted" and its P&L was zero. Our settlement had
 * stamped it `resultAt` 01:09Z for a game that started at 02:40Z — ninety-one
 * minutes before a ball was thrown — with `resultVia: "sibling"`, meaning it
 * was inferred from another bet rather than from an outcome.
 *
 * It is not one row. Of 238 settled sport bets over seven days every single
 * one came via `sibling`, and 237 of them were stamped before their first leg
 * began. Whatever is wrong with that path upstream, a bet cannot be settled
 * before its event starts, and this page should not repeat the claim.
 *
 * Only the clock is checked, not the method: a sibling settlement AFTER the
 * game is a perfectly good inference and the reason the stamp exists at all.
 */
function settledTooEarly(bet) {
  const at = Date.parse(bet?.enrichment?.resultAt);
  if (!Number.isFinite(at)) return false;
  /*
   * The legs' own `event_time`, NOT `derived.minLegEventTime`.
   *
   * That derived field is shifted: on bet f970a559 it reads 12:28Z for a race
   * whose leg says 01:28Z — eleven hours out, the same local-time-in-a-UTC-
   * field confusion that `transaction_date` has. Comparing a true-UTC stamp
   * against it would have called every settlement made within eleven hours of
   * the event "too early", which is most of the correct ones. The legs are in
   * real UTC and are what the brand itself resulted against.
   */
  let start = Infinity;
  try {
    const legs = typeof bet.legs === 'string' ? JSON.parse(bet.legs) : bet.legs;
    for (const l of Array.isArray(legs) ? legs : []) {
      const t = Date.parse(l?.event_time);
      if (Number.isFinite(t)) start = Math.min(start, t);
    }
  } catch {
    return false;
  }
  return Number.isFinite(start) && at < start;
}

/**
 * Swiftbet's own bet-type vocabulary, in the words the rest of the page uses.
 *
 * They arrive lowercase and from a different dictionary — `sport`, `multi`,
 * `sgm`, `srm`, plus the racing exotics — and landed in the same column as
 * mybet's `Single` / `Multi` / `SGM`. One fixture's Bets tab read
 * "multi 60, sgm 3, sport 4" beside "Multi 19, SGM 6, Single 4": the same
 * three ideas, spelled two ways, in one table.
 *
 * Where the concepts line up they take the shared word. Where they do not —
 * a trifecta is not a single, and swiftbet's racing book is most of this
 * collection — they keep their own name, properly cased. Anything unmapped
 * passes through capitalised rather than being forced into a shape it is not.
 */
const SWIFT_TYPE = {
  sport: 'Single',
  multi: 'Multi',
  sgm: 'SGM',
  srm: 'SRM',
  win: 'Win',
  place: 'Place',
  eachway: 'Each Way',
  exacta: 'Exacta',
  quinella: 'Quinella',
  trifecta: 'Trifecta',
  firstfour: 'First Four',
  quaddie: 'Quaddie',
  double: 'Double',
};

const swiftType = (v) => {
  const raw = text(v);
  if (!raw) return null;
  return SWIFT_TYPE[raw.toLowerCase().replace(/[^a-z]/g, '')] ?? raw[0].toUpperCase() + raw.slice(1);
};

/**
 * Swiftbet legs are stored as a JSON *string*. Pull the selection text for the
 * leg that names this event, falling back to the first leg — a single's only
 * leg is the one we want, and for a multi it is the best label we have.
 */
function swiftSelection(bet, gutsyEventId) {
  let legs;
  try {
    legs = typeof bet.legs === 'string' ? JSON.parse(bet.legs) : bet.legs;
  } catch {
    return { selection: null, market: null, legCount: null };
  }
  if (!Array.isArray(legs) || legs.length === 0) {
    return { selection: null, market: null, legCount: 0 };
  }
  const leg = legs.find((l) => l?.event_id === gutsyEventId) ?? legs[0];
  const sel = leg?.selections?.[0];
  const data = sel?.selection_data?.[0];
  return {
    // market_name is the source of truth — market_type mislabels head-to-head
    // markets as Draw No Bet.
    market: data?.market_name ?? null,
    selection: data?.name ?? leg?.event_name ?? null,
    legCount: legs.length,
  };
}

/**
 * Settlement and cancellation records, which are not bets.
 *
 * mybet and multis write the two halves of a settled bet as separate rows that
 * point at each other — "Return @<br>Tkt 6488300" is the bet, staked and struck
 * before the jump; "Return of<br>Tkt: 6486431" is the return, stake 0, written
 * at settlement. Both carry the same event, selection and price, so a return
 * reads as a second identical bet and the fixture showed each settled bet
 * twice.
 *
 * Matched on the status, not a zero stake, which does not separate them: 65
 * counter-entries carry a non-zero amount and 13 real bets carry none.
 */
// Moved to a module that imports nothing, to break an import cycle — see
// betVocab.mjs. Imported AND re-exported: `export ... from` alone re-exports
// without binding the names locally, and this file uses SATELLITE_SKEW_MS
// itself, so that form left it undefined at the point of use.
export { COUNTER_ENTRY, SATELLITE_SKEW_MS, VOID_BET };

/**
 * Tidy a free-text field from either source. Swiftbet selections arrive padded
 * (" Kaleb Johnson Anytime "), and the Multis settlement status is stored as a
 * fragment of HTML ("Return of<br>Tkt: 6335418") — neither belongs on screen
 * as-is, and neither should reach the DOM carrying markup.
 */
function text(v) {
  if (v == null) return null;
  const out = String(v)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return out || null;
}

/** Result strings that mean the bet is finished and its P/L is real. */
const RESOLVED = /^(won|win|lost|loss|placed|void|refund|no return|return|rejected|cancel)/i;

/**
 * A bet the book turned down, or took back. It was never a bet: nothing was
 * staked and nothing can be paid. Said on the row, and kept out of every sum.
 */
const REJECTED = /^(rejected|cancel)/i;

/**
 * Is this bet settled?
 *
 * It matters because `pl` cannot be trusted until it is. On a finished NFL game
 * the feed had `pl = -24.03` against a leg still marked Unresulted, and `pl = 0`
 * against both a Won and a Lost bet — the settlement pass simply hadn't run.
 * Summing that field across a page produces a confident, wrong number, so an
 * unresolved bet reports no P/L at all rather than a placeholder.
 */
const isResolved = (result) => !!result && RESOLVED.test(result);

/** One row of the Bets tab, however it was stored. */
function normalise(o) {
  return {
    id: o.id,
    placedAt: o.placedAt,
    user: o.user,
    stake: num(o.stake),
    price: num(o.price),
    selection: text(o.selection),
    market: text(o.market),
    betType: text(o.betType),
    legCount: o.legCount ?? null,
    // Present only on a multi that carries them; null everywhere else.
    legs: o.legs ?? null,
    bonus: !!o.bonus,
    result: text(o.result),
    resolved: isResolved(text(o.result)),
    rejected: REJECTED.test(text(o.result) ?? ''),
    pl: REJECTED.test(text(o.result) ?? '') ? 0 : isResolved(text(o.result)) ? num(o.pl) : null,
    em: num(o.em),
    // The book's own event id and sport, so a row can link back to their page
    // — see src/lib/bookmakerUrl.ts. Null for swiftbet, whose URL shape is not
    // known and whose ids are UUIDs rather than the numeric ones mybet mints.
    eventId: o.eventId ?? null,
    sport: text(o.sport),
  };
}

/** Swiftbet: gutsy.bets, joined on the indexed legs_event_ids array. */
export async function swiftbetFor(db, gutsyEventId) {
  const rows = await db
    .collection('bets')
    .find({ 'derived.legs_event_ids': gutsyEventId, bet_time: { $gte: BET_CUTOFF } })
    .sort({ bet_time: -1 })
    .limit(MAX_PER_BRAND)
    .toArray();

  return rows.map((b) => {
    const { selection, market, legCount } = swiftSelection(b, gutsyEventId);
    return normalise({
      // The book's own event id — swiftbet's URL takes it directly.
      eventId: gutsyEventId,
      sport: null,
      id: b.bet_id ?? String(b._id),
      placedAt: iso(betInstant(b.bet_time)),
      // Never truncated: the whole point of showing a user id is being able to
      // go and look the account up.
      user: b.user_id ?? null,
      stake: b.bet_amount,
      price: b.odd,
      selection,
      market,
      betType: swiftType(b.bet_type ?? b.derived?.type),
      legCount,
      bonus: !!b.is_bonus,
      /*
       * The feed's own leg result first: `enrichment.result` is this app's
       * settlement stamp and is absent on the overwhelming majority of rows
       * (129 of 134 on the fixture this was built against).
       *
       * Both are discarded when the stamp predates the event — see
       * settledTooEarly — and the brand's own word is used instead, which for
       * a game that has not been played is "Unresulted".
       */
      /*
       * The bet's own status first where it says the bet was refused. The leg
       * of a rejected bet goes on reading "Unresulted" for ever, which is what
       * two singles of 27,000 and 10,000 dollars on Frosinone v Lazio showed
       * as: open bets that Swiftbet had never taken.
       */
      result: REJECTED.test(String(b.bet_status ?? ''))
        ? 'Rejected'
        : settledTooEarly(b)
          ? text(b.bet_status) ?? null
          : b.derived?.legs_breakdown?.[0]?.result ?? b.enrichment?.result ?? null,
      pl: b.pl,
      em: b.enrichment?.emPercent,
    });
  });
}

/**
 * The market a slip names: everything before the match in its event string.
 *
 * Only on a satellite event. On the base event that leading segment is the
 * competition ("NBA - Los Angeles Lakers v Sacramento Kings"), and calling that
 * the market would be worse than the generic bet type it replaces.
 */
/**
 * Words that mark a string as naming a MARKET rather than a team.
 *
 * Moved here from ticker.mjs, where it was declared and never used, to settle
 * the one question `marketFromSlip` has to answer.
 *
 * The list was written for basketball and soccer and had no word for the
 * gridiron or AFL stat markets. Bet 6842697 is seven legs on Eagles v
 * Commanders — "Receiving Yards 20+", "Rushing Yards 20+", "Passing Yards
 * 200+" — and every one of them read as a competition, so the leg had no
 * market and the stats tab, which skips a market-less leg as a head-to-head,
 * showed none of them. Over 60 days of SGM legs the words below were missing
 * from 3,902 "Disposals N+" legs, 1,681 yardage legs and 56 "Race to N";
 * every other rejected segment really was a competition.
 *
 * "Tri-Bet" with a hyphen was also rejected: `tri ?bet` allows a space only.
 */
const MARKETY =
  /\b(quarter|half|period|inning|set|game|total|over|under|handicap|line|spread|margin|score|winner|result|tri[ -]?bet|double|alternate|player|points|goals|runs|first|last|anytime|odd|even|btts|draw|yards|disposals|touchdowns?|tries|try|tackles|receptions|assists|rebounds|threes|race to|exact)\b/i;

/**
 * Does this leading segment read as a market?
 *
 * The vocabulary above, OR a stated threshold: "Disposals 20+", "Receiving
 * Yards 20+", "Player to Score 15+ Points" all carry an "N+", and no
 * competition does — none of the ~2,350 distinct competition segments seen on
 * legs over 14 days — so the threshold alone is proof, whatever the stat is
 * called.
 */
const readsAsMarket = (s) => MARKETY.test(s) || /\d+\s*\+/.test(s);

/**
 * The market a slip names, from its own event string.
 *
 * mybet writes "<market> - <match>" on a per-market event and the bare match on
 * the base one, so the market is the string with its last " - " segment removed.
 *
 * This used to require the event to have been gathered as a SATELLITE, and
 * returned null otherwise — which meant a per-market event that the sibling
 * search had not picked up fell back to `bet_type` and lost its market
 * entirely. Bet 6667932 is the case: event_string "HT-FT Double - Nottingham
 * Forest vs Arsenal", selections "Arsenal - Arsenal", bet_type "Win". The
 * market read "Win", and because it read "Win" the bet was priced against the
 * full-match moneyline — a 2.26 half-time/full-time double compared with a 1.57
 * close on a different market. "Arsenal - Arsenal" is not malformed; it is the
 * correct notation for the double.
 *
 * The satellite gate was standing in for a real question: whether that leading
 * segment is a market or half of "Team - Team", which is what a base event
 * looks like when the dash is the separator. MARKETY answers it directly —
 * "HT-FT Double", "First Tryscorer" and "Alternate Winning Margin" read as
 * markets, "Nottingham Forest" and "Manchester United" do not. A known
 * satellite is still trusted on its own, since being one is proof.
 */
/**
 * A multi's legs, each as its own market and selection.
 *
 * A Same Game Multi arrives as one row whose `selections` is every leg run
 * together with slashes — "Los Angeles Lakers / Jrue Holiday (Portland Trail
 * Blazers) / Scoot Henderson (Portland Trail Blazers)" — and whose
 * `event_string` is the markets run together the same way. As one row it is
 * unreadable and ungroupable: bet 6772218 is a Lakers moneyline and two
 * different players to score 15+, and there is no single market it belongs
 * under.
 *
 * Each leg carries its own description and its own price, so each can be its
 * own row. The leg's market is the leading segment of `multileg_evetdescription`
 * with the match taken off the end — the same rule `marketFromSlip` uses, and
 * with the same guard: on a plain head-to-head leg that segment is the
 * COMPETITION ("NBA - Portland Trail Blazers vs Los Angeles Lakers"), so it is
 * only called a market when it reads like one.
 */
/**
 * Single, SGM or Multi, decided by the LEGS rather than by a flag.
 *
 * The rule is what the bet contains: legs on one game is a Same Game Multi,
 * legs across games is a multi, one leg is a single. 6772218 is three legs all
 * on Portland v Lakers — an SGM. 6784963 is two legs on two different games —
 * a multi.
 *
 * This read `transaction_multid > 0 ? 'Multi' : sgm_flag ? 'SGM' : 'Single'`,
 * and every SGM also belongs to a multi ticket, so the first test always won
 * and the second was unreachable. Every one of 2,556 legged tickets over three
 * days came out "Multi"; 1,190 of them are SGMs.
 *
 * `sgm_flag` agrees with the legs on 2,554 of those 2,556, so it is a fine
 * answer and is used where there are no legs to read — but where there are,
 * the legs are the bet and the flag is a label on it.
 */
function betShape(row) {
  const legs = Array.isArray(row?.legs) ? row.legs : [];
  if (legs.length > 1) {
    const games = new Set(legs.map((l) => matchName(l?.multileg_evetdescription)).filter(Boolean));
    // No readable game names at all: fall back rather than call it a single.
    if (!games.size) return row.sgm_flag ? 'SGM' : 'Multi';
    return games.size > 1 ? 'Multi' : 'SGM';
  }
  if (legs.length === 1) return 'Single';
  // No legs: the slip's own flags are all there is.
  return row.transaction_multid > 0 ? 'Multi' : row.sgm_flag ? 'SGM' : 'Single';
}

function multiLegs(row, onFixture) {
  if (!Array.isArray(row?.legs) || !row.legs.length) return null;
  const out = [];
  // A ticket none of whose legs reads as this fixture came in by its event id,
  // under a name we do not recognise: say nothing rather than drop them all.
  if (onFixture && !row.legs.some(onFixture)) onFixture = null;
  for (const leg of row.legs) {
    const parts = String(leg?.multileg_evetdescription ?? '').split(' - ');
    const lead = parts.length > 1 ? parts.slice(0, -1).join(' - ').trim() : '';
    out.push({
      market: lead && readsAsMarket(lead) ? lead : null,
      selection: leg?.multileg_outcome ?? null,
      price: Number.isFinite(Number(leg?.multileg_dividend)) ? Number(leg.multileg_dividend) : null,
      sport: leg?.multileg_sport ?? null,
      /*
       * Whether this leg is on the fixture being looked at.
       *
       * A multi is attached to a fixture by ONE of its legs and arrives with
       * all of them. Ticket 7218813 has Luka Doncic 25+ points and four NFL
       * anytime touchdown legs; on the Thunder v Lakers page "James Cook
       * (Buffalo Bills)" found Bronny James by surname and listed him under
       * Anytime Touchdown Scorer. Null when the fixture's teams are unknown.
       */
      here: onFixture ? onFixture(leg) : null,
    });
  }
  return out.length ? out : null;
}

function marketFromSlip(row, satellites) {
  const parts = String(row.event_string ?? '').split(' - ');
  if (parts.length < 2) return null;
  parts.pop();                                   // the match itself
  const market = parts.join(' - ').trim();
  if (!market) return null;
  const known = satellites?.has(Number(row.event_identifier));
  return known || readsAsMarket(market) ? market : null;
}

/** The match a slip names: the last " - " segment of its event string. */
const matchName = (v) => {
  const parts = String(v ?? '').split(' - ');
  const last = parts.length > 1 ? parts[parts.length - 1] : v;
  return String(last ?? '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ').replace(/\bvs\b/g, 'v').trim();
};

/**
 * Every mybet event id that is this same match.
 *
 * mybet mints a separate event id per MARKET — one for the match, then one
 * each for "Alternate Total Over", "1st Quarter - Line (1.5)", "First Set
 * Winner" and so on. Only the first carries a competition, so only the first is
 * ever mapped to a fixture, and asking for that id alone finds the bets struck
 * on the head-to-head and none of the rest. On this tennis fixture that was
 * every mybet and multis bet on the page.
 *
 * Siblings share a sport and a suspension time exactly, which is what gathers
 * them. But a slot can hold two different matches — twelve events at 05:45
 * covering both an ATP Shanghai tie and a WTA Suzhou one — so the fixture's own
 * name decides which belong here.
 *
 * Matched against each satellite's DESCRIPTION, which is where mybet writes the
 * match ("First Set Winner - Rigele Te vs Ilia Simakin"). Reading it off a bet
 * on the base event instead looked tidier and does not work: on this very
 * fixture every mybet bet sits on a satellite, so there was no bet on the base
 * event to learn the name from and nothing was gathered at all.
 */
async function siblingEventIds(db, baseId, fixtureId) {
  const base = await db.collection('mybet_events')
    .findOne({ _id: baseId }, { projection: { sport: 1, suspendAt: 1 } })
    .catch(() => null);
  if (!base?.suspendAt) return { ids: [baseId], satellites: new Set() };

  /*
   * A WINDOW, not an exact instant.
   *
   * Siblings mostly share a suspension time to the second, and requiring that
   * silently lost the ones that do not: across four days, 101 of 693 matches
   * carrying both a base and satellites had at least one satellite at a
   * different `suspendAt` — 554 of them. Tennis is the worst, drifting 5 to 35
   * minutes (every satellite on Davidovich Fokina v Tiafoe sat 35 minutes
   * early, all five on Medvedev v Svrcina fifteen minutes early), and the cost
   * was the whole side-market half of a fixture's bets missing from this page:
   * De Minaur v Khachanov showed 0 mybet bets and two multis while the ticker
   * had First Set Winner bets on it.
   *
   * Ninety minutes, because the thing a wider window would wrongly catch is a
   * REMATCH — the same two sides meeting again, whose description matches
   * perfectly and which only the clock separates. Those are hours or days
   * apart: the same survey found cricket satellites 4,320 minutes out and
   * baseball 1,260, which are a later session and the second of a doubleheader,
   * not this match. Ninety covers every tennis drift observed and reaches
   * neither of those.
   *
   * The name check below is what makes the window safe at all, and stays.
   */
  /*
   * The fixture FIRST, because its team names narrow the query.
   *
   * This used to read the whole time slot and sift it in memory under a
   * `.limit(400)`, which was not a cap on anything — mybet mints a satellite
   * per market per game, so a busy NBA tip-off window holds 1,075 events in
   * ±90 minutes. Bet 6784813 was on "Player to Make 2+ Assists - Oklahoma City
   * Thunder vs Dallas Mavericks", event 3916804, sitting at position 758 of
   * 1,075. It was never read, so the bet never reached the page, and nothing
   * anywhere said a limit had been hit.
   *
   * Asking for the ones that NAME this fixture turns a thousand-row scan into
   * a handful, and the limit stops being load-bearing. The name test below
   * still decides; this only stops the database sending rows that cannot pass
   * it.
   */
  /*
   * The board first, the mirrored schedule second.
   *
   * All this needs is two team names, and `eventById` on the API path needs
   * the entire board to supply them — so when the odds surface was rate
   * limited, every mybet bet disappeared from every event page. A fixture's
   * name does not depend on anybody quoting it, and the mirror has it.
   */
  const fixture =
    (await eventById(fixtureId).catch(() => null)) ??
    (await mirrorFixtureDoc(fixtureId).catch(() => null));
  if (!fixture) return { ids: [baseId], satellites: new Set() };
  const want = new Set(
    matchName(
      [
        fixture.home?.name ?? fixture.home ?? fixture.home_team ?? '',
        fixture.away?.name ?? fixture.away ?? fixture.away_team ?? '',
        fixture.name ?? fixture.event_name ?? '',
      ].join(' '),
    )
      .split(' ')
      .filter((t) => t.length > 2),
  );
  if (!want.size) return { ids: [baseId], satellites: new Set() };

  /*
   * Longest words first: "mavericks" and "thunder" identify the game, "city"
   * and "the" do not. Two is enough to find the satellites and short enough
   * that an unusual spelling of one side cannot hide the pair.
   */
  const probe = [...want]
    .sort((a, b) => b.length - a.length)
    .slice(0, 2)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

  const at = new Date(base.suspendAt).getTime();
  const slot = await db.collection('mybet_events')
    .find({
      sport: base.sport,
      suspendAt: {
        $gte: new Date(at - SATELLITE_SKEW_MS),
        $lte: new Date(at + SATELLITE_SKEW_MS),
      },
      ...(probe.length ? { description: { $regex: probe.join('|'), $options: 'i' } } : {}),
    })
    .project({ _id: 1, description: 1, league: 1 })
    .limit(SATELLITE_SCAN_CAP)
    .toArray()
    .catch(() => []);
  const satellites = slot.filter(
    (e) => Number(e._id) !== baseId && (!e.league || String(e.league).trim() === '-'),
  );
  if (!satellites.length) return { ids: [baseId], satellites: new Set() };

  const mine = satellites.filter((e) => {
    const got = matchName(e.description);
    if (!got) return false;
    let hit = 0;
    for (const t of want) if (got.includes(t)) hit++;
    return hit / want.size >= 0.6;
  });
  return { ids: [baseId, ...mine.map((e) => Number(e._id))], satellites: new Set(mine.map((e) => Number(e._id))) };
}

/**
 * Mybet and Multis: gutsy.multi_bets, split on the licence.
 *
 * Served by `{event_identifier: 1, transaction_date: -1}`, which answers the
 * lookup and the sort together — 28ms, and 11 index keys examined to return 11
 * rows. Before that index existed this was a 46-second scan of 5.7M documents
 * and had to be bounded to a date window around the jump; it no longer is, so
 * a bet placed months early is found like any other.
 */

/**
 * Legged multis for ONE fixture, found by the text of their legs.
 *
 * These tickets have no join key. A multi carries `event_identifier` 0 — 0 of
 * 670,314 of them have a real one — and the legs carry no event id either,
 * only the ticket's own multi id repeated. The single link to a fixture is the
 * last " - " segment of `multileg_evetdescription`, which is the match.
 *
 * The window is generous FORWARD, and that is the whole lesson of this
 * function. Bets are struck late — of 13,295 legged tickets, 94.1% go on
 * within six hours of their first leg — so the obvious window is a short one
 * ending at the jump. It found nine tickets here where there are forty-one,
 * because `startsAt` on this fixture is 00:00Z: a date with no time on it. The
 * legs know better (they carry their own event date, 665 minutes later), so
 * the six hours of real betting before the real tip fell outside a window that
 * closed six hours after a placeholder. 44 of the board's 1,921 fixtures start
 * at exactly midnight UTC, so this is not one bad row.
 *
 * Hence -48h/+30h: it covers a start time that is out by half a day and still
 * pulls only ~1,600 tickets in 0.8s. Stretching it to -60/+36 pulls half as
 * many again and finds not one more ticket.
 *
 * This replaced a board-wide index held in module state, which was the right
 * shape for a long-lived server and the wrong one for this: each request can
 * land on a different instance, so the index was perpetually cold for whoever
 * asked and the page kept promising multis it was never going to have. It was
 * also keyed on the match NAME alone, which would have put a later rematch of
 * the same two teams on this fixture's page. Matching the date is what rules
 * that out, and this does it by construction.
 */
const LEG_WINDOW_BACK_MS = 48 * 36e5;
const LEG_WINDOW_FWD_MS = 30 * 36e5;
const LEG_GAME_TOLERANCE_MS = 14 * 36e5;

/** Only what `normalise` and `multiLegs` read — the rest of the doc is not kept. */
const LEG_PROJECTION = {
  _id: 0, transaction_id: 1, transaction_date: 1, transaction_licenseid: 1,
  transaction_multid: 1, user_accountID: 1, amount_bet: 1, price: 1, selections: 1,
  event_string: 1, event_identifier: 1, sport_name: 1, bet_status: 1, bet_type: 1,
  bet_result: 1, bonus_bet: 1, sgm_flag: 1, legs: 1,
};

/**
 * The fixture's start, and the test for "this leg is on this fixture": the
 * leg names this pairing, and its own event time is this game's and not a
 * back-to-back's. Null when the fixture has no teams or start to test against.
 */
async function legTestFor(fixtureId) {
  if (!fixtureId) return null;
  const ev = await eventById(fixtureId).catch(() => null);
  const start = Date.parse(ev?.startsAt);
  if (!ev?.home || !ev?.away || !Number.isFinite(start)) return null;

  const home = matchName(ev.home);
  const away = matchName(ev.away);
  if (!home || !away) return null;
  // Both ways round: the slip does not agree with us about who is at home.
  const want = new Set([`${home} v ${away}`, `${away} v ${home}`]);
  const onThisGame = (leg) => {
    const t = betInstant(leg?.multileg_outcomedate)?.getTime();
    return !Number.isFinite(t) || Math.abs(t - start) <= LEG_GAME_TOLERANCE_MS;
  };
  return { start, onFixture: (leg) => want.has(matchName(leg?.multileg_evetdescription)) && onThisGame(leg) };
}

async function leggedFor(db, test) {
  if (!test) return [];
  const { start, onFixture } = test;

  const rows = await db.collection('multi_bets').find({
    transaction_date: {
      $gte: new Date(Math.max(start - LEG_WINDOW_BACK_MS, BET_CUTOFF.getTime())),
      $lte: new Date(start + LEG_WINDOW_FWD_MS),
    },
    'legs.0': { $exists: true },
    bet_status: { $not: COUNTER_ENTRY },
    bet_type: { $not: VOID_BET },
  }).project(LEG_PROJECTION).toArray();

  /*
   * The leg has to be on THIS game, not just this pairing.
   *
   * The placed-time window above was meant to rule out a rematch, and it does
   * when the rematch is weeks away. It does not for a back-to-back: Minnesota
   * hosted Portland on 17 and on 18 Nov 2026, and every ticket struck for the
   * first game sat inside the second game's window too, so it was listed on
   * both. That turned into a wrong call once the page started flagging
   * players who sat out: Deni Avdija played the first night (27 points) and
   * not the second, and bets placed on the first were marked for voiding on
   * the second's page.
   *
   * Each leg carries its own event time (`multileg_outcomedate`, in the same
   * wall-clock-as-UTC form as transaction_date, hence betInstant). Fourteen
   * hours either side separates two games a day apart and still allows the
   * fixtures whose `startsAt` is a midnight placeholder eleven hours off the
   * real tip. A leg with no readable time is kept, as before.
   */
  return rows.filter((r) => (r.legs ?? []).some(onFixture));
}

export async function multiBetsFor(db, eventId, fixtureId) {
  const numericId = Number(eventId);
  const joinable = Number.isFinite(numericId) && numericId !== 0;

  /*
   * Two ways in, because the slips arrive in two shapes.
   *
   * A single names its event, so it joins on `event_identifier` like anything
   * else. A multi carries 0 there and names its events only in leg text, so it
   * comes from the leg index instead — see buildLegIndex. A fixture needs both:
   * without the first it loses every single, without the second it loses every
   * multi, and on a fixture with a box score the multis are the larger half by
   * a factor of about twenty-five.
   */
  let satellites = new Set();
  let rows = [];
  if (joinable) {
    const sib = await siblingEventIds(db, numericId, fixtureId);
    satellites = sib.satellites;
    rows = await db
      .collection('multi_bets')
      .find({
        event_identifier: { $in: sib.ids },
        transaction_date: { $gte: BET_CUTOFF },
        bet_status: { $not: COUNTER_ENTRY },
        bet_type: { $not: VOID_BET },
      })
      .sort({ transaction_date: -1 })
      .limit(MAX_PER_BRAND * 2)
      .toArray();
  }

  const legTest = await legTestFor(fixtureId);
  const legged = await leggedFor(db, legTest);
  if (legged.length) {
    // A ticket can in principle arrive down both paths; the id decides.
    const seen = new Set(rows.map((r) => r.transaction_id));
    for (const r of legged) {
      if (seen.has(r.transaction_id)) continue;
      seen.add(r.transaction_id);
      rows.push(r);
    }
    rows.sort((a, b) => new Date(b.transaction_date) - new Date(a.transaction_date));
  }
  if (!rows.length) return { mybet: [], multis: [] };

  // Enrichment lives in a sidecar keyed by transaction_id (the scraper
  // re-syncs the bets wholesale, so it can't be written in place).
  const ids = rows.map((r) => r.transaction_id).filter((v) => v != null);
  const em = new Map();
  if (ids.length) {
    const enr = await db
      .collection('multi_bets_enrichment')
      .find({ transaction_id: { $in: ids } })
      .project({ _id: 0, transaction_id: 1, enrichment: 1 })
      .toArray();
    for (const e of enr) em.set(e.transaction_id, e.enrichment);
  }

  const out = { mybet: [], multis: [] };
  for (const r of rows) {
    const e = em.get(r.transaction_id);
    const bet = normalise({
      id: String(r.transaction_id ?? r._id),
      placedAt: iso(betInstant(r.transaction_date)),
      user: r.user_accountID != null ? String(r.user_accountID) : null,
      stake: r.amount_bet,
      price: r.price,
      selection: r.selections ?? null,
      /*
       * What the bet is actually ON.
       *
       * `bet_type` alone called every mybet total a "Win": the slip runs the
       * market into `event_string` ("Alternate Total Over - Charlotte Hornets -
       * Charlotte Hornets v Brooklyn Nets") and leaves bet_type generic. The
       * leading segment is the market when the event is one of mybet's
       * market-specific satellites, and the competition when it is the base
       * event — same rule the ticker uses, see classifyLeadSegments.
       */
      market: marketFromSlip(r, satellites) ?? r.bet_type ?? null,
      // The book's own event id and sport, so the row can link back to their
      // page for this match — see src/lib/bookmakerUrl.ts.
      eventId: r.event_identifier != null ? String(r.event_identifier) : null,
      sport: r.sport_name ?? null,
      betType: betShape(r),
      legCount: Array.isArray(r.legs) && r.legs.length ? r.legs.length : null,
      // The legs themselves, so a multi can be read leg by leg — see multiLegs.
      legs: multiLegs(r, legTest?.onFixture),
      // A non-zero bonus_bet is what marks a bonus stake here, not a flag.
      bonus: !!r.bonus_bet,
      result: e?.result ?? r.bet_status ?? null,
      pl: r.bet_result,
      em: e?.emPercent,
    });
    const bucket = r.transaction_licenseid === 'MultisComAu' ? 'multis' : 'mybet';
    if (out[bucket].length < MAX_PER_BRAND) out[bucket].push(bet);
  }
  return out;
}

/**
 * Every brand's bets on one fixture, plus a per-brand note explaining an empty
 * list — "this fixture was never mapped to Mybet" and "nobody bet on it" look
 * identical otherwise, and they mean very different things.
 */
export async function betsForFixture(fixtureId) {
  const empty = (reason) => ({ bets: [], reason });
  const result = {
    configured: betsConfigured,
    swiftbet: empty('unmapped'),
    mybet: empty('unmapped'),
    multis: empty('unmapped'),
  };
  if (!betsConfigured || !fixtureId) {
    result.swiftbet = result.mybet = result.multis = empty('not-configured');
    return result;
  }

  const db = await betsDb();
  if (!db) return result;

  const mapping = await mappingFor(fixtureId);

  const jobs = [];
  if (mapping.swift?.gutsy_event_id) {
    jobs.push(
      swiftbetFor(db, mapping.swift.gutsy_event_id).then((bets) => {
        result.swiftbet = { bets, reason: bets.length ? null : 'none' };
      }),
    );
  }
  /*
   * Run even with no mybet mapping. The event-id join needs one, but the leg
   * index does not — it finds tickets by the text of their legs — so a fixture
   * mapped to swift alone, or to nothing, can still have multis on it.
   */
  {
    jobs.push(
      multiBetsFor(db, mapping.mybet?.gutsy_event_id ?? 0, fixtureId).then(({ mybet, multis }) => {
        const unmapped = !mapping.mybet?.gutsy_event_id;
        result.mybet = { bets: mybet, reason: mybet.length ? null : unmapped ? 'unmapped' : 'none' };
        result.multis = { bets: multis, reason: multis.length ? null : unmapped ? 'unmapped' : 'none' };
      }),
    );
  }

  await Promise.all(jobs);
  return result;
}
