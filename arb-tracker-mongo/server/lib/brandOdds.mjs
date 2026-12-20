/**
 * Our own two brands' prices for one fixture, in the shape the grid reads.
 *
 * The event page compares the field; it could not show what WE are offering on
 * the same selections, which is the first thing anyone asks of it. Both brands
 * are already joined to a fixture by `event_mapping` — the same link the ticker
 * uses to place a bet — so the prices are reachable wherever that link exists.
 *
 * The two stores could not be less alike:
 *
 *   swiftbet    `events.markets[]`, each a free-text `name` ("head to head",
 *               "handicap +2.5") with `selections[]` of `{name, odds}`. The
 *               names are the SAME vocabulary parseBetMarket already reads off
 *               bets, so that function does the market mapping here too rather
 *               than a second implementation of it that drifts.
 *   mybet       one flat `match` object: AWin/BWin/Draw, ALine/ALineDiv,
 *               TotalOver/OverDiv. No market names at all, so it is emitted
 *               directly.
 *
 * Nothing is invented. A market we cannot place confidently is left out, and a
 * column with no price never appears at all — see OPTIONAL_BOOKS on the client,
 * which renders a book only when a row carries a price for it.
 */
import { coll, mirrorConfigured } from './mongo.mjs';
import { apiBrandMarkets, apiMybetMarkets } from './sportApi.mjs';
import { betsConfigured, betsDb, mybetDb } from './betsMongo.mjs';
import { parseBetMarket } from './ticker.mjs';

export const SWIFT_BOOK = 'swiftbet';
export const MYBET_BOOK = 'mybet';

const num = (v) => {
  const n = Number(v);
  // 0 is how both stores write "not offering this", and 1.0 is not a price.
  return Number.isFinite(n) && n > 1 ? n : null;
};

/*
 * Dates out of Mongo are BSON Dates; the client's OddsRow contract says
 * `current_at: string | null`, ISO. These rows are appended AFTER
 * serializeOdds has run on the surface's, so nothing else converts them.
 */
const iso = (v) => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null);

const norm = (s) =>
  String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
/**
 * Words that identify no club, dropped before the names are compared.
 *
 * Two kinds, and every one of these cost a whole side of a market:
 *
 *   the club noun   "Al Ahli FC" against mybet's "Al Ahli SC (Sau)" — the
 *                   same team, disagreeing only on which generic noun the
 *                   league files it under. Neither name is a subset of the
 *                   other while fc and sc are in them.
 *   the country tag mybet suffixes a parenthesised country where two leagues
 *                   share a name: "(Sau)", "(Qat)", "(Uae)", "(Irn)". The feed
 *                   never does.
 *
 * Only the generic half goes. "Al Ahli" and "Al Ain" still do not match each
 * other after this, which is the point: it makes the test less brittle without
 * making it less specific, and sideOfName still refuses anything ambiguous.
 */
const NOISE = new Set([
  'fc', 'sc', 'cf', 'afc', 'sk', 'fk', 'ac', 'cd', 'cs', 'sv', 'club', 'kulubu', 'kulup',
  'sau', 'qat', 'uae', 'irn', 'ksa', 'eng', 'esp', 'ita', 'ger', 'fra', 'bra', 'arg',
]);

const words = (s) => {
  const all = norm(s).split(/[^a-z0-9]+/).filter(Boolean);
  const kept = all.filter((w) => !NOISE.has(w));
  // Never strip a name down to nothing: a club genuinely called "FC" would
  // then match everything.
  return new Set(kept.length ? kept : all);
};

/**
 * Is this selection the home side, the away side, or neither?
 *
 * Directional subset, the same rule surnameSubset learned: every word of the
 * SHORTER name must appear in the longer one. The brands abbreviate where the
 * feed does not — mybet writes "Preston (Eng)" for "Preston North End" and
 * swiftbet "Boston Celtics -2.5" for "Boston Celtics" — and a symmetric test
 * matched a player to his own team.
 */
export function sideOfName(name, home, away) {
  const n = words(name);
  if (!n.size) return null;
  const fits = (team) => {
    const t = words(team);
    if (!t.size) return false;
    const [small, big] = n.size <= t.size ? [n, t] : [t, n];
    for (const w of small) if (!big.has(w)) return false;
    return true;
  };
  if (/\bdraw\b/.test(norm(name))) return 3;
  const h = fits(home);
  const a = fits(away);
  // Ambiguous is unusable: two teams whose names subset each other would put
  // the same price on both rows.
  if (h && a) return null;
  if (h) return 1;
  if (a) return 2;
  return null;
}

/**
 * Whether a brand lists the game the other way round from us.
 *
 * `pairs` is what the brand says: [{ name, side }] with side 1 for its home
 * and 2 for its away. Each name that can be placed on one of OUR teams votes,
 * and the brand's order is crossed when more of them land on the other side
 * than on their own. True means "its home is our away": anything that reads a
 * brand's Home/Away label has to be turned round. No evidence reads as not
 * crossed, which is the brand's word taken as it stands.
 *
 * Every read of a brand's own home/away goes through this. Swiftbet lists
 * neutral-site college games in its own order (Drake v Davidson was Davidson
 * v Drake there) and Mybet has had St Louis as home for a game in Utah, and
 * each time the label was trusted one team's price went on the other's row.
 */
export function brandCrossed(pairs, home, away) {
  let straight = 0;
  let crossed = 0;
  for (const p of pairs ?? []) {
    if (p?.side !== 1 && p?.side !== 2) continue;
    const ours = sideOfName(p.name, home, away);
    if (ours !== 1 && ours !== 2) continue;
    if (ours === p.side) straight++; else crossed++;
  }
  return crossed > straight;
}

/**
 * The last check before a brand's rows leave here: a row whose selection
 * names one of the two teams must be on that team's outcome.
 *
 * Whatever put it there, a price on the other team's row is worse than no
 * price: it reads as a 50% over on the arb tracker and as a wrong favourite
 * on the event page. Such a row is dropped and logged, so a new way of
 * getting a side wrong shows up as a gap and a log line, not as a wrong price.
 * Totals, yes/no markets and double chances name no single team and pass.
 */
function dropWrongSides(rows, home, away, fixtureId) {
  if (!home || !away) return rows;
  const bad = [];
  const kept = rows.filter((r) => {
    if (r.outcome_no !== 1 && r.outcome_no !== 2) return true;
    if (/double_chance|total|btts|odd_even/.test(String(r.market_id ?? ''))) return true;
    const named = sideOfName(r.selection ?? '', home, away);
    if ((named !== 1 && named !== 2) || named === r.outcome_no) return true;
    bad.push(r);
    return false;
  });
  if (bad.length) {
    const eg = bad[0];
    console.warn(`[brand-sides] ${fixtureId}: dropped ${bad.length} row(s) on the wrong team, e.g. ${eg.sportsbook} ${eg.market_id} "${eg.selection}" as outcome ${eg.outcome_no}`);
  }
  return kept;
}

/**
 * Draw no bet onto the head to head, in limited-overs cricket (see
 * limitedOversCricket). Where a book prices both, the head to head it named
 * as such is kept and its draw-no-bet copy dropped: one price per book and side.
 */
