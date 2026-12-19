// How good is the fair we ESTIMATE for a prop line a book prices one way only?
//
// The feed and the site both do it the same way: take the book's margin from
// its own nearest line that it prices both ways, and assume it holds at the
// one-sided line. This measures that against a truth we do have: lines where
// OTHER books price both sides, whose exact de-vigged fairs are averaged.
//
// For every (player, market, line, side) where two or more other books are
// two-sided, and for each book that is one-sided there, three estimates:
//
//   borrowed   price x the nearest two-sided line's overround (what we do now)
//   power      the exponent that de-vigs the nearest two-sided line, applied
//              to the one-sided price: more margin on longer prices
//   odds       the odds-ratio that de-vigs the nearest two-sided line, applied
//              the same way
//
// Reported as estimate / truth - 1, by price band. Negative is too short.
//
//   node --env-file=.env --env-file=.env.local scripts/test-prop-estimate.mjs [--games 12]

if (process.env.MONGO_URI) { process.env.MIRROR_URI = process.env.MONGO_URI; process.env.MIRROR_DB = process.env.MONGO_DB; delete process.env.MONGO_URI; }
const { apiPropClose } = await import('../server/lib/sportApi.mjs');
const { cachedBoard } = await import('../server/lib/queries.mjs');

const argv = process.argv.slice(2);
const games = argv.includes('--games') ? Number(argv[argv.indexOf('--games') + 1]) : 12;
const SKIP = new Set(['tab', 'swiftbet', 'mybet']);
const OVR_MIN = 1.005, OVR_MAX = 1.25;

const solve = (f, lo, hi) => { for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (f(m) > 0) lo = m; else hi = m; } return (lo + hi) / 2; };
// The exponent k with (1/a)^k + (1/b)^k = 1.
const powerK = (a, b) => solve((k) => (1 / a) ** k + (1 / b) ** k - 1, 1, 3);
// The odds ratio c with q(a) + q(b) = 1, q(p) = x / (c + x - c x), x = 1/p.
const oddsQ = (p, c) => { const x = 1 / p; return x / (c + x - c * x); };
const oddsC = (a, b) => solve((c) => oddsQ(a, c) + oddsQ(b, c) - 1, 1, 3);

const board = (await cachedBoard()) ?? [];
const now = Date.now();
const done = board.filter((e) => ['NBA', 'NFL', 'NBL', 'Euroleague'].includes(e.league?.name) && Date.parse(e.startsAt) < now);
const samples = [];
let used = 0;
for (const e of done) {
  const rows = await apiPropClose(e.id).catch(() => []);
  if (rows.length < 300) continue;
  used++;
  // player|market -> book -> line -> { 1: over, 2: under }
  const by = new Map();
  for (const r of rows) {
    const p = Number(r.close_price);
    if (!(p > 1) || r.is_lay || SKIP.has(r.sportsbook) || (r.outcome_no !== 1 && r.outcome_no !== 2)) continue;
    const pk = `${r.market_id}|${r.normalized_selection ?? r.selection}`;
    const books = by.get(pk) ?? by.set(pk, new Map()).get(pk);
    const lines = books.get(r.sportsbook) ?? books.set(r.sportsbook, new Map()).get(r.sportsbook);
    const sides = lines.get(r.line ?? 0) ?? lines.set(r.line ?? 0, {}).get(r.line ?? 0);
    if (sides[r.outcome_no] == null || p > sides[r.outcome_no]) sides[r.outcome_no] = p;
  }
  const two = (s) => { if (!(s?.[1] > 1) || !(s?.[2] > 1)) return null; const o = 1 / s[1] + 1 / s[2]; return o >= OVR_MIN && o <= OVR_MAX ? o : null; };
  for (const books of by.values()) {
    const lines = new Set();
    for (const l of books.values()) for (const k of l.keys()) lines.add(k);
    for (const line of lines) {
      for (const side of [1, 2]) {
        // Truth: the other books that price this line both ways.
        const exact = [];
        for (const [book, l] of books) { const s = l.get(line); const o = two(s); if (o) exact.push({ book, prob: 1 / s[side] / o }); }
        for (const [book, l] of books) {
          const s = l.get(line);
          const p = s?.[side];
          if (!(p > 1)) continue;
          const others = exact.filter((x) => x.book !== book);
          if (others.length < 2) continue;
          const truth = others.reduce((t, x) => t + x.prob, 0) / others.length;
          const oneSided = !two(s);
          // This book's nearest OTHER line it prices both ways.
          let near = null;
          for (const [l2, s2] of l) { if (l2 === line) continue; const o2 = two(s2); if (o2 && (!near || Math.abs(l2 - line) < near.d)) near = { d: Math.abs(l2 - line), o: o2, s: s2 }; }
          if (!near) continue;
          const k = powerK(near.s[1], near.s[2]);
          const c = oddsC(near.s[1], near.s[2]);
          samples.push({
            oneSided, price: p, dist: near.d, truth: 1 / truth,
            borrowed: p * near.o, power: p ** k, odds: 1 / oddsQ(p, c),
          });
        }
      }
    }
  }
  if (used >= games) break;
}

const bands = [[1, 1.5], [1.5, 2], [2, 3], [3, 5], [5, 10], [10, 1000]];
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const mean = (a) => a.reduce((t, x) => t + x, 0) / (a.length || 1);
const pct = (v) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`.padStart(8);
for (const [label, set] of [['ONE-SIDED at this book (the real case)', samples.filter((s) => s.oneSided)], ['two-sided at this book, estimated as if it were not (bigger sample)', samples.filter((s) => !s.oneSided)]]) {
  console.log(`\n${label}: ${set.length} prices from ${used} games`);
  console.log('price band'.padEnd(12), 'n'.padStart(6), ' | mean error:', 'borrowed'.padStart(8), 'power'.padStart(8), 'odds'.padStart(8), ' | median abs error:', 'borrowed'.padStart(8), 'power'.padStart(8), 'odds'.padStart(8));
  for (const [lo, hi] of [...bands, [1, 1000]]) {
    const b = set.filter((s) => s.price >= lo && s.price < hi);
    if (!b.length) continue;
    const err = (m) => b.map((s) => s[m] / s.truth - 1);
    console.log((hi === 1000 && lo === 1 ? 'all' : `${lo}-${hi === 1000 ? '+' : hi}`).padEnd(12), String(b.length).padStart(6), ' |            ',
      pct(mean(err('borrowed'))), pct(mean(err('power'))), pct(mean(err('odds'))), ' |                  ',
      pct(med(err('borrowed').map(Math.abs))), pct(med(err('power').map(Math.abs))), pct(med(err('odds').map(Math.abs))));
  }
}
process.exit(0);
