/**
 * What we stand to win or lose on one fixture.
 *
 * Every figure here is the BOOK's: a positive number is money we keep, a
 * negative one is money we pay. A bet that wins costs stake x (price - 1); one
 * that loses earns its stake, unless the stake was a bonus bet, which was
 * never ours to keep.
 *
 * The page asks three things of it:
 *
 *   where we stand    by brand, by market and by selection: how much is on,
 *                     and what each selection costs if it gets up.
 *   what if           the position at every final margin and every total. A
 *                     head to head, a line, a margin and a tri bet are all
 *                     decided by the margin alone, and a total by the points,
 *                     so one pass over each tells the whole of those bets.
 *   as it stands      the same bets judged on the score right now, and how
 *                     much of that can no longer change (an over that has
 *                     already landed, a settled bet).
 *
 * A bet is read by parseBetMarket, the reader the ticker uses, so a bet means
 * the same thing here as it does there. One it cannot read, or a market the
 * final score does not decide (a first-half line, a scorer), is counted in
 * the money on and left out of every scenario, and the page says how much.
 *
 * Multis are kept apart. A multi with a leg here pays only if its other legs
 * win too, so its payout is not this game's liability; what this game can do
 * is kill it, and that is what is reported.
 */
import { betsForFixture } from './bets.mjs';
import { eventById, playerStats } from './queries.mjs';
import { parseBetMarket } from './ticker.mjs';
import { sideOfName } from './brandOdds.mjs';
import { betsConfigured, betsDb } from './betsMongo.mjs';
import { coll } from './mongo.mjs';
import { openMulti, openSwift, WINDOW_MS } from './pending.mjs';

const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
const r2 = (v) => Math.round(v * 100) / 100;
const nameOf = (t) => (typeof t === 'string' ? t : t?.name ?? t?.displayName ?? null);
const lower = (s) => String(s ?? '').toLowerCase();

/** Sports where a level score at the end is a result of its own. */
const DRAW_SPORT = /soccer|rugby|handball|^football$/i;
const isMulti = (b) => (Array.isArray(b.legs) && b.legs.length > 1) || (b.legCount ?? 1) > 1 || /multi|sgm|parlay/i.test(b.betType ?? '');

/** The book's result on one bet: 1 it won, 0 it lost, 0.5 stake back. */
const bookPl = (b, outcome) =>
  outcome === 1 ? -b.stake * (b.price - 1) : outcome === 0 ? (b.bonus ? 0 : b.stake) : 0;

/**
 * A settled bet's result to the book, or null while it is still running.
 *
 * Off the stored profit and loss, which is the customer's (a lost bet is minus
 * its stake), and not off the result text: on a multi the text is this game's
 * LEG ("Won") while the money is the ticket's, and Mybet writes "Return @ Tkt"
 * and "No Return" where Swiftbet writes "Won" and "Lost".
 */
const settledPl = (b) => (b.resolved && b.pl != null ? -b.pl : null);
const settledState = (pl) => (pl < 0 ? 'won' : pl > 0 ? 'lost' : 'void');

/* ------------------------------------------------------------- reading a bet */

const BAND = (txt) => {
  const t = String(txt ?? '');
  const range = t.match(/(\d+)\s*(?:-|–|to)\s*(\d+)/i);
  if (range) return [Number(range[1]), Number(range[2])];
  const plus = t.match(/(\d+)\s*\+/);
  return plus ? [Number(plus[1]), Infinity] : null;
};

const PROP_STAT = {
  'Player Points': (p) => p.points,
  'Player Rebounds': (p) => p.rebounds,
  'Player Assists': (p) => p.assists,
  'Player Made Threes': (p) => p.threes,
  'Player Points + Rebounds + Assists': (p) => sum(p.points, p.rebounds, p.assists),
  'Player Points + Rebounds': (p) => sum(p.points, p.rebounds),
  'Player Points + Assists': (p) => sum(p.points, p.assists),
  'Player Rebounds + Assists': (p) => sum(p.rebounds, p.assists),
};
const sum = (...xs) => (xs.some((x) => x == null) ? null : xs.reduce((t, x) => t + Number(x), 0));