function dnbAsHeadToHead(rows, sport, league) {
  if (!limitedOversCricket(sport, league)) return rows;
  const has = new Set(rows.filter((r) => r.market_id === 'moneyline').map((r) => `${r.sportsbook}|${r.outcome_no}`));
  return rows.flatMap((r) => {
    if (r.market_id !== 'dnb') return [r];
    if (has.has(`${r.sportsbook}|${r.outcome_no}`)) return [];
    return [{ ...r, market_id: 'moneyline', market_name: 'Moneyline' }];
  });
}

/**
 * A double chance outcome in the other books' terms.
 *
 * The brands write it with their own short team names — "Atalanta Or Draw"
 * where every book on the grid has "Atalanta Bergamasca Calcio Or Draw" — and
 * with no canonical leg, so the grid had nothing but the text to group on and
 * drew our price on a row of its own under the market it belongs to. And
 * "Atalanta Or Genoa" fits neither team alone, so it found no outcome at all
 * and was dropped.
 *
 * Read as two halves, each a team or the draw, it is one of three legs. The
 * leg is what the grid keys on (`normalized_selection`), the label is the
 * fixture's own names, and the outcome number is the surface's order for the
 * three. Null when it is not recognisably one of them.
 */
const DC_ORDER = { home_draw: 1, draw_away: 2, home_away: 3 };
function doubleChance(name, home, away) {
  const text = String(name ?? '').trim();
  const code = { '1x': 'home_draw', x2: 'draw_away', 12: 'home_away' }[text.toLowerCase().replace(/\s+/g, '')];
  let leg = code ?? null;
  if (!leg) {
    const parts = text.split(/\s+or\s+|\s*[/&]\s*/i).filter(Boolean);
    if (parts.length !== 2) return null;
    const sides = new Set(parts.map((x) => (/^(the )?(draw|tie)$/i.test(x.trim()) ? 3 : sideOfName(x, home, away))));
    if (sides.has(null) || sides.size !== 2) return null;
    leg = sides.has(1) && sides.has(3) ? 'home_draw' : sides.has(2) && sides.has(3) ? 'draw_away' : 'home_away';
  }
  const selection = leg === 'home_draw' ? `${home} Or Draw` : leg === 'draw_away' ? `${away} Or Draw` : `${home} Or ${away}`;
  return { leg, selection, outcomeNo: DC_ORDER[leg] };
}

/** The grid's row shape. Only the fields buildMarkets actually reads. */
function row({ book, marketId, selection, normalized, outcomeNo, line, price, open, at, flucs, status }) {
  return {
    market_id: marketId,
    market_name: null,
    selection,
    // Null except where the brand's wording has been read onto a canonical
    // leg (double chance) — see doubleChance.
    normalized_selection: normalized ?? null,
    line: line ?? null,
    line_group: line == null ? null : Math.abs(line),
    /*
     * No `pair_key`. It is what fair.mjs de-vigs over, and OUR price is not a
     * competitor's opinion — blending it into the market's fair would move the
     * number we are measuring ourselves against toward ourselves. The grid
     * groups spreads by its own keyNum fallback when pair_key is absent.
     */
    pair_key: null,
    outcome_no: outcomeNo ?? null,
    is_main: true,
    sportsbook: book,
    is_lay: false,
    current_price: price,
    open_price: open ?? null,
    /*
     * The ladder, where the brand keeps one.
     *
     * swiftbet records a `price_history` on every selection — `{odds, ts}`,
     * median five points and up to a hundred and thirty — and it was being
     * dropped on the floor: our rows carried a price and nothing behind it, so
     * the grid's hover card had nothing to draw for the one book whose moves
     * are ours. The shape the card wants is `{p, t}`, which is all this is.
     *
     * It travels with the rest of HISTORY_FIELDS, so the roles that are served
     * the current price and no history keep getting exactly that.
     */
    flucs: flucs ?? [],
    // 'suspended' when the brand's own feed says the price cannot be taken.
    status: status ?? null,
    current_at: iso(at),
    open_at: null,
    close_price: null,
    closed_at: null,
  };
}

/* ------------------------------------------------------------------ swiftbet */

/*
 * A combination is not a selection, and swiftbet puts the combination in the
 * SELECTION where a bet puts it in the market.
 *
 * parseBetMarket rejects a combo by looking at the market string — "/" or the
 * word "and" — which is where a bet carries it. Swiftbet's is "Featured Same
 * Game Multis", 128 selections deep, with names like "Senators to win, Macklin
 * Celebrini to score" and "Over 5.5 goals & Over 1.5". None of those trip the
 * market test, and "Over 1.5" inside the text made them parse as team totals:
 * thirteen junk rows at 6.75, 19 and 23 on the Senators v Sharks grid.
 *
 * Comma and ampersand, not the word "and": "Bosnia and Herzegovina" is a team.
 */
const COMBO_MARKET = /same game|multi/i;
/*
 * Comma, ampersand or SLASH. The slash is swiftbet's "double result" and
 * "half time/full time": selections like "Miami RedHawks/Miami RedHawks",
 * whose market name carries neither "/" nor "and", so parseBetMarket's own
 * combo guard never sees it. The name then matches a team by subset and the
 * market's Draw routes the whole thing to moneyline_3way — a 9.00 row against
 * the field's 2.35.
 *
 * Still not the word "and": "Bosnia and Herzegovina" is a team.
 */
const COMBO_SELECTION = /,|&|\//;

/**
 * Where a drawn result belongs, which is not the same answer for every sport.
 *
 * A Draw in the selections used to send the whole market to `moneyline_3way`.
 * That is right for hockey and wrong for soccer, and the two failures look
 * nothing alike:
 *
 *   Hockey    swiftbet prices "head to head" (two-way, including overtime)
 *             AND a regulation three-way on the same game. They are different
 *             markets with different prices — Senators 1.68 against 2.08 — and
 *             filing both under `moneyline` put the regulation price on the
 *             field's overtime row.
 *   Soccer    there is only ONE match winner and it has a draw in it. The
 *             field files it under `moneyline`; we filed it under
 *             `moneyline_3way`, which for soccer is not even a market the grid
 *             defines — so our prices were dropped from the page entirely.
 *             Cricket's Test match winner is the same shape: TAB quotes South
 *             Africa / Draw / Australia under plain `moneyline`, and our
 *             three prices sat in a group of their own that the grid then hid
 *             for having only one book in it.
 *
 * So the question is not "is there a draw" but "can this sport end drawn in
 * normal time". Where it can, the drawable market IS the moneyline. Where it
 * cannot, a draw means someone is pricing regulation time separately.
 */
const DRAW_IS_A_RESULT = new Set([
  'soccer', 'cricket', 'rugbyleague', 'rugbyunion', 'aussierules', 'australianrules', 'handball',
]);

/** Sport arrives as either the surface slug or the display label. */
const sportKey = (s) => String(s ?? '').toLowerCase().replace(/[^a-z]/g, '');

