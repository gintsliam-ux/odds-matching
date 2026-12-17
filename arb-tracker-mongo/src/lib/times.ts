/**
 * How a time reads, everywhere on the site.
 *
 * Each page had its own: the ticker wrote a bet's time as "14:32" and its
 * start as "17 Dec, 08:00", the firmers page wrote both dated but the start
 * as "in 2h 5m", the arb tracker "2h 5m" with no "in", late bets its own
 * copy of the dated form. The same moment looked like four different things
 * depending on the tab. Two forms now, used by all of them.
 */

/** A moment: "17 Dec, 14:32". Always dated, so a feed that spans days is never ambiguous. */
export function dateTime(v: string | null | undefined): string {
  if (!v) return '–';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '–';
  return d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/**
 * The distance to a start: "in 9m", "in 2h 5m", "in 3d", or "started 12m ago".
 *
 * "Started", not a negative: something still listed after its start is its
 * own case. Empty when there is no time to measure.
 */
export function countdown(v: string | null | undefined): string {
  if (!v) return '';
  const ms = new Date(v).getTime() - Date.now();
  if (!Number.isFinite(ms)) return '';
  const mins = Math.round(Math.abs(ms) / 60_000);
  const span = mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${Math.floor(mins / 1440)}d`;
  return ms <= 0 ? `started ${span} ago` : `in ${span}`;
}

/**
 * When something starts, as a table shows it: the distance while it is within
 * a day either side, since that is when the distance is the useful thing, and
 * the dated moment beyond that.
 */
export function startText(v: string | null | undefined): string {
  if (!v) return '–';
  const ms = new Date(v).getTime() - Date.now();
  if (!Number.isFinite(ms)) return '–';
  return Math.abs(ms) < 24 * 3_600_000 ? countdown(v) : dateTime(v);
}