const words = (s) => lower(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z ]+/g, ' ').split(/\s+/).filter((w) => w && !/^(jr|sr|ii|iii|iv)$/.test(w));
/** "K. Oubre Jr." is Kelly Oubre Jr.: the same surname and first initial. */
function findPlayer(players, name) {
  const want = words(name);
  if (!want.length) return null;
  const hits = players.filter((p) => {
    const got = words(p.player);
    if (!got.length || got[got.length - 1] !== want[want.length - 1]) return false;
    return want.length < 2 || got[0][0] === want[0][0];
  });
  return hits.length === 1 ? hits[0] : null;
}

/**
 * How one bet goes at a final score: 1 wins, 0 loses, 0.5 stake back, null
 * where the score does not decide it. `kindOf` says which scenario it rides.
 */
function reader(b, ctx) {
  let w = parseBetMarket(b.market, b.selection, b.sport ?? ctx.sport);
  /*
   * A multi's leg often arrives with no market, only its selection: "Total
   * Over 225.0 points", "Philadelphia 76ers -7.5 points", "New York Knicks".
   * Each of those says what it is on its own, and nothing else is guessed.
   */
  if (!w && !b.market) {
    const sel = String(b.selection ?? '');
    const bare = sel.replace(/\s*[+-]?\d+(\.\d+)?\s*(points?|pts|goals?)?\s*$/i, '').trim();
    if (/^(total\s+)?(over|under)\b/i.test(sel)) w = parseBetMarket('Total', sel.replace(/^total\s+/i, ''), b.sport ?? ctx.sport);
    else if (/[+-]\d+(\.\d+)?\s*(points?|pts|goals?)?\s*$/i.test(sel) && sideOfName(bare, ctx.home, ctx.away)) w = parseBetMarket('Line', sel.replace(/\s*(points?|pts|goals?)\s*$/i, ''), b.sport ?? ctx.sport);
    else if (sideOfName(sel, ctx.home, ctx.away) && words(sel).length <= words(`${ctx.home} ${ctx.away}`).length) w = parseBetMarket('Head to Head', sel, b.sport ?? ctx.sport);
  }
  if (!w) return { group: 'other', label: b.market ?? 'Other', depends: null, at: () => null };
  const id = w.marketIds?.[0] ?? '';
  // A half or a quarter is settled on a score this does not carry.
  if (/^(\d[hqp]|ot|et)_/.test(id) || /^(1st|2nd|3rd|4th) /.test(w.market ?? '')) {
    return { group: 'period', label: b.market ?? 'Period market', depends: null, at: () => null };
  }
  const side = (name) => (/^(the )?(draw|tie)$/i.test(String(name ?? '').trim()) ? 3 : sideOfName(name ?? '', ctx.home, ctx.away));
  const team = (s) => (s === 1 ? ctx.home : s === 2 ? ctx.away : 'Draw');

  if (w.kind === 'moneyline') {
    const s = side(w.name);
    if (!s) return { group: 'other', label: b.market ?? 'Other', depends: null, at: () => null };
    const dnb = id === 'dnb';
    const drawCounts = !dnb && (s === 3 || DRAW_SPORT.test(ctx.sport ?? '')) && !/overtime|inc ot/i.test(b.market ?? '');
    return {
      group: dnb ? 'Draw No Bet' : 'Head to Head', label: team(s), depends: 'margin', side: s,
      at: (H, A) => (H === A ? (s === 3 ? 1 : drawCounts ? 0 : 0.5) : s === 3 ? 0 : (s === 1) === (H > A) ? 1 : 0),
    };
  }
  if (w.kind === 'spread' && id === 'spread') {
    const s = side(w.name);
    if (s !== 1 && s !== 2 || w.line == null) return { group: 'other', label: b.market ?? 'Other', depends: null, at: () => null };
    return {
      group: 'Line', label: `${team(s)} ${w.line > 0 ? '+' : ''}${w.line}`, depends: 'margin', side: s,
      at: (H, A) => { const d = (s === 1 ? H - A : A - H) + w.line; return d > 0 ? 1 : d < 0 ? 0 : 0.5; },
    };
  }
  if (w.kind === 'total') {
    const s = w.qualifier ? side(w.qualifier) : null;
    if (w.qualifier && s !== 1 && s !== 2) return { group: 'other', label: b.market ?? 'Other', depends: null, at: () => null };
    const over = w.side === 'over';
    return {
      group: s ? 'Team Total' : 'Total', label: `${s ? `${team(s)} ` : ''}${over ? 'Over' : 'Under'} ${w.line}`,
      depends: s ? 'score' : 'total', over, line: w.line, teamSide: s,
      at: (H, A) => { const t = s === 1 ? H : s === 2 ? A : H + A; return t === w.line ? 0.5 : (t > w.line) === over ? 1 : 0; },
      // Points only go up: an over that has landed cannot lose, an under that has gone cannot win.
      lockedAt: (H, A) => { const t = s === 1 ? H : s === 2 ? A : H + A; return t > w.line; },
    };
  }
  if (w.kind === 'btts') {
    const yes = /^yes$/i.test(w.name ?? '');
    return { group: 'Both Teams to Score', label: yes ? 'Yes' : 'No', depends: 'score', at: (H, A) => ((H > 0 && A > 0) === yes ? 1 : 0), lockedAt: (H, A) => H > 0 && A > 0 };
  }
  if (w.kind === 'live' && w.match === 'margin') {
    const s = side(w.name);
    const band = BAND(w.band);
    if (s !== 1 && s !== 2 || !band) return { group: 'other', label: b.market ?? 'Other', depends: null, at: () => null };
    return {
      group: 'Winning Margin', label: `${team(s)} ${w.band}`, depends: 'margin', side: s,
      at: (H, A) => { const m = s === 1 ? H - A : A - H; return m >= band[0] && m <= band[1] ? 1 : 0; },
    };
  }
  if (w.kind === 'live' && w.match === 'tri') {
    const s = w.either ? 0 : side(w.name);
    if (!w.either && s !== 1 && s !== 2) return { group: 'other', label: b.market ?? 'Other', depends: null, at: () => null };
    return {
      group: 'Tri Bet', label: w.either ? `Either by 1-${w.line}` : `${team(s)} ${w.line + 1}+`, depends: 'margin', side: s || null,
      at: (H, A) => { const m = H - A; return w.either ? (m !== 0 && Math.abs(m) <= w.line ? 1 : 0) : (s === 1 ? m : -m) > w.line ? 1 : 0; },
    };
  }
  if (w.kind === 'live' && w.match === 'score') {
    const [a, c] = w.score.split('_').map(Number);
    const s = w.draw ? 3 : side(w.name);
    if (!s) return { group: 'other', label: b.market ?? 'Other', depends: null, at: () => null };
    return {
      group: 'Correct Score', label: `${team(s)} ${a}-${c}`, depends: 'score',
      at: (H, A) => (s === 3 ? (H === A && H === a ? 1 : 0) : s === 1 ? (H === a && A === c ? 1 : 0) : A === a && H === c ? 1 : 0),
    };
  }
  if (w.kind === 'live' && w.match === 'oddeven') {
    const odd = w.name === 'odd';
    return { group: 'Odd / Even', label: odd ? 'Odd' : 'Even', depends: 'total', at: (H, A) => (((H + A) % 2 === 1) === odd ? 1 : 0) };
  }
  if (w.kind === 'prop' && !w.scorer && PROP_STAT[w.market] && w.line != null) {
    const over = w.side !== 'under';
    const value = () => { const p = findPlayer(ctx.players, w.name); return p && p.played !== false ? PROP_STAT[w.market](p) : null; };
    return {
      group: 'Player Props', label: `${w.name} ${over ? 'Over' : 'Under'} ${w.line} ${w.market.replace(/^Player /, '')}`, depends: 'stat',
      at: () => { const v = value(); return v == null ? null : v === w.line ? 0.5 : (v > w.line) === over ? 1 : 0; },
      lockedAt: () => { const v = value(); return v != null && v > w.line; },
    };
  }
  return { group: w.kind === 'prop' ? 'Player Props' : 'other', label: `${b.selection ?? ''}`.trim() || (b.market ?? 'Other'), depends: null, at: () => null };
}