/**
 * Two team prices that make a whole book on their own.
 *
 * mybet's NHL "Head to Head" lists Winnipeg 1.91 / Draw 4.00 / Islanders 1.82.
 * Read as one three-way market that is a 132% book, which nobody runs. The
 * two teams alone come to 107%: they are the ordinary head to head, overtime
 * included, and the draw is a separate price on a level score after sixty
 * minutes. All 135 NHL events opened in the last twenty days are this shape;
 * a real three-way has its two teams well under 100%.
 */
const teamsAloneAreABook = (a, b) => a > 1 && b > 1 && 1 / a + 1 / b >= 1;

/** The id for a head-to-head, given whether it carries a draw. */
const threeWayApplies = (sport, hasDraw) => hasDraw && !DRAW_IS_A_RESULT.has(sportKey(sport));

/**
 * Where a TWO-way price set belongs on a sport that can be drawn.
 *
 * It is not the moneyline. On a Sheffield Shield match — a first-class game
 * that can and often does end drawn — mybet quoted South Australia 1.80 and
 * Western Australia 1.94 and no draw at all: no `Draw` in `flucs`, none in
 * `opening`, just the always-present field sitting at zero. Two prices
 * covering a three-way result is a Draw No Bet, and the stake comes back if
 * it is drawn.
 *
 * Filed as `moneyline` it landed on the same row as TAB's actual Match Winner
 * (2.10, with the draw at 7.00) and the grid compared the two. A draw-no-bet
 * price is always the shorter of the pair — it is the same bet with one
 * outcome refunded — so ours read as far under the market when it was not the
 * same market.
 *
 * Only soccer and cricket, because they are the only two whose grids define a
 * `dnb` market to put it in. Rugby and Aussie Rules can be drawn too, but a
 * draw there is rare enough that books quote two ways and mean it, and there
 * is no draw-no-bet column on those pages to move the row into.
 */
const DNB_SPORTS = new Set(['soccer', 'cricket']);

/*
 * In one-day and T20 cricket draw no bet IS the head to head.
 *
 * A limited-overs game can only be drawn by rain or a tie, and a tie goes to
 * a super over in T20, so the books price it two ways and call it the match
 * winner: Optic's feed carries `moneyline` and no `dnb` for every ODI, T20I
 * and Big Bash game since 1 Dec 2026. Mybet calls the same two prices Draw No
 * Bet, so they sat in a row of their own beside nobody (South Africa v India
 * women's ODI, 12 Dec) and a bet on them matched nothing. They go on the head
 * to head row with everyone else's.
 *
 * Tests and the other multi-day formats keep it: there the draw is a real
 * result and draw no bet a different bet. A cricket league we cannot see
 * counts as limited overs, which nearly all of them are.
 */
const MULTI_DAY_CRICKET = /test|sheffield_shield|county_championship|four_day|first_class|ranji|plunket|quaid|logan|csa_four/;
export const limitedOversCricket = (sport, league) =>
  sportKey(sport).startsWith('cricket') && !MULTI_DAY_CRICKET.test(String(league ?? sport ?? '').toLowerCase());

/**
 * Which side a swiftbet selection is, from swiftbet's OWN team list.
 *
 * The event record names its teams and says which is Home and which is Away,
 * and a head-to-head selection is one of those names verbatim. Comparing the
 * selection against OUR names instead lost a side whenever the two brands
 * spell a club differently: Flamengo v Sesi Franca Basquete is "Flamengo Rio
 * De Janeiro" v "Sesi SP/Franca BC" on swiftbet, and "Sesi SP/Franca BC" has
 * no "basquete" in it, so the away price was dropped and the row showed one
 * outcome. The word test stays as the fallback for a selection that is not a
 * team name as written ("Flamengo (+2.5)" on a handicap).
 */
function swiftSide(name, ev, home, away) {
  const n = norm(name).replace(/\s*\([^)]*\)\s*$/, '').trim();
  const teams = (ev?.teams ?? []).filter((t) => t?.name);
  const mine = teams.find((t) => norm(t.name) === n);
  if (!mine) return null;
  /*
   * Which of OUR sides that team is, not which side Swiftbet lists it on. The
   * two disagree whenever Swiftbet has the game the other way round: Drake v
   * Davidson is "Davidson Wildcats vs Drake Bulldogs" there, so reading its
   * Home as our home put Drake's 2.45 against every other book's Davidson.
   * The team's own name decides; failing that, the other team's does (it is
   * whichever side its partner is not); Swiftbet's position is the last
   * resort, for a pair neither of whose names we can place.
   */
  const own = sideOfName(mine.name, home, away);
  if (own === 1 || own === 2) return own;
  const other = teams.find((t) => t !== mine);
  const theirs = other ? sideOfName(other.name, home, away) : null;
  if (theirs === 1 || theirs === 2) return 3 - theirs;
  const pos = String(mine.team_position ?? '').toLowerCase();
  if (pos === 'home') return 1;
  if (pos === 'away') return 2;
  return null;
}

/**
 * Whether Swiftbet's feed says a price cannot be taken.
 *
 * The market says "Open" and each selection "trading" or "suspended"; the
 * pause is nearly always on the selection. Neither stated reads as trading.
 */
export const swiftSuspended = (market, sel) =>
  (market?.status != null && !/^open$/i.test(String(market.status))) ||
  (sel?.status != null && !/^trading$/i.test(String(sel.status)));

function swiftRows(ev, { home, away, sport }) {
  const out = [];
  const at = ev?.scraped_at ?? null;
  for (const m of ev?.markets ?? []) {
    const mName = String(m?.name ?? '');
    if (!mName || COMBO_MARKET.test(mName)) continue;
    // Whether a draw makes this the three-way depends on the sport — see
    // DRAW_IS_A_RESULT. parseBetMarket offers both ids because a bet slip
    // never says which of the two it was; here the sport and the draw do.

    const hasDraw = (m?.selections ?? []).some((x) => /\bdraw\b/i.test(String(x?.name ?? '')));
    for (const s of m?.selections ?? []) {
      const price = num(s?.odds);
      if (price == null) continue;
      const sName = String(s?.name ?? '');
      // "Sesi SP/Franca BC" has a slash and is a team; the combo test only
      // applies to a selection that is not one of the event's own teams.
      if (COMBO_SELECTION.test(sName) && swiftSide(sName, ev, home, away) == null) continue;
      // A result-and-total double ("Cádiz and Over +1.5", "Draw and Under
      // +2.5") is two legs, not a team total: the "Over 1.5" in it parsed as
      // one, and 306 of every 1,470 of our prices were rows of a market no
      // other book's team total is. "and Over/Under", not the word "and":
      // "Bosnia and Herzegovina" is a team.
      if (/\band (over|under)\b/i.test(sName)) continue;
      /*
       * The bet parser decides the market, so a market it refuses — a player
       * prop, a combo, a period nothing prices — is refused here too. That is
       * the point of reusing it: the grid and the bet feed cannot disagree
       * about what "handicap +2.5" means.
       */
      const p = parseBetMarket(mName, sName, sport);
      if (!p?.marketIds?.length) continue;
      const dc = p.marketIds.some((id) => /double_chance/.test(id)) ? doubleChance(p.name || sName, home, away) : null;
      const outcomeNo =
        dc ? dc.outcomeNo
        : p.kind === 'total' ? (p.side === 'over' ? 1 : 2)
        : p.kind === 'btts' ? (/^yes$/i.test(p.name ?? '') ? 1 : /^no$/i.test(p.name ?? '') ? 2 : null)
        : swiftSide(sName, ev, home, away) ?? sideOfName(p.name || sName, home, away);
      if (outcomeNo == null) continue;
      const marketId = threeWayApplies(sport, hasDraw)
        ? (p.marketIds.find((id) => id.endsWith('_3way')) ?? p.marketIds[0])
        : p.marketIds[0];
      /*
       * Oldest first and only real prices. The card plots them in order and a
       * zero would drag the axis to the floor.
       */
      const ladder = (s?.price_history ?? [])
        .map((h) => ({ p: num(h?.odds), t: iso(h?.ts) }))
        .filter((h) => h.p != null && h.t)
        .sort((a, b) => new Date(a.t) - new Date(b.t));
      out.push(row({
        book: SWIFT_BOOK,
        marketId,
        selection: dc ? dc.selection : sName,
        normalized: dc?.leg,
        outcomeNo,
        line: p.line ?? null,
        price,
        // The first price it was ever seen at, which is what "vs open" means.
        open: ladder[0]?.p ?? null,
        at,
        flucs: ladder,
        status: swiftSuspended(m, s) ? 'suspended' : null,
      }));
    }
  }
  return out;
}

