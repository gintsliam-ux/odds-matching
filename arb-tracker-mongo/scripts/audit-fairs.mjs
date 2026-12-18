// Does every market we capture get a blend fair, and are the fairs sane?
//
// Takes upcoming fixtures from each sport (and the stored prop closes of a few
// just-finished games), works out the blend for every outcome of every market
// the way the ticker does, and reports per market:
//
//   outcomes   how many outcomes had two or more books pricing them
//   fair       how many of those got a blend
//   vs median  the blend against the median price of the same outcome. A fair
//              is a price with the margin out, so it should sit a little above
//              the median: 1.02 to 1.10 on a two-way, more on a long shot.
//   odd        blends under the median, or more than 40% over the best price.
//
//   node --env-file=.env --env-file=.env.local scripts/audit-fairs.mjs [--per 4] [--verbose]

if (process.env.MONGO_URI) { process.env.MIRROR_URI = process.env.MONGO_URI; process.env.MIRROR_DB = process.env.MONGO_DB; delete process.env.MONGO_URI; }
const { apiOddsForFixture, apiPropClose } = await import('../server/lib/sportApi.mjs');
const { cachedBoard } = await import('../server/lib/queries.mjs');
const { contradicted, fairsFor, fieldFairs, marginFairs, groupKey, outcomeKey } = await import('../server/lib/fair.mjs');

const argv = process.argv.slice(2);
const per = argv.includes('--per') ? Number(argv[argv.indexOf('--per') + 1]) : 4;
const verbose = argv.includes('--verbose');
const SCORER = /scorer|first_touchdown|last_touchdown/;
const MARGIN = /winning_margin/;
const OPEN = /correct_score/;

const stats = new Map();
const odd = [];
const stat = (k) => stats.get(k) ?? stats.set(k, { outcomes: 0, fair: 0, ratios: [], oneBook: 0 }).get(k);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

function audit(rows, field, label, family = (r) => r.market_id) {
  const groups = new Map();
  for (const r of rows) { if (r.is_lay) continue; const k = groupKey(r); if (k) (groups.get(k) ?? groups.set(k, []).get(k)).push(r); }
  for (const g of groups.values()) {
    const id = family(g[0]);
    const s = stat(id);
    const numbered = g.some((r) => r.outcome_no != null);
    const keyOf = (r) => (numbered ? r.outcome_no : outcomeKey(r));
    const byOutcome = new Map();
    for (const r of g) { const p = Number(r[field]); if (!(p > 1) || String(r.status).toLowerCase() === 'suspended') continue; const k = keyOf(r); if (k == null) continue; (byOutcome.get(k) ?? byOutcome.set(k, new Map()).get(k)).set(r.sportsbook, Math.max(p, byOutcome.get(k)?.get(r.sportsbook) ?? 0)); }
    for (const [k, books] of byOutcome) {
      if (books.size < 2) { s.oneBook++; continue; }
      s.outcomes++;
      const f = numbered ? fairsFor(g, k, { field })
        : SCORER.test(id) ? { fairBlend: null }
        : MARGIN.test(id) ? marginFairs(g, k, { field })
        : fieldFairs(g, k, { field, open: OPEN.test(id), sum: /double_chance/.test(id) ? 2 : 1 });
      const prices = [...books.values()];
      // What the site does with a fair shorter than the books' own prices.
      if (contradicted(f.fairBlend, prices)) { s.thrown = (s.thrown ?? 0) + 1; continue; }
      if (f.fairBlend == null) continue;
      s.fair++;
      const med = median(prices);
      const ratio = f.fairBlend / med;
      s.ratios.push(ratio);
      if (ratio < 0.995 || f.fairBlend > Math.max(...prices) * 1.4) odd.push(`${label} | ${id} | ${g.find((r) => keyOf(r) === k)?.selection} ${g[0].line ?? ''} | fair ${f.fairBlend} (${f.fairBooks}) median ${med} best ${Math.max(...prices)} books ${prices.length}`);
    }
  }
}

const board = (await cachedBoard()) ?? [];
const now = Date.now();
const bySport = new Map();
for (const e of board.filter((e) => !e.isLive && Date.parse(e.startsAt) > now).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))) {
  const list = bySport.get(e.sport) ?? bySport.set(e.sport, []).get(e.sport);
  list.push(e);
}
let fixtures = 0;
for (const [sport, list] of bySport) {
  // The busiest games of the sport: the ones the books price most widely.
  let n = 0;
  for (const e of list.slice(0, 40)) {
    const rows = await apiOddsForFixture(e.id).catch(() => []);
    if (new Set(rows.map((r) => r.sportsbook)).size < 5) continue;
    audit(rows, 'current_price', `${sport}: ${e.name}`);
    fixtures++;
    if (++n >= per) break;
  }
}
// Player props: the stored closes of games in the leagues the collectors keep.
let propGames = 0;
for (const e of board.filter((e) => ['NBA', 'NFL', 'NBL', 'Euroleague'].includes(e.league?.name) && Date.parse(e.startsAt) < now).slice(0, 60)) {
  const rows = await apiPropClose(e.id).catch(() => []);
  if (rows.length < 200) continue;
  audit(rows, 'close_price', `${e.league.name}: ${e.name}`, (r) => `prop: ${r.market_name}`);
  if (++propGames >= per) break;
}

console.log(`${fixtures} upcoming fixtures across ${bySport.size} sports, ${propGames} games of stored prop closes\n`);
console.log('market'.padEnd(44), 'outcomes'.padStart(8), 'fair'.padStart(6), '%'.padStart(5), 'vs median'.padStart(10), 'p95'.padStart(6), 'max'.padStart(6));
const fam = [...stats].filter(([, s]) => s.outcomes > 0).sort((a, b) => b[1].outcomes - a[1].outcomes);
for (const [id, s] of fam) {
  const r = s.ratios.sort((a, b) => a - b);
  console.log(id.padEnd(44).slice(0, 44), String(s.outcomes).padStart(8), String(s.fair).padStart(6), `${Math.round((100 * s.fair) / s.outcomes)}`.padStart(5),
    (r.length ? median(r).toFixed(3) : '-').padStart(10), (r.length ? r[Math.floor(r.length * 0.95)].toFixed(2) : '-').padStart(6), (r.length ? r[r.length - 1].toFixed(2) : '-').padStart(6));
}
console.log(`\nthrown out as shorter than the books' own prices: ${[...stats.values()].reduce((t, s) => t + (s.thrown ?? 0), 0)} of ${[...stats.values()].reduce((t, s) => t + s.fair + (s.thrown ?? 0), 0)}`);
console.log(`odd: ${odd.length}`);
for (const o of odd.slice(0, verbose ? 500 : 25)) console.log('  ', o);
process.exit(0);
