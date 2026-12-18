// How many of the ticker's last bets are priced against other books, and how many get a blend fair, by kind of market.
//
//   node --env-file=.env --env-file=.env.local scripts/audit-fair-coverage.mjs [eg] [kinds regex] [ok]
//
// PROD=1 reads the way the deployed site does; CLOSE=1 judges started games at their closing prices.
// PROD=1 reads the way the deployed site does: the price API, with the mirror for mapping.
if (process.env.PROD) { process.env.MIRROR_URI = process.env.MONGO_URI; process.env.MIRROR_DB = process.env.MONGO_DB; delete process.env.MONGO_URI; }
const { betTicker, isPropBet, enrich } = await import('../server/lib/ticker.mjs');
const r = await betTicker({});
let bets = r.bets ?? r.rows ?? r;
if (process.env.CLOSE) {
  const started = bets.filter((b) => Date.parse(b.startsAt) < Date.now()).map(({ prices, fairBlend, fairPinnacle, fairBooks, fairEstimated, ...b }) => ({ ...b }));
  bets = (await enrich(started, {}, { closing: true })).bets;
}
const kindOf = (b) => {
  const m = `${b.market ?? ''}`.toLowerCase();
  if (/correct score/.test(m)) return 'correct score';
  if (/tri.?bet/.test(m)) return 'tri bet';
  if (/margin/.test(m)) return 'margin';
  if (/double chance/.test(m)) return 'double chance';
  if (/ and /.test(m)) return 'combo';
  if (/first.*scorer|last.*scorer|first goalscorer/.test(m)) return 'first/last scorer';
  if (/anytime/.test(m)) return 'anytime scorer';
  if (/odd|even/.test(m)) return 'odd/even';
  if (/half.?time.*full|double result/.test(m)) return 'ht/ft';
  if (isPropBet(b)) return 'player prop';
  if (/head to head|match result|win\b|money ?line|h2h/.test(m)) return 'head to head';
  if (/line|handicap|spread/.test(m)) return 'handicap';
  if (/total|over|under/.test(m)) return 'total';
  return 'other';
};
const t = {};
for (const b of bets) {
  const k = kindOf(b);
  const x = (t[k] ??= { n: 0, priced: 0, fair: 0, eg: [] });
  x.n++;
  if (b.prices && Object.keys(b.prices).length) x.priced++;
  if (b.fairBlend != null) { x.fair++; if (process.argv[4] && x.ok?.length < 4 || process.argv[4] && !x.ok) (x.ok ??= []).push(`OK ${b.brand}|${b.market}|${b.outcome}|${b.event}|took ${b.price} fair ${b.fairBlend}${b.fairEstimated ? '~' : ''} (${b.fairBooks}) pinn ${b.fairPinnacle ?? '-'} px ${JSON.stringify(b.prices)}`); } else if (x.eg.length < (process.argv[2] ? 40 : 0)) x.eg.push(`${b.brand}|${b.sport}|${b.market}|${b.outcome ?? b.pick ?? b.selectionName ?? b.runner}|${b.event}|px=${b.prices ? Object.keys(b.prices).length : 0}`);
}
console.log('bets', bets.length, Object.keys(bets[0]).join(','));
const only = process.argv[3] ? new RegExp(process.argv[3]) : null;
for (const [k, v] of Object.entries(t).sort((a, b) => b[1].n - a[1].n)) {
  if (only && !only.test(k)) continue;
  console.log(`${k.padEnd(18)} ${String(v.n).padStart(4)}  priced ${String(v.priced).padStart(4)}  blend ${String(v.fair).padStart(4)}`);
  for (const e of [...(v.ok ?? []), ...v.eg]) console.log('      ', e);
}
process.exit(0);
