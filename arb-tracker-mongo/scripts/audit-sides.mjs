// Are the brands' prices on the right team?
//
// Swiftbet and Mybet each say which team is home, and neither always agrees
// with the fixture: Swiftbet lists neutral-site college games in its own
// order, and Mybet has had the away team as home. Trusting the label put one
// team's price on the other's row (Drake v Davidson, 18 Dec 2026: Swiftbet's
// 2.45 on Drake set against every other book's Davidson at 1.57).
//
// For every mapped fixture still to start, this reports:
//
//   crossed     the brand lists the game the other way round from us. Not a
//               fault: the code turns it round. Listed so the number is known.
//   dropped     rows the last check in brandOddsFor threw out because the
//               selection names one team and the row was on the other. Each
//               is a side the code got wrong and should be zero.
//   far over    a head-to-head of ours 25% or more above the median of three
//               or more other books. A flipped side looks exactly like this,
//               so anything listed is worth opening.
//
// Usage:
//   node --env-file=.env --env-file=.env.local scripts/audit-sides.mjs [--days 7] [--verbose]
//
// Exits 1 when anything was dropped or is far over, so a scheduler can alert.

import { coll } from '../server/lib/mongo.mjs';
import { betsDb } from '../server/lib/betsMongo.mjs';
import { brandCrossed, brandOddsForMany } from '../server/lib/brandOdds.mjs';
import { arbTracker } from '../server/lib/arbs.mjs';
import { cachedBoard } from '../server/lib/queries.mjs';

const argv = process.argv.slice(2);
const days = Number(argv[argv.indexOf('--days') + 1]) > 0 && argv.includes('--days') ? Number(argv[argv.indexOf('--days') + 1]) : 7;
const verbose = argv.includes('--verbose');

// The fixtures the site itself lists, so home and away are the ones it draws.
const now = Date.now();
const board = (await cachedBoard()) ?? [];
const upcoming = board.filter((e) => !e.isLive && e.home && e.away && Date.parse(e.startsAt) > now && Date.parse(e.startsAt) - now <= days * 864e5);
const links = await (await coll('eventMapping'))
  .find({ optic_fixture_id: { $in: upcoming.map((e) => e.id) }, gutsy_event_id: { $ne: null } })
  .project({ _id: 0, optic_fixture_id: 1, provider: 1, gutsy_event_id: 1 })
  .toArray();
const linked = new Set(links.map((l) => l.optic_fixture_id));
const fixtures = upcoming.filter((e) => linked.has(e.id)).map((e) => ({ fixture_id: e.id, home_team: e.home, away_team: e.away, sport: e.league?.id ?? e.sport }));
const byId = new Map(fixtures.map((f) => [f.fixture_id, f]));
console.log(`${fixtures.length} mapped fixtures start in the next ${days} days`);

// Swiftbet's own order, against ours.
const db = await betsDb();
const swiftLinks = links.filter((l) => l.provider === 'swift' && byId.has(l.optic_fixture_id));
const evs = await db.collection('events')
  .find({ _id: { $in: swiftLinks.map((l) => String(l.gutsy_event_id)) } })
  .project({ 'teams.name': 1, 'teams.team_position': 1 })
  .toArray();
const teamsOf = new Map(evs.map((e) => [e._id, e.teams ?? []]));
const crossed = [];
for (const l of swiftLinks) {
  const f = byId.get(l.optic_fixture_id);
  const pairs = (teamsOf.get(String(l.gutsy_event_id)) ?? []).map((t) => ({ name: t.name, side: /^home$/i.test(t.team_position ?? '') ? 1 : /^away$/i.test(t.team_position ?? '') ? 2 : null }));
  if (brandCrossed(pairs, f.home_team, f.away_team)) crossed.push(`${f.fixture_id} ${f.home_team} v ${f.away_team} (${f.sport})`);
}
console.log(`\ncrossed: Swiftbet lists ${crossed.length} of ${swiftLinks.length} the other way round (handled)`);
if (verbose) for (const c of crossed) console.log('  ', c);

// What the last check threw out, read off its own log line.
const dropped = [];
const warn = console.warn;
console.warn = (...a) => { if (String(a[0]).startsWith('[brand-sides]')) dropped.push(String(a[0])); else warn(...a); };
await brandOddsForMany(fixtures.map((f) => ({ id: f.fixture_id, home: f.home_team, away: f.away_team, sport: f.sport })));
console.warn = warn;
console.log(`\ndropped: ${dropped.length} fixture(s) had a row on the wrong team`);
for (const d of dropped) console.log('  ', d);

// A head-to-head of ours far above everyone else's.
const { rows } = await arbTracker({ hours: days * 24, minBooks: 3 });
const far = rows.filter((r) => /^(moneyline|moneyline_3way|dnb)$/.test(r.marketId ?? '') && r.books >= 3 && r.median > 1 && r.price / r.median - 1 >= 0.25 && r.median < 6);
console.log(`\nfar over: ${far.length} head-to-head price(s) 25% or more above the median`);
for (const r of far) console.log(`   ${r.fixtureId} ${r.event}: ${r.brand} ${r.selection} ${r.price} against a median of ${r.median} over ${r.books} books`);

process.exit(dropped.length || far.length ? 1 : 0);