/* ----------------------------------------------------------------- the answer */

const MARGIN_RANGE = (sport) => (/basket/i.test(sport) ? 30 : /american|nfl|gridiron/i.test(sport) ? 28 : /soccer|hockey|^football$/i.test(sport) ? 5 : /rugby|aussie|afl/i.test(sport) ? 40 : 20);

export async function liabilityFor(fixtureId, { bets = null } = {}) {
  const [raw, event, stats] = await Promise.all([
    // The Bets tab's own read where the caller has it: it is the slow part.
    bets ?? betsForFixture(fixtureId),
    eventById(fixtureId, { live: true }).catch(() => null),
    playerStats(fixtureId).catch(() => null),
  ]);
  if (!raw?.configured) return { configured: false };
  const home = nameOf(event?.home) ?? null;
  const away = nameOf(event?.away) ?? null;
  const sport = event?.sport ?? null;
  const H = num(event?.homeScore);
  const A = num(event?.awayScore);
  const status = event?.status ?? null;
  const finished = /^(completed|finished|ended|final)$/i.test(String(status ?? ''));
  const hasScore = H != null && A != null && (event?.isLive || finished);
  const players = (stats?.teams ?? []).flatMap((t) => t.players ?? []);
  const ctx = { home, away, sport, players };

  const singles = [];
  const multis = [];
  for (const [brand, list] of [['swiftbet', raw.swiftbet?.bets], ['mybet', raw.mybet?.bets], ['multis', raw.multis?.bets]]) {
    for (const b of list ?? []) {
      // A rejected bet was never taken: it is on the Bets tab, and in no figure here.
      if (b.rejected || !(b.stake > 0) || !(b.price > 1)) continue;
      (isMulti(b) ? multis : singles).push({ ...b, brand, sport: b.sport ?? sport });
    }
  }

  const blank = () => ({ bets: 0, stake: 0, toPay: 0, open: 0, openStake: 0, settledPl: 0, standing: 0, locked: 0, undecidedStake: 0 });
  /*
   * The hold: EVERY ticket with a leg on this game, whatever it is. Singles,
   * same-game multis and multis, on any market, read or not. What was staked,
   * what has resulted, and what we kept of it. Keyed by book and by kind of
   * ticket so the page can cut it either way.
   */
  const holdBlank = () => ({ bets: 0, stake: 0, open: 0, openStake: 0, toPay: 0, settled: 0, settledStake: 0, settledPl: 0 });
  const hold = new Map();
  const addHold = (brand, type, b, done) => {
    for (const k of ['all|all', `${brand}|all`, `all|${type}`, `${brand}|${type}`]) {
      const h = hold.get(k) ?? hold.set(k, holdBlank()).get(k);
      h.bets++; h.stake += b.stake;
      if (done != null) { h.settled++; h.settledStake += b.stake; h.settledPl += done; }
      else { h.open++; h.openStake += b.stake; h.toPay += b.stake * (b.price - 1); }
    }
  };
  /** Every leg on this game: a same-game multi, whose whole payout is this game's to decide. */
  const isSgm = (b) => /sgm|same.?game/i.test(b.betType ?? '') || (Array.isArray(b.legs) && b.legs.length > 1 && b.legs.every((l) => l.here === true));
  const total = blank();
  const brands = new Map();
  const markets = new Map();
  const marginBets = [];
  const totalBets = [];
  const result = { home: 0, draw: 0, away: 0, bets: 0 };
  const unread = { bets: 0, stake: 0, toPay: 0 };
  const rows = [];

  for (const b of singles) {
    const r = reader(b, ctx);
    const toPay = b.stake * (b.price - 1);
    const done = settledPl(b);
    addHold(b.brand, 'single', b, done);
    const br = brands.get(b.brand) ?? brands.set(b.brand, blank()).get(b.brand);
    let state = null;
    for (const t of [total, br]) {
      t.bets++; t.stake += b.stake;
      if (done != null) { t.settledPl += done; continue; }
      t.open++; t.openStake += b.stake; t.toPay += toPay;
    }
    // Where it sits in the breakdown: open bets by what they would pay,
    // resulted ones by what they did. A finished game is all the second kind.
    const mk = markets.get(r.group) ?? markets.set(r.group, new Map()).get(r.group);
    const sel = mk.get(r.label) ?? mk.set(r.label, { label: r.label, bets: 0, stake: 0, toPay: 0, settled: 0, settledPl: 0, brands: {} }).get(r.label);
    sel.bets++; sel.stake += b.stake;
    sel.brands[b.brand] = (sel.brands[b.brand] ?? 0) + b.stake;
    if (done != null) { sel.settled++; sel.settledPl += done; state = settledState(done); }
    else {
      // Which what-if it rides.
      sel.toPay += toPay;
      if (r.depends === 'margin') marginBets.push({ b, r });
      else if (r.depends === 'total') totalBets.push({ b, r });
      if (!r.depends) { unread.bets++; unread.stake += b.stake; unread.toPay += toPay; }
      if (r.group === 'Head to Head') {
        result.bets++;
        result.home += bookPl(b, r.at(1, 0));
        result.away += bookPl(b, r.at(0, 1));
        result.draw += bookPl(b, r.at(0, 0));
      }
      // As it stands: the bet judged on the score now.
      const now = hasScore || r.depends === 'stat' ? r.at(H ?? 0, A ?? 0) : null;
      const canJudge = r.depends === 'stat' ? players.length > 0 : hasScore && r.depends != null;
      if (canJudge && now != null) {
        const locked = finished || (r.lockedAt ? r.lockedAt(H ?? 0, A ?? 0) : false);
        const pl = bookPl(b, now);
        for (const t of [total, br]) { t.standing += pl; if (locked) t.locked += pl; else t.undecidedStake += b.stake; }
        state = now === 0.5 ? 'push' : locked ? (now === 1 ? 'landed' : 'gone') : now === 1 ? 'winning' : 'losing';
      } else {
        for (const t of [total, br]) t.undecidedStake += b.stake;
      }
    }
    rows.push({ id: b.id, brand: b.brand, user: b.user ?? null, placedAt: b.placedAt ?? null, market: b.market, selection: b.selection, stake: r2(b.stake), price: b.price, toPay: r2(toPay), bonus: !!b.bonus, state, kind: 'single' });
  }

  // The position at every final margin (home minus away) and every total.
  const R = MARGIN_RANGE(sport ?? '');
  const marginCurve = [];
  if (marginBets.length) {
    for (let m = -R; m <= R; m++) {
      let pl = 0;
      for (const { b, r } of marginBets) pl += bookPl(b, r.at(m > 0 ? m : 0, m < 0 ? -m : 0));
      marginCurve.push({ m, pl: r2(pl) });
    }
  }
  const totalCurve = [];
  if (totalBets.length) {
    const lines = totalBets.map((x) => x.r.line).filter((l) => l != null);
    const lo = Math.floor(Math.min(...lines, hasScore ? H + A : Infinity)) - 1;
    const hi = Math.ceil(Math.max(...lines)) + 1;
    // One point at each bet's line either side is all a total can change at.
    const marks = new Set([lo, hi]);
    for (const l of lines) { marks.add(Math.floor(l)); marks.add(Math.ceil(l)); marks.add(Math.floor(l) + (Number.isInteger(l) ? 1 : 0)); marks.add(Math.ceil(l) - (Number.isInteger(l) ? 1 : 0)); }
    for (const t of [...marks].filter((t) => t >= 0).sort((x, y) => x - y)) {
      let pl = 0;
      // An even and an odd split of the same total decide an odd/even bet differently; the total is what is charted.
      for (const { b, r } of totalBets) pl += bookPl(b, r.at(Math.ceil(t / 2), Math.floor(t / 2)));
      totalCurve.push({ t, pl: r2(pl) });
    }
  }

  // Multis: what is riding through this game, and what this game has already killed.
  const aggBlank = () => ({ bets: 0, stake: 0, toPay: 0, open: 0, openStake: 0, alive: 0, aliveStake: 0, aliveToPay: 0, dead: 0, deadStake: 0, settledPl: 0, winning: 0, winningToPay: 0 });
  const multiAgg = aggBlank();
  // Same-game multis apart from the rest: nothing outside this game can save us from one.
  const sgmAgg = aggBlank();
  for (const b of multis) {
    const toPay = b.stake * (b.price - 1);
    const done = settledPl(b);
    const sgm = isSgm(b);
    const mAgg = sgm ? sgmAgg : multiAgg;
    addHold(b.brand, sgm ? 'sgm' : 'multi', b, done);
    mAgg.bets++; mAgg.stake += b.stake;
    let state = null;
    if (done != null) { mAgg.settledPl += done; state = settledState(done); }
    else {
      mAgg.toPay += toPay; mAgg.open++; mAgg.openStake += b.stake;
      // A leg here that is losing, on the score now, takes the ticket with it.
      let dead = false;
      let judged = false;
      // Every leg on this game read, and every one of them in front right now.
      let allAhead = true;
      // A ticket that carries no legs is listed by its one leg on this game.
      const legs = b.legs?.length ? b.legs : [{ market: b.market, selection: b.selection, here: true }];
      for (const leg of legs) {
        if (leg.here === false) continue;
        const market = leg.market && !/^(multi|sgm|parlay)\b/i.test(leg.market) ? leg.market : null;
        const r = reader({ ...b, market, selection: leg.selection }, ctx);
        const canJudge = r.depends === 'stat' ? players.length > 0 : hasScore && r.depends != null;
        if (!canJudge) { allAhead = false; continue; }
        const now = r.at(H ?? 0, A ?? 0);
        if (now == null) { allAhead = false; continue; }
        judged = true;
        if (now !== 1) allAhead = false;
        const locked = finished || (r.lockedAt ? r.lockedAt(H ?? 0, A ?? 0) : false);
        // Only a leg that cannot come back kills it; a losing leg mid-game is still alive.
        if (now === 0 && locked) dead = true;
      }
      if (dead) { mAgg.dead++; mAgg.deadStake += b.stake; state = 'gone'; }
      else {
        mAgg.alive++; mAgg.aliveStake += b.stake; mAgg.aliveToPay += toPay; state = judged ? 'alive' : null;
        // Only where the ticket lists its legs: one leg in front says nothing about the others.
        if (judged && allAhead && b.legs?.length) { mAgg.winning++; mAgg.winningToPay += toPay; state = 'winning'; }
      }

    }
    rows.push({ id: b.id, brand: b.brand, user: b.user ?? null, placedAt: b.placedAt ?? null, market: `${sgm ? 'SGM' : b.betType ?? 'Multi'}${b.legCount ? ` · ${b.legCount} legs` : ''}`, selection: (b.legs ?? []).filter((l) => l.here !== false).map((l) => l.selection).filter(Boolean).join(' + ') || b.selection, stake: r2(b.stake), price: b.price, toPay: r2(toPay), bonus: !!b.bonus, state, kind: 'multi' });
  }

  const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? r2(v) : v]));
  const worst = marginCurve.length ? marginCurve.reduce((a, x) => (x.pl < a.pl ? x : a)) : null;
  const best = marginCurve.length ? marginCurve.reduce((a, x) => (x.pl > a.pl ? x : a)) : null;
  return {
    configured: true,
    generatedAt: new Date().toISOString(),
    fixture: { home, away, sport, status, isLive: !!event?.isLive, finished, homeScore: H, awayScore: A, hasScore },
    total: round(total),
    brands: [...brands].map(([brand, v]) => ({ brand, ...round(v) })).sort((a, b) => b.stake - a.stake),
    result: result.bets ? round(result) : null,
    markets: [...markets].map(([group, sels]) => {
      const list = [...sels.values()].map((s) => ({ ...round(s), brands: round(s.brands) })).sort((a, b) => b.toPay - a.toPay || a.settledPl - b.settledPl);
      const add = (k) => r2(list.reduce((t, s) => t + s[k], 0));
      return { group, bets: add('bets'), stake: add('stake'), toPay: add('toPay'), settled: add('settled'), settledPl: add('settledPl'), selections: list };
    }).sort((a, b) => b.stake - a.stake),
    marginCurve, worst, best,
    totalCurve,
    unread: round(unread),
    multis: round(multiAgg),
    sgms: round(sgmAgg),
    // Every ticket: all of it, then each book, each cut by kind of ticket.
    hold: ['all', ...[...new Set([...hold.keys()].map((k) => k.split('|')[0]))].filter((b) => b !== 'all')].map((brand) => ({
      brand,
      ...Object.fromEntries(['all', 'single', 'sgm', 'multi'].map((type) => [type, round(hold.get(`${brand}|${type}`) ?? holdBlank())])),
    })),
    // The biggest tickets by what they could cost, then by stake.
    bigBets: rows.sort((a, b) => b.stake - a.stake).slice(0, 25),
  };
}

