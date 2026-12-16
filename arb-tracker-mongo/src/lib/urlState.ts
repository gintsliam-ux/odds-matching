import { useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * A filter that lives in the URL.
 *
 * Every toggle on these pages used to be component state, which meant the
 * address bar said `/movers` whether you were looking at every market or the
 * nine that had moved 5% since open — so a view could be arrived at but never
 * sent to anyone, and a refresh threw it away.
 *
 * `replace` rather than `push`, deliberately: clicking four filter chips should
 * not put four entries in the history and make Back a slow walk out of the
 * page. The URL is a description of where you are, not a record of how you got
 * there.
 *
 * A value equal to the default is REMOVED from the query rather than written,
 * so the common view has a clean URL and what remains in it is what somebody
 * actually chose.
 */
/**
 * One order for the query, whatever was clicked last.
 *
 * `tab` first and `view` second, then everything else as it stood. Written in
 * the order things were touched, the same view came out as `?stats=bets&tab=stats`
 * one time and `?tab=stats&stats=bets` the next, and two links to one place
 * should be one link.
 */
const LEAD = ['tab', 'view'];
function ordered(params: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams();
  for (const k of LEAD) for (const v of params.getAll(k)) out.append(k, v);
  for (const [k, v] of params) if (!LEAD.includes(k)) out.append(k, v);
  return out;
}

/**
 * What belongs to ONE tab of the event page, and so goes when the tab does.
 *
 * `view` is the sub-tab of whichever tab is open — the market group on
 * Markets, All / Leaders / Bets on Stats, the prop market on Props — and
 * `lines` and `team` are the Props filters. The last three are the names
 * those sub-tabs used to be written under (`market=specials`, `stats=bets`,
 * `prop=points`): still read, so a link somebody saved opens where it did,
 * and cleared here so they do not linger.
 */
const TAB_SCOPED = ['view', 'lines', 'team', 'market', 'stats', 'prop'];

/**
 * The event page's tab.
 *
 * Changing it drops the tab-scoped parameters. They used to stay: open Bets
 * under Stats, look at Specials under Markets, end on Details, and the
 * address read `?stats=bets&market=specials&tab=details` — three tabs' state
 * describing one, and it followed you to the next event.
 */
export function useTabParam(fallback: string): [string, (v: string) => void] {
  const [params, setParams] = useSearchParams();
  const value = params.get('tab') ?? fallback;
  const set = useCallback(
    (v: string) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const k of TAB_SCOPED) next.delete(k);
          if (!v || v === fallback) next.delete('tab');
          else next.set('tab', v);
          return ordered(next);
        },
        { replace: true },
      );
    },
    [fallback, setParams],
  );
  return [value, set];
}

/** The old name of each tab's sub-tab parameter. */
const LEGACY_VIEW: Record<string, string> = { markets: 'market', stats: 'stats', props: 'prop' };

/**
 * Rewrite an old-style query as soon as the page opens on one.
 *
 * Reading the old names kept saved links working, but left them looking as
 * they did: `?stats=bets` with no tab opens Markets, where `stats` means
 * nothing, and sat in the address bar until a tab was clicked. So on arrival
 * the open tab's old parameter becomes `view`, the other tabs' are dropped,
 * and the order is put right. A query already in the new form is untouched.
 */
export function useTidyEventQuery(tab: string): void {
  const [params, setParams] = useSearchParams();
  const messy = Object.values(LEGACY_VIEW).some((k) => params.has(k));
  useEffect(() => {
    if (!messy) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        const own = LEGACY_VIEW[tab];
        const carried = own ? next.get(own) : null;
        for (const k of Object.values(LEGACY_VIEW)) next.delete(k);
        if (carried && carried !== 'all' && !next.has('view')) next.set('view', carried);
        return ordered(next);
      },
      { replace: true },
    );
  }, [messy, tab, setParams]);
}

/**
 * The open tab's sub-tab: `?tab=stats&view=bets`, `?tab=markets&view=specials`.
 *
 * One name for all of them, because only one tab is open at a time and the
 * tab already says whose view it is. `legacy` is the name this sub-tab was
 * written under before; it is read when `view` is absent and removed on the
 * first change.
 */
export function useViewParam(legacy: string, fallback: string): [string, (v: string) => void] {
  const [params, setParams] = useSearchParams();
  const value = params.get('view') ?? params.get(legacy) ?? fallback;
  const set = useCallback(
    (v: string) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete(legacy);
          if (!v || v === fallback) next.delete('view');
          else next.set('view', v);
          return ordered(next);
        },
        { replace: true },
      );
    },
    [legacy, fallback, setParams],
  );
  return [value, set];
}

export function useParam(key: string, fallback: string): [string, (v: string) => void] {
  const [params, setParams] = useSearchParams();
  const value = params.get(key) ?? fallback;

  const set = useCallback(
    (v: string) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (!v || v === fallback) next.delete(key);
          else next.set(key, v);
          return ordered(next);
        },
        { replace: true },
      );
    },
    [key, fallback, setParams],
  );

  return [value, set];
}

/** The same, for a number — the page keeps its arithmetic, the URL keeps text. */
export function useNumParam(
  key: string,
  fallback: number,
): [number, (v: number) => void] {
  const [raw, setRaw] = useParam(key, String(fallback));
  const parsed = Number(raw);
  return [
    Number.isFinite(parsed) ? parsed : fallback,
    useCallback((v: number) => setRaw(String(v)), [setRaw]),
  ];
}

/** And for a flag, present or absent rather than `=true` / `=false`. */
export function useFlagParam(key: string, fallback: boolean): [boolean, (v: boolean) => void] {
  const [raw, setRaw] = useParam(key, fallback ? '1' : '');
  return [
    raw === '1' || raw === 'true',
    useCallback((v: boolean) => setRaw(v ? '1' : ''), [setRaw]),
  ];
}