/* --------------------------------------------------------------------- mybet */

/**
 * The market as it stood just before mybet took it down.
 *
 * mybet does not suspend a live market, it ZEROES it: at kickoff every field in
 * `match` becomes 0 — prices, lines, the lot. 28,695 events past their start
 * time are in that state against 2,008 still priced, so for most of a match day
 * the live column would simply be blank.
 *
 * `flucs` keeps the way back: one array per field of `{v, at}`, ending in the
 * zero. Al Ahli's ALineDiv reads ...1.05 at 17:17:37Z, then 0 at 18:00:03Z —
 * and 18:00:03Z is 05:00:03 local against an outcomeAt of 05:00:00, so the zero
 * IS the kickoff. That gives both halves of what this needs: the last price
 * anyone could have taken, and the moment it stopped being available.
 *
 * Returns the last non-zero value per field plus `wentLiveAt`, the timestamp of
 * the zero that followed it — not `lastChangedAt`, which is only the last write
 * of any kind and drifts if anything changes afterwards.
 */
function beforeZero(ev) {
  const flucs = ev?.flucs;
  if (!flucs || typeof flucs !== 'object') return null;
  const vals = {};
  let wentLiveAt = null;
  for (const [field, hist] of Object.entries(flucs)) {
    if (!Array.isArray(hist) || !hist.length) continue;
    for (let i = hist.length - 1; i >= 0; i--) {
      if (Number(hist[i]?.v) === 0) continue;
      vals[field] = Number(hist[i].v);
      // The entry after the last good one is the zero that ended it. Only the
      // price fields date the kickoff; a line can stop changing earlier.
      // Normalised before comparing: these arrive as BSON Dates, and comparing
      // a Date against a string silently picks the wrong one.
      const zero = iso(hist[i + 1]?.at);
      if (zero && /Win|Div|Draw/.test(field) && (!wentLiveAt || zero < wentLiveAt)) wentLiveAt = zero;
      break;
    }
  }
  return Object.keys(vals).length ? { vals, wentLiveAt } : null;
}

