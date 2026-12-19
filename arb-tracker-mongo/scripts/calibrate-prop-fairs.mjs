// Are the prop fairs right? Checked against what the players actually did.
//
// A fair price says how often a thing happens: a fair of 4.00 is one time in
// four. So take every "over" the feed gives a fair for, across every finished
// NBA game with stored closes and a box score, and count how often it landed.
// Backing every one of them at the fair should break even. If it loses, the
// fairs are too SHORT (they say it happens more often than it does); if it
// wins, they are too long.
//
// This is every line the books priced, not the ones customers chose, so it
// separates a biased fair from customers picking the best prices.
//
// Split by how the fair was made (the feed's blend_tier):
//   core / fallback   a book priced both sides of that line: an exact de-vig
//   estimated         no book did; each book's margin is borrowed from its
//                     nearest two-sided line
// and by the fair price.
//
//   node --env-file=.env --env-file=.env.local scripts/calibrate-prop-fairs.mjs [--games 150] [--from 2026-11-01]

import { coll } from '../server/lib/mongo.mjs';
import { apiPropClose } from '../server/lib/sportApi.mjs';
import { playerStats } from '../server/lib/queries.mjs';

const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : d);
const GAMES = Number(opt('games', 150));
const FROM = new Date(opt('from', '2026-11-01'));

const sum = (...xs) => (xs.some((x) => x == null) ? null : xs.reduce((t, x) => t + Number(x), 0));
const STAT = {
  'Player Points': (p) => p.points,
  'Player Rebounds': (p) => p.rebounds,
  'Player Assists': (p) => p.assists,
  'Player Made Threes': (p) => p.threes,
  'Player Points + Rebounds + Assists': (p) => sum(p.points, p.rebounds, p.assists),
  'Player Points + Rebounds': (p) => sum(p.points, p.rebounds),
  'Player Points + Assists': (p) => sum(p.points, p.assists),
  'Player Rebounds + Assists': (p) => sum(p.rebounds, p.assists),
};
const key = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z]+/g, ' ').trim();

const fixtures = await (await coll('fixtures'))
  .find({ tournament: 'NBA', status: 'completed', scheduled_start: { $gte: FROM } })
  .project({ _id: 0, fixture_id: 1, scheduled_start: 1 })
  .sort({ scheduled_start: -1 })
  .limit(GAMES)
  .toArray();

