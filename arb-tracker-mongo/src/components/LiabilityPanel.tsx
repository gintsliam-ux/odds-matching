import { Fragment, useEffect, useState } from 'react';
import { Scale } from 'lucide-react';
import { fetchLiability, type Liability, type LiabilityBet, type LiabilityHold, type LiabilityTotals } from '../lib/db';
import { BRAND_LABEL, brandBadge } from '../lib/brands';
import { dateTime } from '../lib/times';
import { Bone } from './Skeleton';

/**
 * Liability: what we stand to win or lose on this fixture.
 *
 * Every figure is OURS. Green is money we keep, red is money we pay. Read top
 * to bottom it answers, in order: how much is on, which result hurts, how it
 * stands on the score right now, where the money sits, and whose it is.
 *
 * The sums are the server's (server/lib/liability.mjs); this only draws them.
 */

const money = (n: number | null | undefined, sign = false) =>
  n == null
    ? '–'
    : `${sign && n > 0 ? '+' : ''}${n.toLocaleString(undefined, { style: 'currency', currency: 'AUD', maximumFractionDigits: Math.abs(n) >= 1000 ? 0 : 2 })}`;
const tone = (n: number | null | undefined) => (n == null || n === 0 ? 'text-slate-300' : n > 0 ? 'text-emerald-400' : 'text-rose-400');
const TH = 'px-3 py-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-500';
const CARD = 'rounded-xl border border-surface-border bg-white/[0.02]';

function Tile({ label, value, sub, className = '' }: { label: string; value: string; sub?: string; className?: string }) {
  return (
    <div className={`${CARD} px-3 py-2.5`}>
      <div className="text-[11px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-0.5 text-lg font-semibold tabular-nums ${className || 'text-slate-100'}`}>{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-slate-500">{sub}</div>}
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className={`${CARD} overflow-hidden`}>
      <header className="flex flex-wrap items-baseline gap-x-3 border-b border-surface-border/60 px-3 py-2">
        <h3 className="text-[13px] font-semibold text-slate-100">{title}</h3>
        {note && <p className="text-[11px] text-slate-500">{note}</p>}
      </header>
      {children}
    </section>
  );
}

