/**
 * A price with the bookmaker's margin taken out.
 *
 * Every quoted market totals more than 100%: sum 1/price across the outcomes
 * and the field on one NBA moneyline runs 104.1 to 106.3, Pinnacle among them
 * at 105.4. That excess is the book's charge. Dividing each outcome's implied
 * probability by the total removes it proportionally and leaves a set that sums
 * to exactly 100% — the "fair" price, which is always LONGER than the one
 * quoted, because taking the vig out can only make a price more generous.
 *
 * Two of them are published on the ticker:
 *
 *   Pinnacle fair   one book, de-vigged. Pinnacle is the reference because it
 *                   moves on money rather than on opinion, so its de-vigged
 *                   number is the closest thing to a single trustworthy
 *                   probability — not because it is always the thinnest, which
 *                   on the game above it was not.
 *   Blend fair      every book that prices the whole market, de-vigged
 *                   individually and then averaged. Averaging vectors that each
 *                   sum to 1 gives a vector that sums to 1, so the blend is
 *                   normalised to 100% by construction rather than by a second
 *                   correction.
 *
 * Both are null far more often than they are not, and that is the point — see
 * the completeness rule below. A fair derived from half a market is not a worse
 * fair, it is a different and much more flattering number, and it would sit in
 * the column looking exactly like a real one.
 */

/** The reference book. Canonical ids — see BOOK_ALIASES in sportApi.mjs. */
const PINNACLE = 'pinnacle';

/**
 * A blend of one book is not a blend.
 *
 * It is that book's own de-vigged price wearing a label that says several books
 * agreed on it — and when the one book is Pinnacle, it is the column beside it
 * repeated, which is worse than blank because two columns agreeing looks like
 * confirmation. On a 200-bet feed this withholds the blend from the handful of
 * bets where a single book prices the whole market and leaves the rest alone.
 */
const MIN_BLEND_BOOKS = 2;

/**
 * The outcome set to de-vig over, identified by `pair_key`.
 *
 * `pair_key` is the surface's own grouping of the outcomes that make up one
 * market at one line: the sentinel `-99999` for a moneyline (the whole market
 * is the group), the line for a total, and for a handicap it pairs the mirrored
 * sides — `-8.5` holds both "Pacers @8.5" and "Thunder @-8.5", which no rule
 * based on the line alone would put together.
 *
 * It is REQUIRED, with no fallback, and that was measured rather than assumed.
 * The obvious fallback — group by market and line, pairing handicaps on the
 * absolute line — was tested against the real partition on six fixtures and
 * reproduced it on none of them: 303 groups where `pair_key` makes 416 on one
 * NFL game, because player markets reuse the same line across different
 * players and the rule merged them. De-vigging across outcomes that are not
 * each other's alternatives produces a number that looks completely normal and
 * means nothing, so a row with no `pair_key` gets no fair.
 */
export const groupKey = (row) =>
  row?.pair_key == null ? null : `${row.market_id}|${row.pair_key}`;

/**
 * Which column holds the price, because there are two questions.
 *
 * `current_price` answers "is this a good bet now", which is the ticker. For a
 * SETTLED bet the only meaningful comparison is the close — where the market
 * finished, after everyone had their say — so the settled view reads
 * `close_price` through the same de-vig rather than a second implementation of
 * it.
 */
const priceIn = (row, field) => {
  const p = Number(row?.[field]);
  // 1.0 is not a price, it is a settled market or a placeholder, and it makes
  // an implied probability of exactly 1 that swamps a blend.
  return Number.isFinite(p) && p > 1 ? p : null;
};

/** Suspended prices are stale by definition — the book has stopped standing behind them. */
const usable = (row, field) =>
  !row.is_lay && String(row.status ?? '').toLowerCase() !== 'suspended' && priceIn(row, field) != null;

/**
 * De-vig one book's column: implied probabilities divided by their own total.
 *
 * Returns null unless the book prices EVERY outcome in `expected`. This is the
 * rule the whole module turns on, and it is borrowed from `bookMargins` in
 * markets.ts, which learned it the same way: a book quoting one side of a
 * two-way market totals ~60%, and dividing by 0.6 inflates that side's fair
 * price by two thirds. It does not read as broken, it reads as value.
 */