function mybetRows(ev, { home, away, sport }) {
  const live = ev?.match && Number(ev.match.AWin) === 0 && Number(ev.match.BWin) === 0;
  const prior = live ? beforeZero(ev) : null;
  /*
   * Read through the pre-kickoff snapshot when the market has been zeroed, so
   * every field — price AND line — comes from the same moment. Taking the price
   * from history and the line from `match` would pair a real price with a line
   * of 0.
   */
  const m = prior ? { ...ev.match, ...prior.vals } : ev?.match;
  if (!m) return [];
  const open = ev?.opening ?? {};
  // When it was last available, not when the row was written.
  const at = prior?.wentLiveAt ?? ev?.lastChangedAt ?? ev?.lastSeenAt ?? null;
  const out = [];

  /*
   * A and B are NOT home and away. Boston Celtics v New York Knicks arrives
   * with teamA "New York Knicks", so every side here is decided by NAME.
   */
  /*
   * Which of mybet's two teams is home, decided as a PAIRING.
   *
   * Each side was resolved on its own, and that fails two ways on real names.
   * It dropped a side whenever the strings disagreed — "LA Galaxy" for "Los
   * Angeles Galaxy", "Lok. Plovdiv" for "Lokomotiv Plovdiv", "Rizespor" for
   * "Çaykur Rize Spor Kulübü" — leaving a three-way market showing a draw and
   * one team, or on the worst of them the draw alone: twenty-three of sixty
   * mapped soccer and cricket fixtures. And once the generic club words were
   * stripped it started doing something worse, putting BOTH teams on the same
   * row: "Los Angeles FC" reduces to {los, angeles}, which is a subset of
   * "Los Angeles Galaxy", so both of them matched home and the home price was
   * written twice.
   *
   * Scoring the pairing fixes both. There are only two ways round, and an
   * exact name beats a merely-compatible one, so Los Angeles FC takes the home
   * row it matches exactly and the Galaxy takes the other by arithmetic. It is
   * sound because `event_mapping` has already decided these are the same game:
   * one home, one away, teamA and teamB, so naming either names the other.
   *
   * A tie means neither ordering has evidence — "PSG"/"Lyon" against "Paris
   * Saint-Germain FC"/"Olympique Lyonnais" matches nothing either way — and
   * both sides are dropped. No price is better than a price on the wrong team.
   */
  const fit = (name, team) => {
    const n = words(name);
    const t = words(team);
    if (!n.size || !t.size) return 0;
    const [small, big] = n.size <= t.size ? [n, t] : [t, n];
    for (const w of small) if (!big.has(w)) return 0;
    return n.size === t.size ? 2 : 1;   // exact beats compatible
  };
  const straight = fit(m.teamA, home) + fit(m.teamB, away);
  const crossed = fit(m.teamA, away) + fit(m.teamB, home);
  const sideA = straight > crossed ? 1 : crossed > straight ? 2 : null;
  const sideB = sideA === null ? null : sideA === 1 ? 2 : 1;

  const draw = num(m.Draw);
  // A draw beside a complete two-way is not part of this market; it is left
  // out rather than shown as a one-sided three-way.
  const sideDraw = draw != null && !DRAW_IS_A_RESULT.has(sportKey(sport)) && teamsAloneAreABook(num(m.AWin), num(m.BWin));
  const threeWay = draw != null && !sideDraw;
  const h2hId = threeWayApplies(sport, threeWay)
    ? 'moneyline_3way'
    : !threeWay && DNB_SPORTS.has(sportKey(sport))
      ? 'dnb'
      : 'moneyline';

  /*
   * No price, no row. `num` already rejects the 0 both stores write for "not
   * offering", and a row carrying null would be a column's worth of blank
   * cells on a market we are not in — mybet event 3832228 (Necaxa v Juárez)
   * was last seen a fortnight ago with every price zeroed, and produced
   * exactly that.
   */
  /*
   * The ladder for one field of the slip.
   *
   * `flucs` on the event record is keyed by exactly the fields these rows are
   * built from — AWin and BWin for the head to head, OverDiv and UnderDiv for
   * the total, ALineDiv and BLineDiv for the handicap — so each row can be
   * handed its own history without matching anything up. 24,815 events carry
   * one, and it is already on Atlas, which `price_ticks` is not.
   *
   * `num` drops the zeroes, which matters here more than anywhere: mybet does
   * not suspend a market, it zeroes it, so every ladder ends in a 0 that would
   * otherwise drag the sparkline to the floor at kickoff.
   */
  const ladder = (field) =>
    (ev?.flucs?.[field] ?? [])
      .map((f) => ({ p: num(f?.v), t: iso(f?.at) }))
      .filter((f) => f.p != null && f.t)
      .sort((a, b) => new Date(a.t) - new Date(b.t));

  const add = (o) => { if (o.price != null) out.push(row({ book: MYBET_BOOK, at, ...o })); };

  if (sideA) add({ marketId: h2hId, selection: m.teamA, outcomeNo: sideA, price: num(m.AWin), open: num(open.AWin), line: null, flucs: ladder('AWin') });
  if (sideB) add({ marketId: h2hId, selection: m.teamB, outcomeNo: sideB, price: num(m.BWin), open: num(open.BWin), line: null, flucs: ladder('BWin') });
  if (threeWay) add({ marketId: h2hId, selection: 'Draw', outcomeNo: 3, price: draw, open: num(open.Draw), line: null, flucs: ladder('Draw') });

  // The match total. One line, two sides, no ambiguity.
  const over = num(m.OverDiv);
  const under = num(m.UnderDiv);
  const oLine = Number(m.TotalOver);
  const uLine = Number(m.TotalUnder);
  if (over != null && Number.isFinite(oLine)) add({ marketId: 'total', selection: `Over ${oLine}`, outcomeNo: 1, line: oLine, price: over, open: num(open.OverDiv), flucs: ladder('OverDiv') });
  if (under != null && Number.isFinite(uLine)) add({ marketId: 'total', selection: `Under ${uLine}`, outcomeNo: 2, line: uLine, price: under, open: num(open.UnderDiv), flucs: ladder('UnderDiv') });

  /*
   * The handicap, ONLY when the two lines disagree in sign.
   *
   * Basketball arrives unambiguous — ALine 2, BLine -2 — and is the handicap
   * as anyone would read it. Soccer arrives as ALine 0.5 AND BLine 0.5, both
   * positive, which cannot both be true of one two-sided market and gives no
   * way to tell which side is giving the start. A guess there would put our
   * price on the wrong row of a ladder, so those are left out rather than
   * placed wrongly.
   */
  const aL = Number(m.ALine);
  const bL = Number(m.BLine);
  const signsDisagree = Number.isFinite(aL) && Number.isFinite(bL) && aL * bL < 0;
  if (signsDisagree) {
    const aP = num(m.ALineDiv);
    const bP = num(m.BLineDiv);
    if (sideA && aP != null) add({ marketId: 'spread', selection: `${m.teamA} ${aL > 0 ? '+' : ''}${aL}`, outcomeNo: sideA, line: aL, price: aP, open: num(open.ALineDiv), flucs: ladder('ALineDiv') });
    if (sideB && bP != null) add({ marketId: 'spread', selection: `${m.teamB} ${bL > 0 ? '+' : ''}${bL}`, outcomeNo: sideB, line: bL, price: bP, open: num(open.BLineDiv), flucs: ladder('BLineDiv') });
  }
  return out;
}

/* ---------------------------------------------------------------------- join */

/**
 * Prices from both brands for one fixture, or [] when nothing is mapped.
 *
 * Never throws: a brand store that is unreachable costs its column, not the
 * page. The mapping read needs `event_mapping`, which a deployed instance has
 * only through the mirror.
 */

/* ------------------------------------------------- mybet's own market book */

/**
 * The markets mybet opened that the event record never mentions.
 *
 * `gutsy.mybet_events` carries one row per event with the headline prices on
 * it — a head to head, a line, a total — and that is what this file has been
 * reading. `mybet.markets` is the book proper: on one NBA fixture, 104 open
 * markets against those three. The rest were simply invisible here.
 *
 * Joined on `generationwebEventId`, which holds the same id `event_mapping`
 * already gives us for the fixture.
 *
 * Only the markets this grid has a column for. The brand's vocabulary runs to
 * 88 types and most of them have nowhere to go — race-to, tribet, odd/even,
 * line/total doubles, team totals — and inventing a column for each is a
 * different job from showing the ones we can already draw.
 */
const MYBET_MARKET = {
  'head-to-head': 'moneyline',
  'win-draw-win': 'moneyline_3way',
  'draw-no-bet': 'dnb',
  'double-chance': 'double_chance',
  'both-teams-score': 'btts',
  // Full game only, and placed by hand below: see the tri bet block.
  tribet: 'tri_bet',
  'alt-line-home': 'spread',
  'alt-line-away': 'spread',
  'alt-total-over': 'total',
  'alt-total-under': 'total',
};

/**
 * The period a market belongs to, from `segment` rather than from its name.
 *
 * `segment` is structured — "regulation_time/half_2/quarter_4" — where the
 * name is prose and inconsistent ("60 Minutes - Head to Head", "1st Period -
 * ..."). Only the periods the grid defines a market for are returned; a 3rd
 * quarter line has nowhere to be drawn, so it is skipped rather than
 * flattened into the full-match column, which would be worse than absent.
 */
function periodPrefix(segment) {
  const seg = String(segment ?? '').trim();
  if (!seg || seg === 'regulation_time') return '';
  const q = seg.match(/\/quarter_([1-4])$/);
  if (q) return `${q[1]}q_`;
  if (/\/period_1$/.test(seg)) return '1p_';
  if (/\/innings_1$/.test(seg)) return '1inn_';
  if (/\/set_1$/.test(seg)) return '1s_';
  if (/\/half_1$/.test(seg)) return '1h_';
  return null;
}

/** The handicap or total a selection is at, where it carries one. */
function lineOf(sel) {
  // "total@203.5" on totals, "-25.50" on handicaps, and the name as a backstop.
  const key = String(sel?.key ?? '');
  const at = key.includes('@') ? key.split('@').pop() : key;
  const fromKey = Number(at);
  if (Number.isFinite(fromKey) && at !== '') return fromKey;
  const m = String(sel?.name ?? '').match(/(-?\d+(?:\.\d+)?)\s*$/);
  return m ? Number(m[1]) : null;
}