/** Our result at every final margin: a bar a point, green up, red down. */
function MarginChart({ curve, home, away, now }: { curve: { m: number; pl: number }[]; home: string; away: string; now: number | null }) {
  const max = Math.max(1, ...curve.map((c) => Math.abs(c.pl)));
  const [hover, setHover] = useState<{ m: number; pl: number } | null>(null);
  const shown = hover ?? (now != null ? curve.find((c) => c.m === Math.max(curve[0].m, Math.min(curve[curve.length - 1].m, now))) ?? null : null);
  const side = (m: number) => (m === 0 ? 'Level' : `${m > 0 ? home : away} by ${Math.abs(m)}${Math.abs(m) === Math.abs(curve[0].m) ? '+' : ''}`);
  return (
    <div className="px-3 pb-3 pt-2">
      <div className="mb-1 flex items-center justify-between text-[11px] text-slate-500">
        <span>{away} wins by more</span>
        <span className="tabular-nums text-slate-300">
          {shown ? <>{side(shown.m)}: <b className={tone(shown.pl)}>{money(shown.pl, true)}</b></> : 'Hover a bar for the figure'}
        </span>
        <span>{home} wins by more</span>
      </div>
      <div className="flex h-28 items-stretch gap-px" onMouseLeave={() => setHover(null)}>
        {curve.map((c) => {
          const h = (Math.abs(c.pl) / max) * 50;
          const isNow = now != null && c.m === Math.max(curve[0].m, Math.min(curve[curve.length - 1].m, now));
          return (
            <div
              key={c.m}
              onMouseEnter={() => setHover(c)}
              title={`${side(c.m)}: ${money(c.pl, true)}`}
              className={`relative flex-1 ${isNow ? 'bg-amber-400/10' : c.m === 0 ? 'bg-white/[0.04]' : ''} hover:bg-white/[0.06]`}
            >
              <div
                className={`absolute inset-x-0 ${c.pl >= 0 ? 'bg-emerald-500/70' : 'bg-rose-500/70'}`}
                style={c.pl >= 0 ? { bottom: '50%', height: `${h}%` } : { top: '50%', height: `${h}%` }}
              />
              {isNow && <div className="absolute inset-y-0 left-1/2 w-px bg-amber-400" />}
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-[10px] tabular-nums text-slate-600">
        <span>{Math.abs(curve[0].m)}+</span>
        <span>level</span>
        <span>{curve[curve.length - 1].m}+</span>
      </div>
    </div>
  );
}

const STATE: Record<NonNullable<LiabilityBet['state']>, [string, string]> = {
  won: ['Won', 'bg-rose-500/15 text-rose-300'],
  lost: ['Lost', 'bg-emerald-500/15 text-emerald-300'],
  void: ['Void', 'bg-white/10 text-slate-300'],
  winning: ['Winning', 'bg-rose-500/10 text-rose-300'],
  losing: ['Losing', 'bg-emerald-500/10 text-emerald-300'],
  landed: ['Landed', 'bg-rose-500/20 text-rose-200'],
  gone: ['Gone', 'bg-emerald-500/20 text-emerald-200'],
  push: ['Level', 'bg-white/10 text-slate-300'],
  alive: ['Alive', 'bg-amber-500/15 text-amber-300'],
};

const NO_HOLD: LiabilityHold = { bets: 0, stake: 0, open: 0, openStake: 0, toPay: 0, settled: 0, settledStake: 0, settledPl: 0 };
const TYPE_LABEL = { single: 'Singles', sgm: 'Same-game multis', multi: 'Multis' } as const;
/** Our result as a share of the stakes that have resulted. */
const pct = (h: LiabilityHold) => (h.settledStake > 0 ? `${((h.settledPl / h.settledStake) * 100).toFixed(1)}%` : '–');

function HoldRow({ label, badge, h, strong = false }: { label: string; badge?: string; h: LiabilityHold; strong?: boolean }) {
  const cell = `px-3 ${strong ? 'py-1.5' : 'py-1 text-xs'} text-right tabular-nums`;
  return (
    <tr className={`border-t ${strong ? 'border-surface-border/60' : 'border-surface-border/30'}`}>
      <td className={`px-3 ${strong ? 'py-1.5' : 'py-1 pl-7 text-xs text-slate-500'}`}>
        {badge ? <span className={brandBadge(badge)}>{label}</span> : strong ? <span className="font-semibold text-slate-200">{label}</span> : label}
      </td>
      <td className={`${cell} text-slate-300`}>{h.bets}</td>
      <td className={`${cell} text-slate-300`}>{money(h.stake)}</td>
      <td className={`${cell} text-slate-300`}>{h.open ? `${h.open} · ${money(h.openStake)}` : '–'}</td>
      <td className={`${cell} text-rose-300`}>{h.toPay ? money(-h.toPay) : '–'}</td>
      <td className={`${cell} text-slate-300`}>{h.settled ? `${h.settled} · ${money(h.settledStake)}` : '–'}</td>
      <td className={`${cell} ${h.settled ? tone(h.settledPl) : 'text-slate-600'}`}>{h.settled ? money(h.settledPl, true) : '–'}</td>
      <td className={`${cell} ${h.settled ? tone(h.settledPl) : 'text-slate-600'}`}>{pct(h)}</td>
    </tr>
  );
}

function BrandRow({ label, badge, t }: { label: string; badge?: string; t: LiabilityTotals }) {
  return (
    <tr className="border-t border-surface-border/60">
      <td className="px-3 py-1.5">{badge ? <span className={brandBadge(badge)}>{label}</span> : <span className="font-semibold text-slate-200">{label}</span>}</td>
      <td className="px-3 py-1.5 text-right tabular-nums text-slate-300">{t.bets}</td>
      <td className="px-3 py-1.5 text-right tabular-nums text-slate-300">{money(t.stake)}</td>
      <td className="px-3 py-1.5 text-right tabular-nums text-slate-300">{t.open ? `${t.open} · ${money(t.openStake)}` : '–'}</td>
      <td className="px-3 py-1.5 text-right tabular-nums text-rose-300">{t.toPay ? money(-t.toPay) : '–'}</td>
      <td className={`px-3 py-1.5 text-right tabular-nums ${tone(t.standing)}`}>{t.open ? money(t.standing, true) : '–'}</td>
      <td className={`px-3 py-1.5 text-right tabular-nums ${tone(t.locked)}`}>{t.locked ? money(t.locked, true) : '–'}</td>
      <td className={`px-3 py-1.5 text-right tabular-nums ${tone(t.settledPl)}`}>{t.bets - t.open ? money(t.settledPl, true) : '–'}</td>
    </tr>
  );
}

export function LiabilityPanel({ fixtureId, live }: { fixtureId: string; live: boolean }) {
  const [data, setData] = useState<Liability | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    setData(null);
    setError(null);
    const load = () =>
      fetchLiability(fixtureId).then(
        (d) => { if (!stop) { setData(d); setError(null); } },
        (e) => { if (!stop) setError(String(e?.message ?? e)); },
      );
    load();
    // The score moves it, so a game in play is re-read on the score's beat.
    const id = setInterval(load, live ? 10_000 : 60_000);
    return () => { stop = true; clearInterval(id); };
  }, [fixtureId, live]);

  if (error && !data) return <p className="p-4 text-sm text-rose-300">Could not load the liability: {error}</p>;
  if (!data) {
    return (
      <div role="status" aria-label="Loading liability" className="space-y-3 p-3">
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">{Array.from({ length: 5 }, (_, i) => <Bone key={i} className="h-16 rounded-xl" />)}</div>
        <Bone className="h-40 rounded-xl" />
        <Bone className="h-56 rounded-xl" />
      </div>
    );
  }
  return <LiabilityView data={data} />;
}

/** The page itself, from one answer. Apart from the loading, so it can be drawn and checked on its own. */
export function LiabilityView({ data }: { data: Liability }) {
  const { total, fixture, brands = [], markets = [], marginCurve = [], totalCurve = [], multis, sgms, hold = [], bigBets = [], result, worst, best, unread } = data;
  if (!data.configured || !total || !fixture) return <p className="p-4 text-sm text-slate-400">The bets are not available on this instance.</p>;
  if (!total.bets && !multis?.bets && !sgms?.bets) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
        <Scale size={20} className="text-slate-600" />
        <p className="text-sm text-slate-300">No bets on this fixture</p>
        <p className="text-xs text-slate-500">Nothing is riding on it at Swiftbet or Mybet.</p>
      </div>
    );
  }

  const home = fixture.home ?? 'Home';
  const away = fixture.away ?? 'Away';
  const score = fixture.hasScore ? `${fixture.homeScore}-${fixture.awayScore}` : null;
  const nowMargin = fixture.hasScore ? (fixture.homeScore ?? 0) - (fixture.awayScore ?? 0) : null;
  const nowTotal = fixture.hasScore ? (fixture.homeScore ?? 0) + (fixture.awayScore ?? 0) : null;
  const sideAt = (m: number) => (m === 0 ? 'level' : `${m > 0 ? home : away} by ${Math.abs(m)}`);
  // A run of totals with the same answer is one band.
  const totalBands: { from: number; to: number; pl: number }[] = [];
  for (const c of totalCurve) {
    const last = totalBands[totalBands.length - 1];
    if (last && last.pl === c.pl) last.to = c.t;
    else totalBands.push({ from: c.t, to: c.t, pl: c.pl });
  }
  const maxSel = Math.max(1, ...markets.flatMap((m) => m.selections.map((s) => Math.max(s.toPay, Math.abs(s.settledPl)))));
  // Nothing left open: the page is then what the game did to us, not what it might.
  const allDone = total.open === 0;
  const byType = hold[0] ?? { brand: 'all', all: NO_HOLD, single: NO_HOLD, sgm: NO_HOLD, multi: NO_HOLD };
  const all = byType.all;

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
      {/* Everything on the game first, then what is still open, then how it stands. */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        <Tile
          label="Overall hold"
          value={money(all.stake)}
          sub={`${all.bets} bets: ${byType.single.bets} singles, ${byType.sgm.bets} SGMs, ${byType.multi.bets} multis`}
        />
        <Tile
          label="Result so far"
          value={all.settled ? money(all.settledPl, true) : '–'}
          className={tone(all.settled ? all.settledPl : null)}
          sub={all.settled ? `${pct(all)} hold on ${money(all.settledStake)} resulted` : 'nothing resulted yet'}
        />
        <Tile
          label="Still open"
          value={all.open ? money(all.openStake) : '–'}
          sub={all.open ? `${all.open} bets; singles and SGMs pay up to ${money(byType.single.toPay + byType.sgm.toPay)}` : 'every bet has resulted'}
        />
        <Tile
          label={fixture.finished ? 'On the final score' : score ? `As it stands, ${score}` : 'As it stands'}
          value={score && total.open ? money(total.standing, true) : '–'}
          className={tone(score && total.open ? total.standing : null)}
          sub={score ? (total.open ? `open singles; ${money(total.locked, true)} cannot change` : 'no singles left open') : 'no score yet'}
        />
        <Tile
          label="Worst result"
          value={worst ? money(worst.pl, true) : '–'}
          className={tone(worst?.pl)}
          sub={worst ? `${sideAt(worst.m)}${best ? `; best ${money(best.pl, true)}` : ''}` : 'no open singles on the margin'}
        />
      </div>

      <Section title="Overall hold" note="Every bet with a leg on this game: singles, same-game multis and multis, on any market.">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                <th className={TH}>Book</th>
                <th className={`${TH} text-right`}>Bets</th>
                <th className={`${TH} text-right`}>Staked</th>
                <th className={`${TH} text-right`}>Open</th>
                <th className={`${TH} text-right`}>To pay</th>
                <th className={`${TH} text-right`}>Resulted</th>
                <th className={`${TH} text-right`}>Result</th>
                <th className={`${TH} text-right`}>Hold</th>
              </tr>
            </thead>
            <tbody>
              {hold.map((h) => (
                <Fragment key={h.brand}>
                  <HoldRow label={h.brand === 'all' ? 'All books' : BRAND_LABEL[h.brand] ?? h.brand} badge={h.brand === 'all' ? undefined : h.brand} h={h.all} strong />
                  {(['single', 'sgm', 'multi'] as const).filter((t) => h[t].bets > 0).map((t) => (
                    <HoldRow key={t} label={TYPE_LABEL[t]} h={h[t]} />
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-surface-border/60 px-3 py-2 text-xs text-slate-500">
          Hold is our result as a share of the stakes that have resulted. A multi's "to pay" needs its legs on other games to win too; a same-game multi's does not.
        </p>
      </Section>


      <Section title="Singles by book" note="How the singles stand on the score. Green is ours to keep, red is ours to pay.">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                <th className={TH}>Book</th>
                <th className={`${TH} text-right`}>Bets</th>
                <th className={`${TH} text-right`}>Staked</th>
                <th className={`${TH} text-right`}>Open</th>
                <th className={`${TH} text-right`}>To pay</th>
                <th className={`${TH} text-right`}>As it stands</th>
                <th className={`${TH} text-right`}>Locked in</th>
                <th className={`${TH} text-right`}>Settled</th>
              </tr>
            </thead>
            <tbody>
              {brands.map((b) => <BrandRow key={b.brand} label={BRAND_LABEL[b.brand] ?? b.brand} badge={b.brand} t={b} />)}
              {brands.length > 1 && <BrandRow label="All books" t={total} />}
            </tbody>
          </table>
        </div>
        {sgms && sgms.bets > 0 && (
          <p className="border-t border-surface-border/60 px-3 py-2 text-xs text-slate-400">
            <b className="text-slate-200">Same-game multis:</b> {sgms.bets} tickets, {money(sgms.stake)} staked.{' '}
            {sgms.open > 0 ? (
              <>
                {sgms.alive} still alive (up to <span className="text-rose-300">{money(-sgms.aliveToPay)}</span>)
                {sgms.winning > 0 && <>, {sgms.winning} with every leg in front right now (<span className="text-rose-300">{money(-sgms.winningToPay)}</span>)</>}
                {sgms.dead > 0 && <>; {sgms.dead} already beaten (<span className="text-emerald-400">{money(sgms.deadStake, true)}</span>)</>}.
              </>
            ) : 'None still open.'}{' '}
            {sgms.bets - sgms.open > 0 && <>Settled: <span className={tone(sgms.settledPl)}>{money(sgms.settledPl, true)}</span>.</>}
          </p>
        )}
        {multis && multis.bets > 0 && (
          <p className="border-t border-surface-border/60 px-3 py-2 text-xs text-slate-400">
            <b className="text-slate-200">Multis with a leg here:</b> {multis.bets} tickets, {money(multis.stake)} staked.{' '}
            {multis.open > 0 ? (
              <>
                {multis.alive} still alive ({money(multis.aliveStake)} staked, up to <span className="text-rose-300">{money(-multis.aliveToPay)}</span> if every other leg wins)
                {multis.dead > 0 && <>; {multis.dead} already beaten by this game (<span className="text-emerald-400">{money(multis.deadStake, true)}</span>)</>}.
              </>
            ) : 'None still open.'}{' '}
            {multis.bets - multis.open > 0 && <>Settled: <span className={tone(multis.settledPl)}>{money(multis.settledPl, true)}</span>.</>}
          </p>
        )}
      </Section>

      {(result || marginCurve.length > 0) && (
        <Section title="If it finishes…" note="Head to head, line, margin and tri bet singles, at every final margin.">
          {result && (
            <div className="flex flex-wrap gap-2 px-3 pt-3 text-sm">
              {([[`${home} win`, result.home], ['Draw', result.draw], [`${away} win`, result.away]] as [string, number][])
                .filter(([l, v]) => l !== 'Draw' || v !== 0)
                .map(([l, v]) => (
                  <span key={l} className="rounded-lg border border-surface-border bg-white/[0.03] px-2.5 py-1">
                    <span className="text-slate-400">{l}</span> <b className={`tabular-nums ${tone(v)}`}>{money(v, true)}</b>
                  </span>
                ))}
              <span className="self-center text-[11px] text-slate-500">head to head only, {result.bets} bets</span>
            </div>
          )}
          {marginCurve.length > 0 && <MarginChart curve={marginCurve} home={home} away={away} now={nowMargin} />}
        </Section>
      )}

      {totalBands.length > 1 && (
        <Section title="By total" note={nowTotal != null ? `Total singles. ${nowTotal} scored so far.` : 'Total singles, at each number the bets turn on.'}>
          <div className="flex flex-wrap gap-2 p-3 text-sm">
            {totalBands.map((x, i) => {
              const range = i === 0 ? `${x.to} or fewer` : i === totalBands.length - 1 ? `${x.from}+` : x.from === x.to ? `${x.from}` : `${x.from}–${x.to}`;
              const here = nowTotal != null && (i === 0 || nowTotal >= x.from) && (i === totalBands.length - 1 || nowTotal <= x.to);
              return (
                <span key={x.from} className={`rounded-lg border px-2.5 py-1 ${here ? 'border-amber-400/60 bg-amber-400/10' : 'border-surface-border bg-white/[0.03]'}`}>
                  <span className="tabular-nums text-slate-400">{range}</span> <b className={`tabular-nums ${tone(x.pl)}`}>{money(x.pl, true)}</b>
                </span>
              );
            })}
          </div>
        </Section>
      )}

      {markets.length > 0 && (
        <Section title={allDone ? 'Where the singles were' : 'Where the singles are'} note={allDone ? 'Singles by selection, and what each did to us.' : 'Singles by selection, biggest payout first. Result is on the ones already settled.'}>
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                <th className={TH}>Selection</th>
                <th className={`${TH} text-right`}>Bets</th>
                <th className={`${TH} text-right`}>Staked</th>
                <th className={`${TH} text-right`}>Pays if it wins</th>
                <th className={`${TH} text-right`}>Result</th>
                <th className={`${TH} w-1/5`} />
              </tr>
            </thead>
            <tbody>
              {markets.map((m) => (
                <Fragment key={m.group}>
                  <tr className="border-t border-surface-border/60 bg-white/[0.02]">
                    <td className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">{m.group === 'other' ? 'Other markets' : m.group === 'period' ? 'Halves and quarters' : m.group}</td>
                    <td className="px-3 py-1.5 text-right text-xs tabular-nums text-slate-500">{m.bets}</td>
                    <td className="px-3 py-1.5 text-right text-xs tabular-nums text-slate-500">{money(m.stake)}</td>
                    <td className="px-3 py-1.5 text-right text-xs tabular-nums text-slate-500">{m.toPay ? money(-m.toPay) : '–'}</td>
                    <td className={`px-3 py-1.5 text-right text-xs tabular-nums ${m.settled ? tone(m.settledPl) : 'text-slate-600'}`}>{m.settled ? money(m.settledPl, true) : '–'}</td>
                    <td />
                  </tr>
                  {m.selections.slice(0, 12).map((s) => (
                    <tr key={`${m.group}|${s.label}`} className="border-t border-surface-border/40">
                      <td className="px-3 py-1.5 text-slate-200">
                        {s.label}
                        <span className="ml-2 inline-flex gap-1 align-middle">
                          {Object.keys(s.brands).map((b) => <span key={b} className={brandBadge(b)} title={`${BRAND_LABEL[b] ?? b}: ${money(s.brands[b])} staked`}>{BRAND_LABEL[b] ?? b}</span>)}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-300">{s.bets}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-300">{money(s.stake)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-rose-300">{s.toPay ? money(-s.toPay) : '–'}</td>
                      <td className={`px-3 py-1.5 text-right tabular-nums ${s.settled ? tone(s.settledPl) : 'text-slate-600'}`}>{s.settled ? money(s.settledPl, true) : '–'}</td>
                      <td className="px-3 py-1.5">
                        {s.toPay > 0
                          ? <div className="h-1.5 rounded bg-rose-500/60" style={{ width: `${Math.max(2, (s.toPay / maxSel) * 100)}%` }} />
                          : s.settled > 0 && s.settledPl !== 0 && <div className={`h-1.5 rounded ${s.settledPl > 0 ? 'bg-emerald-500/60' : 'bg-rose-500/60'}`} style={{ width: `${Math.max(2, (Math.abs(s.settledPl) / maxSel) * 100)}%` }} />}
                      </td>
                    </tr>
                  ))}
                  {m.selections.length > 12 && (
                    <tr key={`${m.group}|more`} className="border-t border-surface-border/40"><td colSpan={6} className="px-3 py-1.5 text-xs text-slate-500">and {m.selections.length - 12} smaller selections</td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
          {unread && unread.bets > 0 && (
            <p className="border-t border-surface-border/60 px-3 py-2 text-xs text-slate-500">
              {unread.bets} open {unread.bets === 1 ? 'bet' : 'bets'} ({money(unread.stake)} staked, {money(-unread.toPay)} to pay) are on markets the final score does not settle here, such as a half, a quarter or a scorer. They are in the totals above and in none of the what-ifs.
            </p>
          )}
        </Section>
      )}

      <Section title="Biggest bets" note="By stake, singles and multis. The chip is the customer's side: red is one going against us.">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                <th className={TH}>Book</th>
                <th className={TH}>User</th>
                <th className={TH}>Placed</th>
                <th className={TH}>Bet</th>
                <th className={`${TH} text-right`}>Stake</th>
                <th className={`${TH} text-right`}>Price</th>
                <th className={`${TH} text-right`}>To pay</th>
                <th className={TH}>Now</th>
              </tr>
            </thead>
            <tbody>
              {bigBets.map((b) => (
                <tr key={`${b.brand}|${b.id}`} className="border-t border-surface-border/60">
                  <td className="px-3 py-1.5"><span className={brandBadge(b.brand)}>{BRAND_LABEL[b.brand] ?? b.brand}</span></td>
                  <td className="px-3 py-1.5 tabular-nums text-slate-400">{b.user ?? '–'}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-xs text-slate-500">{b.placedAt ? dateTime(b.placedAt) : '–'}</td>
                  <td className="px-3 py-1.5">
                    <div className="text-slate-200">{b.selection ?? '–'}</div>
                    <div className="text-[11px] text-slate-500">{b.market}{b.bonus ? ' · bonus bet' : ''}</div>
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-slate-200">{money(b.stake)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-slate-300">{b.price.toFixed(2)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-rose-300">{money(-b.toPay)}</td>
                  <td className="px-3 py-1.5">
                    {b.state ? <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${STATE[b.state][1]}`}>{STATE[b.state][0]}</span> : <span className="text-slate-600">–</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}