function devigBook(byOutcome, expected) {
  let total = 0;
  for (const outcome of expected) {
    const p = byOutcome.get(outcome);
    if (p == null) return null;
    total += 1 / p;
  }
  if (!(total > 0)) return null;
  /*
   * An overround outside the plausible band is not a market.
   *
   * Exchanges keep quoting after the result is known: the winner trades at
   * 1.01 and so does the loser, because nobody is left to take the other side.
   * Betfair closed Nuggets -24.5 at 1.01 on BOTH sides, which de-vigs to a
   * 198% overround and a "fair" of 2.0 — and blended with DraftKings' real
   * 6.00 it produced a closing fair of 3.647 for a bet struck at 10.00. That
   * row sat at the top of the settled list claiming a 174% overlay, which was
   * entirely this.
   *
   * Below 100% a book's own prices arb against each other, which means at least
   * one of them is stale. Above the ceiling nothing legitimate survives. The
   * ceiling scales with the field because overround does: a two-way runs 104 to
   * 110, while a forty-runner first-scorer market is honestly 130+, and a flat
   * cap would either admit the artefact or throw away every big field.
   */
  if (total < 1 || total > 1 + 0.2 * expected.size) return null;
  const probs = new Map();
  for (const [outcome, p] of byOutcome) probs.set(outcome, 1 / p / total);
  return { probs, overround: total * 100 };
}

/**
 * The two fairs for one outcome of one market.
 *
 * `rows` is every row in the outcome group — all books, all outcomes — and
 * `outcomeNo` is the side the bet is on.
 */
export function fairsFor(rows, outcomeNo, { field = 'current_price' } = {}) {
  const none = { fairPinnacle: null, fairBlend: null, fairBooks: 0, pinnacleOverround: null };
  if (!rows?.length || outcomeNo == null) return none;

  const rowsOk = rows.filter((r) => usable(r, field));
  if (!rowsOk.length) return none;

  /*
   * What counts as the complete market is every outcome the group HAS, not
   * every outcome that happens to carry the price being read.
   *
   * This took `rowsOk`, which is filtered on the price field — so an outcome
   * with no price in that column disappeared from the market's definition, and
   * whatever was left looked complete. Barely visible on current prices;
   * glaring on closing ones, where a first-touchdown market with forty runners
   * came back with two closes and de-vigged as a two-way: a bet struck at 67.0
   * reported a closing fair of 1.925 and a 50% edge. The market is defined by
   * its outcomes; a book that cannot price all of them is the thing to exclude.
   */
  const expected = new Set(rows.filter((r) => !r.is_lay).map((r) => r.outcome_no));
  // One outcome is not a market. Dividing a single implied probability by
  // itself gives a fair price of exactly 1.0 for everything, every time.
  if (expected.size < 2) return none;
  if (!expected.has(outcomeNo)) return none;

  const byBook = new Map();
  for (const r of rowsOk) {
    const book = byBook.get(r.sportsbook) ?? new Map();
    // Best price per (book, outcome): the same book can appear twice when a
    // market is quoted at more than one id, and the better number is the one
    // the grid would show.
    const p = priceIn(r, field);
    const prev = book.get(r.outcome_no);
    if (prev == null || p > prev) book.set(r.outcome_no, p);
    byBook.set(r.sportsbook, book);
  }

  let pinn = null;
  let sum = 0;
  let books = 0;
  for (const [book, byOutcome] of byBook) {
    const d = devigBook(byOutcome, expected);
    if (!d) continue;
    const prob = d.probs.get(outcomeNo);
    if (prob == null || !(prob > 0)) continue;
    if (book === PINNACLE) pinn = d;
    sum += prob;
    books += 1;
  }

  const inv = (p) => (p != null && p > 0 ? Math.round((1 / p) * 1000) / 1000 : null);

  return {
    fairPinnacle: pinn ? inv(pinn.probs.get(outcomeNo)) : null,
    // The average of the per-book normalised probabilities. Each vector sums to
    // 1, so their mean does too — the blend needs no further normalising.
    fairBlend: books >= MIN_BLEND_BOOKS ? inv(sum / books) : null,
    fairBooks: books,
    pinnacleOverround: pinn ? Math.round(pinn.overround * 10) / 10 : null,
  };
}

/* ------------------------------------------- markets the feed does not number */

/**
 * The feed numbers the outcomes of a head to head, a line and a total, and of
 * nothing else: a winning margin, a tri bet, a correct score, a double chance
 * and every scorer market arrive with `outcome_no` null. What they do carry is
 * `normalized_selection`, the same slug from every book for the same outcome
 * ("new_york_knicks_1_10", "draw_1_1", "home_draw"), and that is what tells one
 * outcome from another below.
 */