/** HOME/AWAY/DRAW and OVER/UNDER, in the grid's outcome numbering. */
function outcomeOfRole(role, sel, home, away, crossed = false) {
  const r = String(role ?? '');
  // The book's home is ours unless it lists the game the other way round.
  if (r.endsWith('_HOME')) return crossed ? 2 : 1;
  if (r.endsWith('_AWAY')) return crossed ? 1 : 2;
  if (r.endsWith('_DRAW') || r.endsWith('_TIE')) return 3;
  if (r.endsWith('_OVER')) return 1;
  if (r.endsWith('_UNDER')) return 2;
  // Alternate lines carry SELECTION_ROLE_GENERIC and say it in the name.
  const n = String(sel?.name ?? '');
  if (/^over\b/i.test(n)) return 1;
  if (/^under\b/i.test(n)) return 2;
  return sideOfName(n, home, away);
}

/**
 * What Mybet's feed says about one selection: 'open', 'suspended' or 'closed'.
 *
 * The market and each selection carry the same two flags: betting open /
 * suspended / closed, and display visible / hidden. Read on Illawarra v Sydney
 * four hours before the tip:
 *
 *   - a CLOSED market is one the book has taken down. Its selections go on
 *     saying whatever they said, so the market's flag is read first.
 *   - a SUSPENDED market is paused and meant to come back: last price, struck.
 *   - in an open market a selection that is suspended AND hidden is a rung the
 *     book is not offering at all — the far end of an alternate ladder, "-22.5
 *     at 41" — and what is in its price field was never offered to anybody. A
 *     suspended selection still on display is a real one, pulled.
 *   - an open selection that is merely hidden (every second rung of the same
 *     ladder) is priced and stays as it was.
 *
 * A document from before the flags were written carries neither and is open.
 */
export function mybetStateOf(market, sel) {
  const short = (v) => String(v ?? '').replace(/^(BETTING|DISPLAY)_STATUS_/, '');
  const m = short(market?.betting_status);
  const b = short(sel?.betting_status);
  if (m === 'CLOSED' || b === 'CLOSED') return 'closed';
  if (m === 'SUSPENDED') return 'suspended';
  if (b === 'SUSPENDED') return short(sel?.display_status) === 'HIDDEN' ? 'closed' : 'suspended';
  return 'open';
}

/**
 * Mybet's markets as the surface keeps them, in the shape the reader below
 * expects of the store's own documents.
 *
 * The store (`mybet.markets` on Atlas) has no index on the event a market
 * belongs to, so finding one event's markets examined every document in it:
 * 121,961 of them, half a second, on every event page opened and for every
 * game on the arb tracker, against a cluster the scrapers share. The copy
 * brand-markets.mjs keeps on the NAS is indexed on the event, a minute behind
 * at most, and was checked equal to the source (183 of 183 markets across 14
 * events, every price and status). It flattens a selection's price, which is
 * all this puts back.
 */
const storedMybetDocs = (markets) =>
  (markets ?? []).map((m) => ({
    name: m.name,
    market_type_code: m.market_type_code,
    segment: m.segment,
    updated_at: m.updated_at,
    betting_status: m.betting_status,
    display_status: m.display_status,
    marketKey: m.market_key,
    selections: (m.selections ?? []).map((x) => ({
      ...x,
      products: { FixedWin: { price: x.price, opening_price: x.open } },
    })),
  }));

async function mybetMarketRows(eventId, { home, away, sport }, moves = new Map(), stored = null) {
  if (eventId == null) return [];
  // The surface's copy where it has the event; the store only as a fallback.
  if (stored?.length) return mybetRowsFromDocs(storedMybetDocs(stored), { home, away, sport }, moves);
  const db = await mybetDb();
  if (!db) return [];
  /*
   * The feed stopped writing `generationwebEventId` on 29 Oct 2026; since
   * then a market's only link to its event is the `<eventId>-<market>`
   * marketKey. Both are asked for, so the older documents still answer.
   * Nothing from the book had reached a page for a fortnight: the puck line,
   * the alternates and the halves were in the collection and never found.
   */
  const docs = await db.collection('markets')
    .find({ $or: [{ generationwebEventId: String(eventId) }, { marketKey: { $regex: `^${String(eventId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-` } }] })
    .project({ _id: 0, name: 1, market_type_code: 1, segment: 1, selections: 1, updated_at: 1, betting_status: 1, display_status: 1, marketKey: 1 })
    .limit(400)
    .toArray()
    .catch(() => []);
  return mybetRowsFromDocs(docs, { home, away, sport }, moves);
}

/** Mybet's home/away roles beside the team each one names, for brandCrossed. */
export const mybetRolePairs = (docs) =>
  (docs ?? []).flatMap((d) => (d.selections ?? []).map((x) => {
    const r = String(x?.role ?? '');
    return { name: x?.name, side: r.endsWith('_HOME') ? 1 : r.endsWith('_AWAY') ? 2 : null };
  }));