/**
 * The open singles on every fixture, in one pass: bets, stake and what they
 * pay beyond their stakes if they all won. For the strip of games across the
 * top of the board, where a figure a game is all there is room for.
 *
 * Two reads of the open bets (the same two the firmers page makes) and one of
 * the mapping for the events they are on. No multis: a multi's payout is not
 * one game's, and finding its legs is the slow part of the Bets tab.
 */
export async function openByFixture() {
  if (!betsConfigured) return { configured: false, fixtures: {} };
  const db = await betsDb();
  if (!db) return { configured: false, fixtures: {} };
  const since = new Date(Date.now() - WINDOW_MS);
  const [swift, multi] = await Promise.all([openSwift(db, since).catch(() => []), openMulti(db, since).catch(() => [])]);
  const byEvent = new Map();
  for (const b of [...swift, ...multi]) {
    const stake = num(b.stake);
    const price = num(b.price);
    if (!b.eventId || !(stake > 0) || !(price > 1)) continue;
    const e = byEvent.get(String(b.eventId)) ?? byEvent.set(String(b.eventId), { bets: 0, stake: 0, toPay: 0 }).get(String(b.eventId));
    e.bets++; e.stake += stake; e.toPay += stake * (price - 1);
  }
  if (!byEvent.size) return { configured: true, fixtures: {} };
  const ids = [...byEvent.keys()];
  const links = await (await coll('eventMapping'))
    .find({ gutsy_event_id: { $in: [...ids, ...ids.map(Number).filter(Number.isFinite)] }, optic_fixture_id: { $ne: null } })
    .project({ _id: 0, gutsy_event_id: 1, optic_fixture_id: 1 })
    .toArray();
  const fixtures = {};
  for (const l of links) {
    const e = byEvent.get(String(l.gutsy_event_id));
    if (!e) continue;
    const f = (fixtures[l.optic_fixture_id] ??= { bets: 0, stake: 0, toPay: 0 });
    f.bets += e.bets; f.stake += e.stake; f.toPay += e.toPay;
  }
  for (const f of Object.values(fixtures)) { f.stake = r2(f.stake); f.toPay = r2(f.toPay); }
  return { configured: true, generatedAt: new Date().toISOString(), fixtures };
}