const samples = [];
let used = 0;
for (const f of fixtures) {
  const [rows, box] = await Promise.all([apiPropClose(f.fixture_id).catch(() => []), playerStats(f.fixture_id).catch(() => null)]);
  const players = new Map();
  for (const t of box?.teams ?? []) for (const p of t.players ?? []) if (p.played !== false) players.set(key(p.player), p);
  if (rows.length < 300 || players.size < 10) continue;
  used++;
  const seen = new Set();
  for (const r of rows) {
    // One line once: the fair is the same on every book's row of it.
    if (r.outcome_no !== 1 || r.fair_blend == null || !STAT[r.market_name] || r.line == null) continue;
    const k = `${r.market_name}|${r.normalized_selection ?? r.selection}|${r.line}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const p = players.get(key(r.selection));
    const v = p ? STAT[r.market_name](p) : null;
    if (v == null || v === r.line) continue; // did not play, or a push
    const prices = rows.filter((x) => x.outcome_no === 1 && x.market_name === r.market_name && x.line === r.line && (x.normalized_selection ?? x.selection) === (r.normalized_selection ?? r.selection) && !['tab', 'swiftbet', 'mybet'].includes(x.sportsbook)).map((x) => Number(x.close_price)).filter((x) => x > 1).sort((a, b) => a - b);
    samples.push({ game: used, tier: r.blend_tier === 'estimated' ? 'estimated' : 'two-sided', fair: Number(r.fair_blend), raw: Number(r.fair_uncorrected ?? r.fair_blend), won: v > r.line ? 1 : 0, median: prices[Math.floor(prices.length / 2)] ?? null, best: prices[prices.length - 1] ?? null });
  }
}

const BANDS = [[1, 1.5], [1.5, 2], [2, 3], [3, 5], [5, 10], [10, 1e9]];
const pct = (v) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`.padStart(8);
console.log(`${used} NBA games, ${samples.length} overs with a fair and a result\n`);
for (const tier of ['two-sided', 'estimated']) {
  const set = samples.filter((s) => s.tier === tier);
  console.log(`${tier}: ${set.length}`);
  console.log('fair price'.padEnd(11), 'n'.padStart(7), 'expected'.padStart(9), 'landed'.padStart(7), ' back at fair', ' at median', '  at best', '  fair should be x');
  for (const [lo, hi] of [...BANDS, [1, 1e9]]) {
    const b = set.filter((s) => s.fair >= lo && s.fair < hi);
    if (b.length < 30) continue;
    const exp = b.reduce((t, s) => t + 1 / s.fair, 0);
    const won = b.reduce((t, s) => t + s.won, 0);
    // The return on a dollar a line: a fair that is right returns nothing.
    const roi = (f) => { const u = b.filter((s) => f(s) != null); return u.reduce((t, s) => t + (s.won ? f(s) - 1 : -1), 0) / (u.length || 1); };
    console.log((hi > 1e8 ? (lo === 1 ? 'all' : `${lo}+`) : `${lo}-${hi}`).padEnd(11), String(b.length).padStart(7), exp.toFixed(0).padStart(9), String(won).padStart(7), '   ', pct(roi((s) => s.fair)), '  ', pct(roi((s) => s.median)), ' ', pct(roi((s) => s.best)), '      ', (exp / won).toFixed(3));
  }
  console.log('');
}

/*
 * A correction for the estimated fairs, fitted and then checked on other games.
 *
 * The usual calibration: the true chance as a curve in the log-odds of the
 * chance the fair states. Fitted on the odd-numbered games by maximum
 * likelihood and judged on the even-numbered ones, so the check is not the
 * fit marking its own work.
 */
const logit = (q) => Math.log(q / (1 - q));
const sig = (x) => 1 / (1 + Math.exp(-x));
const xOf = (fair) => logit(Math.min(0.999, Math.max(0.001, 1 / fair)));
// A short price needs next to nothing and a long one a lot, so the line bends:
// the squared term is only let act on the long side of evens.
const feats = (fair) => { const x = xOf(fair); const neg = Math.min(0, x); return [1, x, neg * neg]; };

/** Logistic regression by Newton's method on a small set of features. */
function fit(set) {
  const n = 3;
  let w = [0, 1, 0];
  for (let it = 0; it < 60; it++) {
    const g = new Array(n).fill(0);
    const h = Array.from({ length: n }, () => new Array(n).fill(0));
    for (const s of set) {
      const f = feats(s.fair);
      const pr = sig(f[0] * w[0] + f[1] * w[1] + f[2] * w[2]);
      const v = pr * (1 - pr);
      for (let a = 0; a < n; a++) { g[a] += (s.won - pr) * f[a]; for (let b = 0; b < n; b++) h[a][b] += v * f[a] * f[b]; }
    }
    // Solve h d = g by elimination.
    const m = h.map((row, a) => [...row, g[a]]);
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
      [m[c], m[piv]] = [m[piv], m[c]];
      for (let r = 0; r < n; r++) { if (r === c) continue; const k = m[r][c] / m[c][c]; for (let q = c; q <= n; q++) m[r][q] -= k * m[c][q]; }
    }
    const d = m.map((row, a) => row[n] / row[a]);
    w = w.map((x, a) => x + d[a]);
    if (d.reduce((t, x) => t + Math.abs(x), 0) < 1e-9) break;
  }
  return w;
}
const fix = (fair, w) => { const f = feats(fair); return 1 / sig(f[0] * w[0] + f[1] * w[1] + f[2] * w[2]); };
const est = samples.filter((s) => s.tier === 'estimated');
const train = est.filter((s) => s.game % 2 === 1);
const test = est.filter((s) => s.game % 2 === 0);
const w = fit(train);
const all = fit(est);
console.log(`correction fitted on ${train.length} estimated overs (odd games): ${w.map((x) => x.toFixed(4)).join(', ')}`);
console.log(`fitted on all ${est.length}: ${all.map((x) => x.toFixed(4)).join(', ')}`);
console.log(`what it does to a fair: ${[1.3, 1.8, 2.5, 4, 7, 12, 25, 50].map((f) => `${f} -> ${fix(f, all).toFixed(2)}`).join(', ')}`);
console.log(`\nchecked on the ${test.length} overs of the even games:`);
console.log('fair price'.padEnd(11), 'n'.padStart(7), ' back at the fair as it is', ' back at the corrected fair');
for (const [lo, hi] of [...BANDS, [1, 1e9]]) {
  const set = test.filter((s) => s.fair >= lo && s.fair < hi);
  if (set.length < 30) continue;
  const roi = (f) => set.reduce((t, s) => t + (s.won ? f(s) - 1 : -1), 0) / set.length;
  console.log((hi > 1e8 ? (lo === 1 ? 'all' : `${lo}+`) : `${lo}-${hi}`).padEnd(11), String(set.length).padStart(7), '          ', pct(roi((s) => s.fair)), '                  ', pct(roi((s) => fix(s.fair, w))));
}
// The long end on its own: is 10+ one thing or several?
for (const [lo, hi] of [[10, 15], [15, 25], [25, 50], [50, 1e9]]) {
  const set = test.filter((s) => s.fair >= lo && s.fair < hi);
  if (set.length < 30) continue;
  const roi = (f) => set.reduce((t, s) => t + (s.won ? f(s) - 1 : -1), 0) / set.length;
  console.log(`  ${lo}-${hi > 1e8 ? '' : hi}`.padEnd(11), String(set.length).padStart(7), '          ', pct(roi((s) => s.fair)), '                  ', pct(roi((s) => fix(s.fair, w))), '  landed', set.reduce((t, s) => t + s.won, 0));
}
process.exit(0);