function mybetRowsFromDocs(docs, { home, away, sport }, moves = new Map()) {
  const out = [];
  const crossed = brandCrossed(mybetRolePairs(docs), home, away);
  for (const d of docs) {
    /*
     * The winning margins, onto the rows the other books' margins are on.
     *
     * Mybet sells several, under three type codes and one with none: the
     * two-band "Winning Margin" (the main margin, 1-10 / 11+), the "Alternate
     * Winning Margin" in six-point bands, and the football codes' "Margin 6 /
     * 13 Point Bands". Each outcome is written the way the grid's rows are —
     * "<team> 1-6", "<team> 31+" — with the fixture's own team name, so one
     * outcome is one row and the grid sorts the bands into their ladders.
     *
     * The two-band market sometimes names no number at all ("by less than
     * margin" / "by margin or more"). In basketball that is 1-10 / 11+: the
     * same market elsewhere says so, and the prices sit beside the other
     * books' 1-10 / 11+. In any other sport the margin is not known and the
     * market is left out rather than guessed.
     */
    if (/^(alternate-)?winning-margin(-bands)?$/.test(d.market_type_code ?? '') || (!d.market_type_code && /^margin \d+ point bands$/i.test(d.name ?? ''))) {
      const prefix = periodPrefix(d.segment);
      if (prefix !== '' && prefix !== '1h_' && prefix !== '1q_') continue;
      const two = d.market_type_code === 'winning-margin';
      if (two && prefix !== '') continue;
      const slug = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      for (const sel of d.selections ?? []) {
        const fixed = sel?.products?.FixedWin ?? {};
        const price = num(fixed.price);
        if (price == null) continue;
        const name = String(sel?.name ?? '');
        const common = {
          book: MYBET_BOOK,
          marketId: two ? 'winning_margin_5way' : `${prefix}winning_margin`,
          line: null,
          price,
          open: num(fixed.opening_price),
          at: d.updated_at ?? null,
          status: mybetStateOf(d, sel),
          flucs: moves.get(`${d.marketKey}|${sel.key}`) ?? [],
        };
        if (/_(DRAW|TIE)$/.test(String(sel?.role ?? '')) || /^(scores level|tie\b|draw\b)/i.test(name)) {
          out.push(row({ ...common, selection: 'Draw', normalized: 'draw', outcomeNo: 3 }));
          continue;
        }
        const range = name.match(/(\d+)\s*-\s*(\d+)/);
        const open = name.match(/(\d+)\s*(?:\+|(?:pts?|points?)?\s*or more)/i);
        const single = name.match(/\bby (\d+) points?$/i);
        let band = range ? `${range[1]}-${range[2]}` : open ? `${open[1]}+` : single ? single[1] : null;
        if (!band && two && sportKey(sport) === 'basketball') {
          band = /less than margin/i.test(name) ? '1-10' : /margin or more/i.test(name) ? '11+' : null;
        }
        if (!band) continue;
        const teamText = name.replace(/\s+(by\b.*|\d.*)$/i, '');
        const side = sideOfName(teamText, home, away) ?? outcomeOfRole(sel.role, sel, home, away, crossed);
        if (side !== 1 && side !== 2) continue;
        const team = side === 1 ? home : away;
        out.push(row({
          ...common,
          selection: `${team} ${band}`,
          normalized: slug(`${team} ${band.replace('+', ' plus')}`),
          outcomeNo: null,
        }));
      }
      continue;
    }
    let base = MYBET_MARKET[d.market_type_code];
    if (!base) continue;
    /*
     * A head-to-head WITH a draw is the three-way, whatever the type code
     * says. On NHL the book's one "Head to Head" carries St Louis / Draw /
     * Utah at regulation-time prices, and typed as the two-way it landed in
     * the overtime-included row beside Pinnacle's, which is a different bet.
     */
    const isTie = (x) => /_(DRAW|TIE)$/.test(String(x?.role ?? ''));
    const hasTie = (d.selections ?? []).some(isTie);
    /*
     * Unless the two teams are a whole book without it — see
     * teamsAloneAreABook. Then it IS the two-way and the draw is dropped.
     */
    const teamPrices = (d.selections ?? []).filter((x) => !isTie(x)).map((x) => num(x?.products?.FixedWin?.price));
    const sideDraw =
      base === 'moneyline' && hasTie && !DRAW_IS_A_RESULT.has(sportKey(sport)) &&
      teamPrices.length === 2 && teamsAloneAreABook(teamPrices[0], teamPrices[1]);
    if (base === 'moneyline' && hasTie && !sideDraw) base = 'moneyline_3way';
    const prefix = periodPrefix(d.segment);
    if (prefix === null) continue;
    /*
     * A drawable sport's three-way IS its moneyline — see DRAW_IS_A_RESULT —
     * so win-draw-win lands in the same column the two-way would.
     */
    const id =
      base === 'moneyline_3way' && DRAW_IS_A_RESULT.has(sportKey(sport))
        ? `${prefix}moneyline`
        : `${prefix}${base}`;
    /*
     * The tri bet, one three-outcome market a threshold.
     *
     * Mybet names the threshold in the market ("Tri Bet (5.5)") and writes the
     * outcomes as a bare team and "Neither by more than 5.5". The grid's rows,
     * which are TAB's, are "<team> 6+" and "Either 1-5" on line 5 — the same
     * three outcomes — so they are rewritten onto those, with the slug TAB's
     * rows carry so one outcome is one row. Full game only: the grid has no
     * tri bet for a half or a quarter. A tri bet with no threshold to read
     * ("Over Points / Either Team Under Points") is left out.
     */
    if (base === 'tri_bet') {
      if (prefix !== '') continue;
      const stated = [d.name, ...(d.selections ?? []).map((x) => x?.name)]
        .map((x) => String(x ?? '').match(/(?:\(|more than\s+)(\d+(?:\.\d+)?)/i)?.[1])
        .find(Boolean);
      const n = stated == null ? NaN : Math.floor(Number(stated));
      if (!Number.isFinite(n) || n < 1) continue;
      const slug = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      for (const sel of d.selections ?? []) {
        const fixed = sel?.products?.FixedWin ?? {};
        const price = num(fixed.price);
        if (price == null) continue;
        const name = String(sel?.name ?? '');
        const side = /\b(n)?either\b/i.test(name) ? 0 : sideOfName(name, home, away);
        if (side == null || side === 3) continue;
        const team = side === 1 ? home : away;
        out.push(row({
          book: MYBET_BOOK,
          marketId: 'tri_bet',
          selection: side === 0 ? `Either 1-${n}` : `${team} ${n + 1}+`,
          normalized: side === 0 ? `either_1_${n}` : slug(`${team} ${n + 1} plus`),
          outcomeNo: null,
          line: n,
          price,
          open: num(fixed.opening_price),
          at: d.updated_at ?? null,
          status: mybetStateOf(d, sel),
          flucs: moves.get(`${d.marketKey}|${sel.key}`) ?? [],
        }));
      }
      continue;
    }
    const alt = d.market_type_code.startsWith('alt-');
    for (const sel of d.selections ?? []) {
      if (sideDraw && isTie(sel)) continue;
      const fixed = sel?.products?.FixedWin ?? {};
      const price = num(fixed.price);
      if (price == null) continue;
      // The name first on a team market, the role only as the fallback: the
      // book had St Louis as SELECTION_ROLE_HOME for a game played in Utah,
      // and the role put the wrong team's price on each row.
      const dc = base === 'double_chance' ? doubleChance(sel?.name, home, away) : null;
      const outcomeNo = dc ? dc.outcomeNo :
        (/moneyline|spread/.test(base) ? sideOfName(sel?.name ?? '', home, away) : null) ??
        outcomeOfRole(sel.role, sel, home, away, crossed);
      if (outcomeNo == null) continue;
      out.push(row({
        book: MYBET_BOOK,
        marketId: id,
        selection: dc ? dc.selection : sel.name ?? null,
        normalized: dc?.leg,
        outcomeNo,
        // Only the alternates state a line; the main ones do not carry it
        // anywhere, which is why those keep coming from the event record.
        line: alt ? lineOf(sel) : null,
        price,
        open: num(fixed.opening_price),
        at: d.updated_at ?? null,
        status: mybetStateOf(d, sel),
        // The moves the collector on the mini has recorded for this selection.
        flucs: moves.get(`${d.marketKey}|${sel.key}`) ?? [],
      }));
    }
  }
  return out;
}

/*
 * `history: false` for a caller that reads the current prices of many
 * fixtures and nothing behind them (the arb tracker, the firmers page). The
 * stored moves are one request a fixture to the price surface, which allows
 * ten a second: two hundred fixtures were twenty-two seconds of waiting for
 * price ladders nobody then looked at. They are also where a STARTED game's
 * Swiftbet prices come from, so a caller that wants those must not pass it.
 */
export async function brandOddsFor(fixtureId, { home, away, sport, league = null } = {}, { history = true, links: given = null, mybetDocs = null } = {}) {
  if (!fixtureId || !betsConfigured) return [];
  try {
    // A caller reading many fixtures hands over the mapping and Mybet's
    // markets it fetched for all of them at once: see brandOddsForMany.
    const links = given ?? await (await coll('eventMapping'))
      .find({ optic_fixture_id: fixtureId, gutsy_event_id: { $ne: null } })
      .project({ _id: 0, provider: 1, gutsy_event_id: 1 })
      .toArray();
    if (!links.length) return [];

    const swiftId = links.find((l) => l.provider === 'swift')?.gutsy_event_id ?? null;
    const mybetId = links.find((l) => l.provider === 'mybet')?.gutsy_event_id ?? null;
    const db = await betsDb();
    if (!db) return [];

    /*
     * What the collector on the mini holds for the two events: every market
     * with its moves. The live feeds are still what is read for a price; this
     * is the history behind Mybet's, and the whole of Swiftbet's once the game
     * has started and its feed has emptied the event.
     */
    const stored = history
      ? await apiBrandMarkets({ swift: swiftId, mybet: mybetId }).catch(() => ({ swiftbet: null, mybet: null }))
      : { swiftbet: null, mybet: null };
    const moves = new Map();
    for (const m of stored.mybet?.markets ?? []) {
      for (const x of m.selections ?? []) {
        const f = (x.flucs ?? []).filter((y) => y?.t && num(y.p) != null).map((y) => ({ p: num(y.p), t: iso(y.t) }));
        if (f.length) moves.set(`${m.market_key}|${x.key}`, f);
      }
    }
    const [swiftLive, mybetEv, bookAll] = await Promise.all([
      // Without each selection's price ladder where the caller reads only the
      // current price: it is a third to two thirds of a document that runs
      // to a megabyte on a big game.
      swiftId
        ? db.collection('events')
            .findOne({ _id: String(swiftId) }, history ? {} : { projection: { 'markets.selections.price_history': 0 } })
            .catch(() => null)
        : null,
      mybetId ? db.collection('mybet_events').findOne({ _id: Number(mybetId) }).catch(() => null) : null,
      mybetId ? mybetMarketRows(mybetId, { home, away, sport }, moves, mybetDocs ?? stored.mybet?.markets ?? null).catch(() => []) : [],
    ]);
    /*
     * Once a Swiftbet game has started, the collector's last read is the price
     * it went off at: the markets it still listed at that read, not the ones
     * pulled earlier in the day. The collector stops reading at the start, and
     * the feed does not — it goes on carrying the event through the game and
     * for hours after (Breakers v Melbourne still listed 193 markets three
     * hours on), then empties it. So a started game reads the stored copy, and
     * so does any event the feed has nothing left on.
     */
    let swiftEv = swiftLive;
    let swiftClosed = false;
    const kept = (stored.swiftbet?.markets ?? []).filter((m) => !m.gone_at);
    const swiftStart = Date.parse(stored.swiftbet?.event?.start ?? swiftLive?.start_date ?? '');
    const swiftStarted = Number.isFinite(swiftStart) && swiftStart <= Date.now();
    if ((swiftStarted || !(swiftLive?.markets?.length)) && kept.length) {
      swiftClosed = true;
      swiftEv = {
        teams: swiftLive?.teams?.length ? swiftLive.teams : stored.swiftbet?.event?.teams ?? [],
        scraped_at: kept.reduce((t, m) => (m.read_at && (!t || new Date(m.read_at) > new Date(t)) ? m.read_at : t), null),
        markets: kept,
      };
    }

    const fromEvent = mybetEv ? mybetRows(mybetEv, { home, away, sport }) : [];
    /*
     * The event record wins where both describe the same thing.
     *
     * It is the one with the main line on it — the market book states a
     * handicap only on its ALTERNATES, so a main spread or total read from
     * there would arrive with no line and land in the wrong place. So the
     * event record keeps the markets it covers and the book supplies the ones
     * it does not: the alternates, and the halves and quarters.
     */
    /*
     * Before the start the book's own flags decide. A suspended market keeps
     * its last price, struck through, the way a pulled price from any other
     * book is shown; a closed one is not on offer and is left out.
     *
     * Once the game is under way every market is closed, and what is on the
     * page then is the price it went off at — so the flags are not read.
     *
     * The event record has no flag of its own, so its main markets take the
     * book's: same market, same side, the book's un-lined (main) row.
     */
    const started = mybetEv?.suspendAt != null && new Date(mybetEv.suspendAt).getTime() <= Date.now();
    let book = bookAll;
    if (!started) {
      const off = new Set(bookAll.filter((r) => r.line == null && r.status === 'suspended').map((r) => `${r.market_id}|${r.outcome_no}`));
      for (const r of fromEvent) if (off.has(`${r.market_id}|${r.outcome_no}`)) r.status = 'suspended';
      book = bookAll.filter((r) => r.status !== 'closed');
    }
    for (const r of book) r.status = !started && r.status === 'suspended' ? 'suspended' : null;
    const covered = new Set(fromEvent.map((r) => `${r.market_id}|${r.outcome_no}|${r.line ?? ''}`));
    const extra = book.filter((r) => !covered.has(`${r.market_id}|${r.outcome_no}|${r.line ?? ''}`));

    return dropWrongSides(dnbAsHeadToHead([
      // A suspension means nothing on a closing price.
      ...(swiftEv ? swiftRows(swiftEv, { home, away, sport }).map((r) => (swiftClosed ? { ...r, status: null } : r)) : []),
      ...fromEvent,
      ...extra,
    ], sport, league), home, away, fixtureId);
  } catch {
    return [];
  }
}

/** Whether this instance can read the brand stores at all. */
/**
 * The brands' current prices for many fixtures: one mapping read and one
 * Mybet read for all of them, then each fixture's own rows.
 *
 * For the pages that look across the book (the arb tracker, the firmers).
 * Done a fixture at a time it was a mapping lookup, a request for price
 * history nobody read and a scan of Mybet's whole store, for each of two
 * hundred games. `events` is [{ id, home, away, sport }]; the answer is in
 * the same order.
 */
export async function brandOddsForMany(events, { width = 16 } = {}) {
  if (!events.length || !betsConfigured) return events.map(() => []);
  const all = await (await coll('eventMapping'))
    .find({ optic_fixture_id: { $in: events.map((e) => e.id) }, gutsy_event_id: { $ne: null } })
    .project({ _id: 0, optic_fixture_id: 1, provider: 1, gutsy_event_id: 1 })
    .toArray();
  const byFixture = new Map();
  for (const l of all) (byFixture.get(l.optic_fixture_id) ?? byFixture.set(l.optic_fixture_id, []).get(l.optic_fixture_id)).push(l);
  const mybetIds = all.filter((l) => l.provider === 'mybet').map((l) => String(l.gutsy_event_id));
  // No copy to read (a failed call) leaves each fixture to its own lookup.
  const docs = await apiMybetMarkets(mybetIds).catch(() => null);
  const out = new Array(events.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(width, events.length) }, async () => {
    while (i < events.length) {
      const k = i++;
      const e = events[k];
      const links = byFixture.get(e.id) ?? [];
      const mybetId = links.find((l) => l.provider === 'mybet')?.gutsy_event_id;
      out[k] = await brandOddsFor(e.id, e, {
        history: false,
        links,
        mybetDocs: docs && mybetId != null ? docs.get(String(mybetId)) ?? [] : null,
      }).catch(() => []);
    }
  }));
  return out;
}

export const brandOddsConfigured = () => betsConfigured && (mirrorConfigured || true);