export const outcomeKey = (row) =>
  row?.normalized_selection ?? (String(row?.selection ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || null);

const inv3 = (p) => (p != null && p > 0 && p < 1 ? Math.round((1 / p) * 1000) / 1000 : null);

/** Each book's best price per outcome key, from the rows that can be used. */
function booksByKey(rows, field) {
  const byBook = new Map();
  for (const r of rows) {
    if (!usable(r, field)) continue;
    const k = outcomeKey(r);
    if (!k) continue;
    const book = byBook.get(r.sportsbook) ?? new Map();
    const p = priceIn(r, field);
    if (!book.has(k) || p > book.get(k)) book.set(k, p);
    byBook.set(r.sportsbook, book);
  }
  return byBook;
}

const blendOf = (perBook) => {
  let sum = 0;
  let n = 0;
  let pinn = null;
  for (const [book, d] of perBook) {
    sum += d.prob;
    n += 1;
    if (book === PINNACLE) pinn = d;
  }
  return {
    fairPinnacle: pinn ? inv3(pinn.prob) : null,
    fairBlend: n >= MIN_BLEND_BOOKS ? inv3(sum / n) : null,
    fairBooks: n,
    pinnacleOverround: pinn ? Math.round(pinn.overround * 1000) / 10 : null,
  };
};

const NONE = { fairPinnacle: null, fairBlend: null, fairBooks: 0, pinnacleOverround: null };

/**
 * The two fairs for one outcome of a market keyed by `outcomeKey`.
 *
 * `rows` is the whole market from every book and `wantKey` the outcome the bet
 * is on. Two shapes of market, because "the whole market" means two things:
 *
 *   closed field   a tri bet, a double chance, the 1-10 / 11+ margin: a few
 *                  outcomes that every book cuts the same way. The field is
 *                  every outcome any book lists, and a book has to price all
 *                  of them, exactly the rule fairsFor keeps.
 *   open field     a correct score: forty outcomes, and no two books list
 *                  the same forty (one stops at 4-4 and sells "any other
 *                  score"). A book is de-vigged over ITS OWN field, which is
 *                  a whole market when its prices total what a correct score
 *                  honestly does, 108% and up. One totalling less has scores
 *                  missing and is left out: dividing by a short total would
 *                  hand back most of its margin as value.
 *
 * The scorer markets are neither and get no fair: see where this is called.
 *
 * `sum` is what the true probabilities add to: 1 for a market with one winner,
 * 2 for a double chance, where every result wins two of the three outcomes.
 */
export function fieldFairs(rows, wantKey, { field = 'current_price', open = false, sum = 1 } = {}) {
  if (!rows?.length || !wantKey) return NONE;
  const live = rows.filter((r) => !r.is_lay);
  const expected = new Set(live.map(outcomeKey).filter(Boolean));
  if (expected.size < 2 || !expected.has(wantKey)) return NONE;
  const perBook = new Map();
  for (const [book, prices] of booksByKey(live, field)) {
    const p = prices.get(wantKey);
    if (p == null) continue;
    if (!open && [...expected].some((k) => !prices.has(k))) continue;
    let total = 0;
    for (const x of prices.values()) total += 1 / x;
    const over = total / sum;
    // The same ceiling fairsFor keeps for a small field; a big one is honestly
    // 130% and more, and past 190% it is an exchange quoting a settled market.
    const ceiling = open ? 1.9 : 1 + 0.2 * expected.size;
    if (over < (open ? 1.08 : 1) || over > ceiling) continue;
    perBook.set(book, { prob: 1 / p / over, overround: over });
  }
  return blendOf(perBook);
}

/** "team_1_10", "team_11_plus", "team_2" (a single margin) or the draw. */
function marginOf(row) {
  const k = outcomeKey(row);
  if (!k) return null;
  if (/^(draw|tie)(_|$)/.test(k)) return { team: null, lo: 0, hi: 0 };
  let m = k.match(/^(.+?)_(\d+)_(\d+)$/);
  if (m) return { team: m[1], lo: Number(m[2]), hi: Number(m[3]) };
  m = k.match(/^(.+?)_(\d+)_plus$/);
  if (m) return { team: m[1], lo: Number(m[2]), hi: Infinity };
  m = k.match(/^(.+?)_(\d+)$/);
  return m ? { team: m[1], lo: Number(m[2]), hi: Number(m[2]) } : null;
}

/**
 * The fewest of a book's bands that cover every margin from 1 up, passing
 * through `must` when it is given. Null when its bands cannot do it.
 */
function cover(bands, must = null) {
  const byLo = new Map();
  for (const b of bands) (byLo.get(b.lo) ?? byLo.set(b.lo, []).get(b.lo)).push(b);
  let best = null;
  const walk = (lo, path, seen) => {
    if (best && path.length >= best.length) return;
    for (const b of byLo.get(lo) ?? []) {
      // A band that swallows the bet's own (1-10 where the bet is 1-5) is a
      // different outcome: the walk has to step onto the bet's band exactly.
      if (must && !seen && b !== must && b.lo <= must.lo && b.hi >= must.lo) continue;
      const next = [...path, b];
      const got = seen || b === must;
      if (b.hi === Infinity) { if (!must || got) best = next; continue; }
      walk(b.hi + 1, next, got);
    }
  };
  walk(1, [], false);
  return best;
}

/**
 * The fairs for one band of a winning margin.
 *
 * The books cut the margin differently (fives, fours, 1-10 / 11+) and several
 * sell more than one cut inside the same market, so there is no one set of
 * outcomes to take the margin out of. But "Knicks by 1-5" is the same event
 * whichever ladder it sits in. So for each book that prices that exact band, a
 * whole market is assembled from ITS OWN bands: the fewest that cover every
 * margin for each team, running through the bet's band, plus the draw where it
 * sells one. That set has one winner, so it de-vigs the usual way, and the
 * books are averaged on the one outcome they share.
 */
export function marginFairs(rows, wantKey, { field = 'current_price' } = {}) {
  if (!rows?.length || !wantKey) return NONE;
  const perBook = new Map();
  for (const [book, prices] of booksByKey(rows.filter((r) => !r.is_lay), field)) {
    if (!prices.has(wantKey)) continue;
    const bands = [];
    let draw = null;
    for (const [k, p] of prices) {
      const m = marginOf({ normalized_selection: k });
      if (!m) continue;
      if (m.team == null) draw = p; else bands.push({ ...m, key: k, p });
    }
    const teams = [...new Set(bands.map((b) => b.team))];
    const mine = bands.find((b) => b.key === wantKey);
    if (!mine || teams.length !== 2) continue;
    const a = cover(bands.filter((b) => b.team === mine.team), mine);
    const b = cover(bands.filter((x) => x.team !== mine.team));
    if (!a || !b) continue;
    let total = draw ? 1 / draw : 0;
    for (const x of [...a, ...b]) total += 1 / x.p;
    const n = a.length + b.length + (draw ? 1 : 0);
    if (total < 1 || total > Math.min(1.9, 1 + 0.2 * n)) continue;
    perBook.set(book, { prob: 1 / mine.p / total, overround: total });
  }
  return blendOf(perBook);
}

/**
 * An ESTIMATED prop fair, corrected against what players actually did.
 *
 * The estimate borrows a book's margin from its nearest line priced both ways
 * and assumes it holds at a line priced one way. It does not: books load an
 * alternate ladder harder the longer the price. Every over the feed estimated
 * a fair for on 200 finished NBA games (210,000 lines, 19 Dec 2026) was
 * settled off the box score. Backed at the estimated fair they returned +2%
 * under 2.00, -8% at 3 to 5, -20% at 5 to 10 and -45% at 10 and over: the
 * fair says a long shot lands far more often than it does.
 *
 * So the stated chance is passed through a curve in its log-odds, fitted on
 * those results: logit(p) = A + B x + C min(0, x)^2 with x = logit(1 / fair).
 * Checked on games it was not fitted on, backing at the fair went from -12.5%
 * to +1.3%. It turns 4.00 into 4.42, 7.00 into 8.89 and 12 into about 18, and
 * leaves a price under 2.00 within two per cent of where it was.
 *
 * Fitted on NBA overs. Used for every estimated prop fair, the same mistake
 * being made the same way in the other leagues, where it is unmeasured.
 * scripts/calibrate-prop-fairs.mjs in the site repo refits and rechecks it.
 */
const EST_CURVE = [0.0098, 1.0793, -0.0441];
export function correctEstimated(fair) {
  if (!(fair > 1)) return fair;
  const q = Math.min(0.999, Math.max(0.001, 1 / fair));
  const x = Math.log(q / (1 - q));
  const neg = Math.min(0, x);
  const p = 1 / (1 + Math.exp(-(EST_CURVE[0] + EST_CURVE[1] * x + EST_CURVE[2] * neg * neg)));
  return p > 0 && p < 1 ? 1 / p : fair;
}

/**
 * Whether a fair is contradicted by the prices it is meant to explain.
 *
 * A fair is a price with the margin taken out, so it is LONGER than what the
 * books pay. One that comes out shorter than the median of three or more
 * books' prices on the same outcome is not a view of the market, it is a
 * fault in what it was built from: Stephon Castle over 9.5 assists closed at
 * about 2.70 with nine books, and the only two that had closed both sides
 * (the two a fair can be built from) gave 1.86, their closes taken before the
 * line moved. Shown, that is every bet at the market price reading as 45%
 * over the odds. Two per cent of slack, for honest disagreement.
 */
export function contradicted(fair, prices) {
  const ps = (prices ?? []).filter((p) => p > 1).sort((a, b) => a - b);
  if (fair == null || ps.length < 3) return false;
  const mid = ps.length % 2 ? ps[(ps.length - 1) / 2] : (ps[ps.length / 2 - 1] + ps[ps.length / 2]) / 2;
  return fair < mid * 0.98;
}
