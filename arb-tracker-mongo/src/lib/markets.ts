export interface Bookmaker {
  id: string;
  name: string;
  /** Brand colour for the logo chip. */
  color: string;
  /** Short mark shown in the logo chip when no image is set. */
  mark: string;
  /** Optional real logo image; falls back to the mark chip when absent. */
  logoUrl?: string;
}

// The core fixed-odds columns, shown for every sport in this order. `id`
// matches the canonical `sportsbook` key in the odds table (see the `books`
// reference table — e.g. `ladbrokes`, not `ladbrokes_australia`).
export const BOOKMAKERS: Bookmaker[] = [
  { id: 'pinnacle', name: 'Pinnacle', color: '#c81e1e', mark: 'PIN', logoUrl: '/logos/brands/pinnacle.png' },
  { id: 'tab', name: 'TAB', color: '#009845', mark: 'TAB', logoUrl: '/logos/brands/tab.png' },
  { id: 'sportsbet', name: 'Sportsbet', color: '#2563eb', mark: 'SP', logoUrl: '/logos/brands/sportsbet.png' },
  { id: 'bet365', name: 'Bet365', color: '#059669', mark: '365', logoUrl: '/logos/brands/bet365.png' },
  { id: 'tabtouch', name: 'TABtouch', color: '#5b2d8e', mark: 'TT', logoUrl: '/logos/brands/tabtouch.png' },
  { id: 'ladbrokes', name: 'Ladbrokes', color: '#dc2626', mark: 'LAD', logoUrl: '/logos/brands/ladbrokes.png' },
];

// The US books, defined once. They were listed inside GOLF_BOOKS only, which
// is how three of them came to have a brand, a colour and a logo but no column
// anywhere except golf.
const FANDUEL: Bookmaker = { id: 'fanduel', name: 'FanDuel', color: '#1493ff', mark: 'FD', logoUrl: '/logos/brands/fanduel.png' };
const DRAFTKINGS: Bookmaker = { id: 'draftkings', name: 'DraftKings', color: '#53d337', mark: 'DK', logoUrl: '/logos/brands/draftkings.png' };
const BETMGM: Bookmaker = { id: 'betmgm', name: 'BetMGM', color: '#c8a15a', mark: 'MGM', logoUrl: '/logos/brands/betmgm.png' };
const FANATICS: Bookmaker = { id: 'fanatics', name: 'Fanatics', color: '#1a1a2e', mark: 'FAN', logoUrl: '/logos/brands/fanatics.png' };
const TAB_BOOK: Bookmaker = { id: 'tab', name: 'TAB', color: '#009845', mark: 'TAB', logoUrl: '/logos/brands/tab.png' };

/*
 * Optional books that only some sports fetch — shown as a column only when the
 * event actually prices them, so a sport that never fetches one has no dead
 * column. Appended after the core books, in this order.
 *
 * FanDuel was the only one here, and the other three were invisible outside
 * golf as a result: measured over the whole odds collection, Fanatics prices
 * 363,209 outcomes across 1,885 fixtures and DraftKings 277,137 across 1,533,
 * and every one of them was dropped from the event grid because no column
 * existed to put it in. It showed up as a Double Chance market rendering 12 of
 * its 15 prices. The gating is what makes this safe: a book with nothing on
 * the fixture still gets no column.
 */
const OPTIONAL_BOOKS: Bookmaker[] = [FANDUEL, DRAFTKINGS, FANATICS, BETMGM];

/**
 * Our own two brands, which are not on the odds surface — they come from their
 * own stores through `event_mapping` (see brandOdds.mjs server-side).
 *
 * Optional in the same sense the US books are: a column appears only where a
 * row carries a price for it, so a fixture neither brand is mapped to looks
 * exactly as it did before. Leftmost, because the whole point of the page is
 * our price against the field, and a comparison reads better from its subject.
 *
 * The marks are the brands' own, lifted from margin-dashboard's BookLogo so the
 * same logo appears on both desks. The colours are kept as well, because
 * BookmakerLogo falls back to a coloured chip if an image ever fails to load,
 * and they match BRAND_TONE on the bet pages — blue Swiftbet, green Mybet,
 * whichever of the two renders.
 */
const SWIFTBET: Bookmaker = {
  id: 'swiftbet', name: 'Swiftbet', color: '#0ea5e9', mark: 'SB',
  logoUrl: '/logos/brands/swiftbet.png',
};
const MYBET: Bookmaker = {
  id: 'mybet', name: 'Mybet', color: '#10b981', mark: 'MB',
  logoUrl: '/logos/brands/mybet.png',
};
const OUR_BOOKS: Bookmaker[] = [SWIFTBET, MYBET];
const OUR_BOOK_IDS = new Set(OUR_BOOKS.map((b) => b.id));

// Golf outrights are priced by mostly-US books plus TAB — a different set from
// the core AU columns, so golf uses its own list.
const GOLF_BOOKS: Bookmaker[] = [TAB_BOOK, DRAFTKINGS, FANDUEL, BETMGM, FANATICS];

// The books that price futures on the surface: the Australian ones first,
// then the US and UK ones. Every column is optional — a future shows the
// books that quote it and no others (Pinnacle never does; Sportsbet does not
// today). Marks and colours only for the ones without a logo on disk.
const POINTSBET: Bookmaker = { id: 'pointsbet', name: 'PointsBet', color: '#e11d48', mark: 'PB', logoUrl: '/logos/brands/pointsbet.jpg' };
const UNIBET: Bookmaker = { id: 'unibet', name: 'Unibet', color: '#147b45', mark: 'UNI', logoUrl: '/logos/brands/unibet.jpg' };
const WILLIAMHILL: Bookmaker = { id: 'williamhill', name: 'William Hill', color: '#1e3a8a', mark: 'WH', logoUrl: '/logos/brands/williamhill.jpg' };
const PADDYPOWER: Bookmaker = { id: 'paddypower', name: 'Paddy Power', color: '#15803d', mark: 'PP', logoUrl: '/logos/brands/paddypower.jpg' };
const coreBook = (id: string): Bookmaker => BOOKMAKERS.find((b) => b.id === id)!;
export const FUTURES_BOOKS: Bookmaker[] = [
  TAB_BOOK, coreBook('tabtouch'), POINTSBET, UNIBET, coreBook('ladbrokes'),
  coreBook('bet365'), WILLIAMHILL, PADDYPOWER,
  DRAFTKINGS, FANDUEL, FANATICS,
];
/** The league id the futures tab builds its grid under. */
export const FUTURES_LEAGUE = 'futures';

/**
 * Canonical key for a golf player across books that spell them differently —
 * US books write "Cameron Young", TAB writes "YOUNG Cameron". Used only as a
 * fallback now that odds carry `normalized_selection`. Lowercase, drop
 * punctuation, sort the name tokens so order and case don't matter.
 */
// Letters that don't decompose under NFD (so accent-stripping misses them).
const LETTER_FOLD: Record<string, string> = {
  ø: 'o', æ: 'ae', œ: 'oe', ð: 'd', þ: 'th', ß: 'ss', ł: 'l', đ: 'd', ı: 'i',
};

function playerKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // combining diacritics (é -> e)
    .toLowerCase()
    .replace(/[øæœðþßłđı]/g, (c) => LETTER_FOLD[c] ?? c) // ø -> o, etc.
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');
}

/**
 * A readable display name from a player's spellings across books. Prefer a
 * "First Last" variant (no all-caps token); fall back to reformatting TAB's
 * "SURNAME First" form.
 */
function playerDisplayName(variants: string[]): string {
  const isCaps = (w: string) => w.length > 1 && w === w.toUpperCase();
  const nice = variants.find((v) => !v.split(/\s+/).some(isCaps));
  if (nice) return nice;
  const toks = variants[0].split(/\s+/).filter(Boolean);
  const title = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  const capsIdx = toks.findIndex(isCaps);
  if (capsIdx >= 0) {
    // The caps token is the surname — move it to the end and title-case.
    const surname = toks[capsIdx];
    return [...toks.filter((_, i) => i !== capsIdx), surname].map(title).join(' ');
  }
  return toks.map(title).join(' ');
}

/** Book ids that have a takeable (non-lay) price somewhere in these rows. */
function booksWithOdds(rows: OddsRow[]): Set<string> {
  const present = new Set<string>();
  for (const r of rows) {
    if (!r.is_lay && (r.current_price ?? r.open_price) != null) present.add(r.sportsbook);
  }
  return present;
}

/**
 * The book columns for one event, in display order. Core books always appear;
 * optional books only when this event prices them. Then within that set, books
 * that have no odds for this event are pushed to the far right, so the columns
 * that actually priced the game group together on the left.
 */
export function eventBooks(rows: OddsRow[], leagueId?: string): Bookmaker[] {
  const present = booksWithOdds(rows);
  // Golf uses an entirely separate (US) book set; every column is optional and
  // shown only when priced.
  const ours = OUR_BOOKS.filter((b) => present.has(b.id));
  const base =
    leagueId === 'golf'
      ? [...ours, ...GOLF_BOOKS.filter((b) => present.has(b.id))]
      : leagueId === FUTURES_LEAGUE
        ? [...ours, ...FUTURES_BOOKS.filter((b) => present.has(b.id))]
        : [...ours, ...BOOKMAKERS, ...OPTIONAL_BOOKS.filter((b) => present.has(b.id))];
  const has = base.filter((b) => present.has(b.id));
  const missing = base.filter((b) => !present.has(b.id));
  return [...has, ...missing];
}

// Betfair is the exchange. Back = the `betfair` book (is_lay false), lay = the
// separate `betfair_lay` book.
export const BETFAIR: Bookmaker = {
  id: 'betfair',
  name: 'Betfair',
  color: '#f59e0b',
  mark: 'BF',
  logoUrl: '/logos/brands/betfair.png',
};
const BETFAIR_LAY_ID = 'betfair_lay';

const BY_ID: Record<string, Bookmaker> = Object.fromEntries(
  [...BOOKMAKERS, ...OPTIONAL_BOOKS, ...GOLF_BOOKS, ...FUTURES_BOOKS, ...OUR_BOOKS, BETFAIR].map((b) => [b.id, b]),
);

export function brandById(id: string): Bookmaker | undefined {
  return BY_ID[id];
}

/**
 * A suspended price is the last one seen before the book pulled the market —
 * still worth showing, but not takeable right now.
 */
/**
 * The over-round on a market, per column, as a percentage.
 *
 * The sum of the implied probabilities a book is offering across every outcome.
 * A fair two-way market totals 100; what a book actually quotes is its margin —
 * Pinnacle around 102, a recreational book 105-108 — so the row reads as "how
 * much is this book charging", and the lowest number is the sharpest price.
 *
 * Null unless the book prices EVERY outcome and none of them is suspended. A
 * partial market would otherwise total something like 60% and read as a wildly
 * generous book when it is really an incomplete one — which is the common case
 * late on, when books pull one side.
 *
 * The BEST column is the same sum over the best available price on each
 * outcome, so it is the lowest number on the row by construction. Below 100 it
 * stops being a margin and becomes an arb: the field is collectively pricing
 * the market at less than certainty, and every outcome can be backed at a
 * guaranteed profit.
 */
export interface MarketMargins {
  /** Keyed by book id, in the grid's column order. */
  books: Map<string, number | null>;
  /** Taking the best available price on every outcome. Under 100 is an arb. */
  best: number | null;
  /** The Betfair back column, on the same basis as a bookmaker. */
  betfairBack: number | null;
  /** How many of the outcomes each column's number was summed over (the field, on a complete column). */
  counts: Map<string, number>;
  /** The size of the field. */
  outcomes: number;
}

export function bookMargins(group: MarketGroup): MarketMargins {
  const rows = group.selections;
  const books = new Map<string, number | null>();
  const counts = new Map<string, number>();
  const empty = { books, best: null, betfairBack: null, counts, outcomes: rows.length };
  if (rows.length < 2) return empty;

  /*
   * An outright is never complete in the strict sense: the books list
   * different fields (TAB thirty teams, another twenty-eight, and a
   * long-shot or two listed by one book only), so requiring every row would
   * blank the lot. A book's percentage on a future is the sum over the field
   * IT offers, and it is shown as long as that field is most of the rows —
   * a book quoting six of thirty is not pricing the market.
   */
  // A margin ladder is cut differently by each book, so like an outright no
  // book prices every row and each is summed over the rows it does.
  const outright = group.kind === 'outright' || group.kind === 'margin';
  const needed = outright ? Math.max(2, Math.ceil(rows.length / 2)) : rows.length;

  /** Sum 1/price across every outcome, or null if the column is incomplete. */
  const total = (pick: (row: SelectionRow) => PriceCell | null, price?: (row: SelectionRow) => number | null) => {
    let sum = 0;
    let n = 0;
    for (const row of rows) {
      const p = price ? price(row) : pick(row)?.price ?? null;
      const cell = pick(row);
      if (p == null || p <= 0 || (cell && isSuspended(cell))) {
        if (!outright) return { v: null, n: 0 };
        continue;
      }
      sum += 1 / p;
      n++;
    }
    return n >= needed ? { v: sum * 100, n } : { v: null, n };
  };

  const bookIds = rows[0].prices.map((c) => c.bookId);
  bookIds.forEach((id, i) => {
    const t = total((row) => row.prices[i] ?? null);
    books.set(id, t.v);
    counts.set(id, t.n);
  });

  // `bestPrice` already skips suspended cells when it is chosen, so there is
  // no cell to re-test here — only whether every outcome HAS a best.
  const best = total(() => null, (row) => row.bestPrice);
  counts.set('best', best.n);
  return { books, best: best.v, betfairBack: total((row) => row.betfairBack).v, counts, outcomes: rows.length };
}

export function isSuspended(cell: PriceCell): boolean {
  // 'stale': a futures book whose feed for the market has stopped (see the
  // surface's /futures-odds). Not takeable, so treated as suspended.
  return cell.detail?.status === 'suspended' || cell.detail?.status === 'stale';
}

/** One observed price change, as stored in the `flucs` jsonb column. */
export interface Fluc {
  p: number;
  t: string;
}

/** A price snapshot taken at a fixed point before the jump. */
export interface Snapshot {
  label: string;
  price: number;
}

/** One entry from the scraper's `daily_prices` — the 9am (Melbourne) snapshot. */
export interface DailyPrice {
  /** "YYYY-MM-DD", a Melbourne-local calendar date (the scraper's key). */
  date: string;
  price: number;
}

/** Everything the hover card shows about one book's price for one selection. */
export interface PriceDetail {
  bookId: string;
  price: number;
  open: number | null;
  openAt: string | null;
  /** Full change history, oldest first. Length 1 means it never moved. */
  flucs: Fluc[];
  /** Pre-jump snapshots that exist for this row, in time order. */
  snapshots: Snapshot[];
  /** The 9am (Melbourne) price for each day the market's been open, oldest first. */
  daily: DailyPrice[];
  updatedAt: string | null;
  status: string | null;
}

export interface PriceCell {
  bookId: string;
  price: number | null;
  /** Null when this book doesn't price the selection. */
  detail: PriceDetail | null;
}

export interface SelectionRow {
  key: string;
  label: string;
  /** Team name when the selection is a team (H2H/Line), for its crest. */
  team?: string;
  prices: PriceCell[];
  /** Betfair exchange back/lay; `price` is null when it doesn't cover it. */
  betfairBack: PriceCell;
  betfairLay: PriceCell;
  /** Best takeable price across fixed-odds books + Betfair back. */
  bestBookId: string | null;
  bestPrice: number | null;
  bestDetail: PriceDetail | null;
  /** True when no other book comes near the best — see the note by its
   *  calculation. The price is still shown; it just isn't presented as the one
   *  to take. */
  bestUnconfirmed: boolean;
  /** True for both rows of the main line (spread/total ladders). */
  isMain?: boolean;
  /** True on the first row of each line pair, for a divider above it. */
  groupStart?: boolean;
  /** A ladder line outside the main line's window (LADDER_RADIUS either side):
   *  hidden until the market's "Show all" is pressed. */
  extra?: boolean;
  /** The row's own crest, where the rows carry one (futures). */
  logoUrl?: string | null;
  country?: string | null;
}

export interface MarketGroup {
  key: string;
  label: string;
  /** A quieter second part of the name: an alt margin's bracket. */
  sublabel?: string;
  /** Ladder shape — also what the Markets sub-tabs bucket on. */
  kind: MarketKind;
  selections: SelectionRow[];
  /**
   * What the rows behind this market looked like, for `?debug=markets`.
   *
   * Added because a market reported as showing one outcome could not be
   * reproduced from any source reachable off the tailnet, and three rounds of
   * inferring the feed's shape from a screenshot got nowhere. These are counts
   * of data the page already holds, so the answer is on the page rather than in
   * a JSON payload somebody has to go and read.
   */
  diag?: {
    rows: number;
    /** Distinct non-null values of each identity — see chooseFlatIdentity. */
    legs: number;
    ocs: number;
    names: number;
    books: number;
    keyedOn: string;
  };
}

/** One row from the unified `odds` table. */
export interface OddsRow {
  market_id: string;
  market_name: string | null;
  selection: string;
  /** home / away / draw / over / under / yes / no, or an outright slug. */
  normalized_selection: string | null;
  line: number | null;
  /** abs(line) — pairs totals (shared line) and handicaps (opposite signs). */
  line_group: number | null;
  /**
   * The handicap line signed from the home side; both rows of a two-sided
   * ladder (home -1.5 / away +1.5) share it. Groups spreads correctly, since
   * home -1.5/away +1.5 and home +1.5/away -1.5 are DIFFERENT markets that
   * abs(line) would wrongly merge.
   */
  pair_key: number | null;
  /** 1 = home / Over / Yes, 2 = away / Under / No, 3 = Draw. */
  outcome_no: number | null;
  /** Exactly one line per book per market — the main line. */
  is_main: boolean | null;
  sportsbook: string;
  is_lay: boolean;
  current_price: number | null;
  open_price: number | null;
  status: string | null;
  flucs: Fluc[] | null;
  open_at: string | null;
  price_6h: number | null;
  price_3h: number | null;
  price_1h: number | null;
  price_30m: number | null;
  price_10m: number | null;
  close_price: number | null;
  /**
   * When the settler stamped the close. Its presence is what makes
   * `close_price` trustworthy — see `priceOfRow`.
   */
  closed_at: string | null;
  current_at: string | null;
  /** Melbourne-date -> 9am snapshot price. */
  daily_prices: Record<string, number> | null;
  /** A crest for the selection itself, on a futures row (the board's crests come off the fixture). */
  selection_logo?: string | null;
  selection_country?: string | null;
  /** One key per team across the books' spellings, on a futures row. */
  selection_key?: string | null;
}

// Canonical market ids are shared across sports (spread, total, moneyline, …);
// only the labels and which markets exist differ per sport. `kind` drives the
// ladder shape. Markets with no rows are dropped, so a list can be a superset.
export type MarketKind = 'h2h' | 'spread' | 'total' | 'outright' | 'flat' | 'margin' | 'player';
interface MarketDef {
  id: string;
  label: string;
  kind: MarketKind;
}

const D = (id: string, label: string, kind: MarketKind): MarketDef => ({ id, label, kind });

// Generic team sports: H2H / Line / Total, plus halves.
const TEAM_DEFAULT: MarketDef[] = [
  D('moneyline', 'Head to Head', 'h2h'),
  D('moneyline_3way', 'Head to Head — 3-Way', 'h2h'),
  D('spread', 'Line', 'spread'),
  D('total', 'Total', 'total'),
  D('winning_margin', 'Winning Margin', 'margin'),
  D('winning_margin_5way', 'Winning Margin — 5-Way', 'margin'),
  D('1h_moneyline', '1st Half — Head to Head', 'h2h'),
  D('1h_moneyline_3way', '1st Half — Head to Head — 3-Way', 'h2h'),
  D('1h_spread', '1st Half — Line', 'spread'),
  D('1h_total', '1st Half — Total', 'total'),
];

const SOCCER_MARKETS: MarketDef[] = [
  D('moneyline', 'Result', 'h2h'),
  D('spread', 'Handicap', 'spread'),
  /*
   * The European handicap, which is a different market from the Asian one
   * above rather than a variant of it: the draw is a third outcome, so a
   * 1-0 win against a -1 line settles as the draw leg instead of pushing.
   *
   * 95 fixtures carry it and none of them could show it, because it was in the
   * data and in no market list — `handicap_3way` appeared nowhere in this file.
   * Soccer only; it is the only sport that has it.
   */
  D('handicap_3way', 'Handicap — 3-Way', 'spread'),
  D('total', 'Total Goals', 'total'),
  D('winning_margin', 'Winning Margin', 'margin'),
  D('winning_margin_5way', 'Winning Margin — 5-Way', 'margin'),
  D('dnb', 'Draw No Bet', 'h2h'),
  D('double_chance', 'Double Chance', 'flat'),
  D('btts', 'Both Teams to Score', 'flat'),
  D('asian_total', 'Asian Total', 'total'),
  D('1h_moneyline', '1st Half — Result', 'h2h'),
  D('1h_spread', '1st Half — Handicap', 'spread'),
  D('1h_total', '1st Half — Total Goals', 'total'),
  D('1h_asian_total', '1st Half — Asian Total', 'total'),
  D('1h_dnb', '1st Half — Draw No Bet', 'h2h'),
  // Published by the surface as `1h_spread_3way`; see GET /limits. It was the
  // one market id in that table with no definition here, which is the same
  // silent-absence the full-match version had.
  D('1h_handicap_3way', '1st Half — Handicap — 3-Way', 'spread'),
  D('1h_double_chance', '1st Half — Double Chance', 'flat'),
  D('1h_btts', '1st Half — Both Teams to Score', 'flat'),
  D('2h_moneyline', '2nd Half — Result', 'h2h'),
  D('2h_total', '2nd Half — Total Goals', 'total'),
  D('2h_double_chance', '2nd Half — Double Chance', 'flat'),
  D('2h_btts', '2nd Half — Both Teams to Score', 'flat'),
];

const GRIDIRON_MARKETS: MarketDef[] = [
  D('moneyline', 'Head to Head', 'h2h'),
  D('moneyline_3way', 'Head to Head — 3-Way', 'h2h'),
  D('spread', 'Line', 'spread'),
  D('total', 'Total Points', 'total'),
  D('winning_margin', 'Winning Margin', 'margin'),
  D('winning_margin_5way', 'Winning Margin — 5-Way', 'margin'),
  D('1h_moneyline', '1st Half — Head to Head', 'h2h'),
  D('1h_moneyline_3way', '1st Half — Head to Head — 3-Way', 'h2h'),
  D('1h_spread', '1st Half — Line', 'spread'),
  D('1h_total', '1st Half — Total Points', 'total'),
  D('1q_moneyline', '1st Quarter — Head to Head', 'h2h'),
  D('1q_moneyline_3way', '1st Quarter — Head to Head — 3-Way', 'h2h'),
  D('1q_spread', '1st Quarter — Line', 'spread'),
  D('1q_total', '1st Quarter — Total Points', 'total'),
  D('1q_btts', '1st Quarter — Both Teams to Score', 'flat'),
  D('2q_moneyline', '2nd Quarter — Head to Head', 'h2h'),
  D('2q_moneyline_3way', '2nd Quarter — Head to Head — 3-Way', 'h2h'),
  D('2q_spread', '2nd Quarter — Line', 'spread'),
  D('2q_total', '2nd Quarter — Total Points', 'total'),
  D('3q_moneyline', '3rd Quarter — Head to Head', 'h2h'),
  D('3q_moneyline_3way', '3rd Quarter — Head to Head — 3-Way', 'h2h'),
  D('3q_spread', '3rd Quarter — Line', 'spread'),
  D('3q_total', '3rd Quarter — Total Points', 'total'),
  D('4q_moneyline', '4th Quarter — Head to Head', 'h2h'),
  D('4q_moneyline_3way', '4th Quarter — Head to Head — 3-Way', 'h2h'),
  D('4q_spread', '4th Quarter — Line', 'spread'),
  D('4q_total', '4th Quarter — Total Points', 'total'),
];

const BASKETBALL_MARKETS: MarketDef[] = GRIDIRON_MARKETS;
const AUSSIE_MARKETS: MarketDef[] = GRIDIRON_MARKETS;

const RUGBY_MARKETS: MarketDef[] = [
  D('moneyline', 'Head to Head', 'h2h'),
  D('moneyline_3way', 'Head to Head — 3-Way', 'h2h'),
  D('spread', 'Line', 'spread'),
  D('total', 'Total Points', 'total'),
  D('winning_margin', 'Winning Margin', 'margin'),
  D('winning_margin_5way', 'Winning Margin — 5-Way', 'margin'),
  D('1h_moneyline', '1st Half — Head to Head', 'h2h'),
  D('1h_moneyline_3way', '1st Half — Head to Head — 3-Way', 'h2h'),
  D('1h_spread', '1st Half — Line', 'spread'),
  D('1h_total', '1st Half — Total Points', 'total'),
];

const HOCKEY_MARKETS: MarketDef[] = [
  D('moneyline', 'Head to Head', 'h2h'),
  D('moneyline_3way', 'Head to Head — 3-Way', 'h2h'),
  D('spread', 'Puck Line', 'spread'),
  D('total', 'Total', 'total'),
  D('winning_margin', 'Winning Margin', 'margin'),
  D('winning_margin_5way', 'Winning Margin — 5-Way', 'margin'),
  D('1p_moneyline', '1st Period — Head to Head', 'h2h'),
  D('1p_moneyline_3way', '1st Period — Head to Head — 3-Way', 'h2h'),
  D('1p_spread', '1st Period — Puck Line', 'spread'),
  D('1p_total', '1st Period — Total', 'total'),
  D('btts', 'Both Teams to Score', 'flat'),
  D('double_chance', 'Double Chance', 'flat'),
  D('1p_btts', '1st Period — Both Teams to Score', 'flat'),
  D('1p_double_chance', '1st Period — Double Chance', 'flat'),
];

// Baseball prices a run line; its half markets are the first five innings and
// there are dedicated first-inning markets.
const MLB_MARKETS: MarketDef[] = [
  D('moneyline', 'Head to Head', 'h2h'),
  D('moneyline_3way', 'Head to Head — 3-Way', 'h2h'),
  D('spread', 'Run Line', 'spread'),
  D('total', 'Total Runs', 'total'),
  D('winning_margin', 'Winning Margin', 'margin'),
  D('winning_margin_5way', 'Winning Margin — 5-Way', 'margin'),
  D('1h_moneyline', 'First 5 Innings — Head to Head', 'h2h'),
  D('1h_spread', 'First 5 Innings — Run Line', 'spread'),
  D('1h_total', 'First 5 Innings — Total Runs', 'total'),
  D('1inn_moneyline', '1st Inning — Head to Head', 'h2h'),
  D('1inn_spread', '1st Inning — Run Line', 'spread'),
  D('1inn_total', '1st Inning — Total Runs', 'total'),
  D('btts', 'Both Teams to Score', 'flat'),
  D('double_chance', 'Double Chance', 'flat'),
];

// Tennis handicaps come in two flavours (games and sets); the short-form market
// is the opening set rather than a half.
const TENNIS_MARKETS: MarketDef[] = [
  D('moneyline', 'Head to Head', 'h2h'),
  D('moneyline_3way', 'Head to Head — 3-Way', 'h2h'),
  D('spread', 'Game Handicap', 'spread'),
  D('set_spread', 'Set Handicap', 'spread'),
  D('total', 'Total Games', 'total'),
  D('total_sets', 'Total Sets', 'total'),
  D('1s_moneyline', '1st Set — Head to Head', 'h2h'),
  D('1s_spread', '1st Set — Game Handicap', 'spread'),
  D('1s_total', '1st Set — Total Games', 'total'),
];

// A combat sport: who wins, and the rounds line.
const COMBAT_MARKETS: MarketDef[] = [
  D('moneyline', 'Winner', 'h2h'),
  D('total', 'Total Rounds', 'total'),
  // A draw is rare but possible in both, and the feed prices it.
  D('moneyline_3way', 'Winner — 3-Way', 'h2h'),
  D('go_distance', 'Go the Distance', 'flat'),
];

const DARTS_MARKETS: MarketDef[] = [
  D('moneyline', 'Head to Head', 'h2h'),
  D('moneyline_3way', 'Head to Head — 3-Way', 'h2h'),
  D('spread', 'Handicap', 'spread'),
  D('total', 'Total Legs', 'total'),
];

const CRICKET_MARKETS: MarketDef[] = [
  D('moneyline', 'Head to Head', 'h2h'),
  D('moneyline_3way', 'Head to Head — 3-Way', 'h2h'),
  D('spread', 'Handicap', 'spread'),
  D('total', 'Total Runs', 'total'),
  // A first-class match can be drawn, so this is an ordinary cricket market —
  // and on a Sheffield Shield fixture it is sometimes the only one priced, in
  // which case leaving it out empties the page entirely.
  D('dnb', 'Draw No Bet', 'h2h'),
];

// Golf comes in two fixture shapes: a tournament (the `outright` field of
// players) and 2-player matchups (a `moneyline` H2H). Empty markets drop out,
// so each fixture shows only the one it has.
const GOLF_MARKETS: MarketDef[] = [
  D('moneyline', 'Head to Head', 'h2h'),
  D('moneyline_3way', 'Head to Head — 3-Way', 'h2h'),
  D('outright', 'Outright', 'outright'),
];

// A future is one outright market, whatever the sport.
const FUTURES_MARKETS: MarketDef[] = [D('outright', 'Outright', 'outright')];

// Keyed by the sport slug (which is `league.id`).
const LEAGUE_MARKETS: Record<string, MarketDef[]> = {
  [FUTURES_LEAGUE]: FUTURES_MARKETS,
  soccer: SOCCER_MARKETS,
  amfootball: GRIDIRON_MARKETS,
  basketball: BASKETBALL_MARKETS,
  aussierules: AUSSIE_MARKETS,
  rugbyleague: RUGBY_MARKETS,
  icehockey: HOCKEY_MARKETS,
  baseball: MLB_MARKETS,
  tennis: TENNIS_MARKETS,
  mma: COMBAT_MARKETS,
  boxing: COMBAT_MARKETS,
  darts: DARTS_MARKETS,
  cricket: CRICKET_MARKETS,
  golf: GOLF_MARKETS,
};

/**
 * The side markets every team sport shares: period margins, each side's total
 * and odd/even, the game's odd/even, half-time/full-time, overtime and the tri
 * bet. Built once rather than repeated in every list above. `{home}` and
 * `{away}` in a label are replaced with the fixture's teams when the grid is
 * built. A market with no rows is dropped, so a sport that has no quarters
 * simply never shows the quarter ones.
 */
const PERIOD_LABELS: [string, string][] = [
  ['', ''],
  ['1h_', '1st Half — '],
  ['1q_', '1st Quarter — '],
  ['2q_', '2nd Quarter — '],
  ['3q_', '3rd Quarter — '],
  ['4q_', '4th Quarter — '],
  ['1p_', '1st Period — '],
];
const SIDE_MARKETS: MarketDef[] = [
  D('1h_winning_margin', '1st Half — Winning Margin', 'margin'),
  D('1q_winning_margin', '1st Quarter — Winning Margin', 'margin'),
  D('tri_bet', 'Tri Bet', 'flat'),
  ...PERIOD_LABELS.flatMap(([pre, lab]) => [
    D(`${pre}team_total_home`, `${lab}{home} Total`, 'total'),
    D(`${pre}team_total_away`, `${lab}{away} Total`, 'total'),
  ]),
  ...PERIOD_LABELS.map(([pre, lab]) => D(`${pre}odd_even`, `${lab}Total Odd/Even`, 'flat')),
  ...PERIOD_LABELS.flatMap(([pre, lab]) => [
    D(`${pre}team_odd_even_home`, `${lab}{home} Odd/Even`, 'flat'),
    D(`${pre}team_odd_even_away`, `${lab}{away} Odd/Even`, 'flat'),
  ]),
  D('htft', 'Half Time / Full Time', 'flat'),
  D('overtime', 'Overtime', 'flat'),
  D('correct_score', 'Correct Score', 'flat'),
  D('first_goal_scorer', 'First Goal Scorer', 'player'),
  D('anytime_goal_scorer', 'Anytime Goal Scorer', 'player'),
  D('1h_first_goal_scorer', '1st Half — First Goal Scorer', 'player'),
  D('2h_first_goal_scorer', '2nd Half — First Goal Scorer', 'player'),
  D('last_goal_scorer', 'Last Goal Scorer', 'player'),
  D('to_score_2_goals', 'To Score 2+ Goals', 'player'),
  D('to_score_3_goals', 'To Score 3+ Goals', 'player'),
  D('total_corners', 'Total Corners', 'total'),
];
/** Leagues whose fixture is not two teams playing a game with a score. */
const NO_SIDE_MARKETS = new Set([FUTURES_LEAGUE, 'golf', 'tennis', 'mma', 'boxing', 'darts']);

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/**
 * The price to show for a row.
 *
 * Once a market has closed, the closing price is the number that matters — a
 * started game should read as it finished, not as whatever was last polled.
 *
 * The gate is `closed_at`, not `close_price`, and that distinction is load
 * bearing. Where the settler has stamped a close, `close_price` and
 * `current_price` agree (69,905 of 69,925 sampled rows), so preferring the
 * close is exact. Where it has NOT — about 10k rows in a 48h window, mostly the
 * exchange feeds — `close_price` is left as a copy of `open_price` in 70% of
 * cases, while `current_price` still holds the genuine last price seen. Reading
 * `close_price` unconditionally would quietly rewind those rows to their
 * opening price.
 */
function priceOfRow(r: OddsRow): number | null {
  if (r.closed_at && r.close_price != null) return r.close_price;
  return r.current_price ?? r.close_price ?? r.open_price;
}

/** Which side a row is on: 1 home/over, 2 away/under, 3 draw. */
function sideOf(r: OddsRow): number | null {
  if (r.outcome_no === 1 || r.outcome_no === 2 || r.outcome_no === 3) return r.outcome_no;
  const n = r.normalized_selection;
  if (n === 'home' || n === 'over' || n === 'yes') return 1;
  if (n === 'away' || n === 'under' || n === 'no') return 2;
  if (n === 'draw') return 3;
  return null;
}
const isOverRow = (r: OddsRow) => sideOf(r) === 1;

/** Lift a row into the hover card's view of it. */
function detailFrom(r: OddsRow, price: number): PriceDetail {
  const snapshots: Snapshot[] = [];
  const add = (label: string, p: number | null) => {
    if (p != null) snapshots.push({ label, price: p });
  };
  add('6h', r.price_6h);
  add('3h', r.price_3h);
  add('1h', r.price_1h);
  add('30m', r.price_30m);
  add('10m', r.price_10m);
  add('Close', r.close_price);

  const daily: DailyPrice[] = Object.entries(r.daily_prices ?? {})
    .map(([date, p]) => ({ date, price: Number(p) }))
    .filter((d) => Number.isFinite(d.price))
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    bookId: r.sportsbook,
    price,
    open: r.open_price,
    openAt: r.open_at,
    flucs: (r.flucs ?? []).filter((f) => f && typeof f.p === 'number' && f.t),
    snapshots,
    daily,
    updatedAt: r.current_at,
    status: r.status,
  };
}

function emptyCell(bookId: string): PriceCell {
  return { bookId, price: null, detail: null };
}

/** The cell for one book on a set of rows (pregame only — see fetchOdds). */
function cellOf(rows: OddsRow[], bookId: string, isLay: boolean): PriceCell {
  for (const r of rows) {
    if (r.sportsbook !== bookId || r.is_lay !== isLay) continue;
    const p = priceOfRow(r);
    if (p != null) return { bookId, price: p, detail: detailFrom(r, p) };
  }
  return emptyCell(bookId);
}

/** Betfair lay: the dedicated `betfair_lay` book, or legacy is_lay rows. */
function betfairLayCell(rows: OddsRow[]): PriceCell {
  for (const r of rows) {
    if (r.sportsbook === BETFAIR_LAY_ID || (r.sportsbook === BETFAIR.id && r.is_lay)) {
      const p = priceOfRow(r);
      if (p != null) return { bookId: BETFAIR.id, price: p, detail: detailFrom(r, p) };
    }
  }
  return emptyCell(BETFAIR.id);
}

/** Distinct books (fixed + Betfair back) that actually price a set of rows. */
function coverage(rows: OddsRow[]): number {
  const books = new Set<string>();
  for (const r of rows) {
    if (!r.is_lay && (r.current_price ?? r.open_price) != null) books.add(r.sportsbook);
  }
  return books.size;
}

function makeSelectionRow(
  books: Bookmaker[],
  key: string,
  label: string,
  groupRows: OddsRow[],
  team?: string,
): SelectionRow {
  const prices = books.map<PriceCell>((b) => cellOf(groupRows, b.id, false));
  const betfairBack = cellOf(groupRows, BETFAIR.id, false);
  const betfairLay = betfairLayCell(groupRows);

  let bestBookId: string | null = null;
  let bestPrice: number | null = null;
  let bestDetail: PriceDetail | null = null;
  // Best means takeable, so a suspended price can't win it — even when it is
  // the top number on the row. Every price suspended => no best at all.
  const consider = (cell: PriceCell) => {
    if (isSuspended(cell)) return;
    if (cell.price != null && (bestPrice == null || cell.price > bestPrice)) {
      bestPrice = cell.price;
      bestBookId = cell.bookId;
      bestDetail = cell.detail;
    }
  };
  for (const cell of prices) consider(cell);
  consider(betfairBack);

  /*
   * A best price nothing corroborates.
   *
   * On a tennis games handicap, tabtouch showed Aguilar Cardozo -6.5 at 2.08
   * where Pinnacle had 1.694 and Sportsbet 1.671 — 23% clear of the field, and
   * crowned BEST in green as the price to take. Whether that was a genuine
   * off-market quote or a bad scrape is not something this side can tell, but
   * either way one book alone, far above every other, is not a price to put a
   * tick next to.
   *
   * Measured against the FIXED-ODDS field only, and never raised when the
   * exchange is the best: Betfair standing clear of the books is ordinary on an
   * outsider, not a reason to doubt it.
   */
  const CLEAR_OF_FIELD = 1.15;
  const rivals = prices
    .filter((c) => c.bookId !== bestBookId && !isSuspended(c) && c.price != null)
    .map((c) => c.price as number);
  const bestUnconfirmed =
    bestPrice != null &&
    bestBookId !== BETFAIR.id &&
    rivals.length >= 2 &&
    (bestPrice as number) > Math.max(...rivals) * CLEAR_OF_FIELD;

  return { key, label, team, prices, betfairBack, betfairLay, bestBookId, bestPrice, bestDetail, bestUnconfirmed };
}

// How many lines to show either side of the main line.
const LADDER_RADIUS = 5;

/** Mean of the takeable (non-lay) prices in a set of rows, or null. */
function meanPrice(rows: OddsRow[]): number | null {
  const ps: number[] = [];
  for (const r of rows) {
    if (r.is_lay) continue;
    const p = r.current_price ?? r.open_price;
    if (p != null) ps.push(p);
  }
  return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null;
}

// Pick 'em is the line where each outcome pays ~evens.
const PICKEM_TARGET = 1.9;

/**
 * The main line for a ladder. The scraper marks it per book (`is_main`), so the
 * consensus is the modal `is_main` key. Falls back to the pick-'em line (both
 * sides closest to ~1.90), then the best-covered line.
 */
function mainLine(
  marketRows: OddsRow[],
  keyNum: (r: OddsRow) => number,
  isSideA: (r: OddsRow) => boolean,
): number | null {
  // Consensus of the scraper's own main-line flag: the modal is_main key.
  const mainCounts = new Map<number, number>();
  for (const r of marketRows) {
    if (!r.is_main) continue;
    const k = keyNum(r);
    if (Number.isFinite(k)) mainCounts.set(k, (mainCounts.get(k) ?? 0) + 1);
  }
  let flagged: number | null = null;
  let flaggedN = -1;
  for (const [k, n] of mainCounts) {
    if (n > flaggedN) {
      flaggedN = n;
      flagged = k;
    }
  }
  if (flagged != null) return flagged;

  // Fallback: the line where both outcomes price closest to evens.
  const groups = new Map<number, OddsRow[]>();
  for (const r of marketRows) {
    const k = keyNum(r);
    if (!Number.isFinite(k)) continue;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(r);
  }
  let best: number | null = null;
  let bestScore = Infinity;
  let fallback: number | null = null;
  let fbCov = -1;
  for (const [k, rs] of groups) {
    const cov = coverage(rs);
    if (cov > fbCov) {
      fbCov = cov;
      fallback = k;
    }
    const a = meanPrice(rs.filter(isSideA));
    const b = meanPrice(rs.filter((r) => !isSideA(r)));
    if (a != null && b != null) {
      const score = Math.abs(a - PICKEM_TARGET) + Math.abs(b - PICKEM_TARGET);
      if (score < bestScore) {
        bestScore = score;
        best = k;
      }
    }
  }
  return best ?? fallback;
}

/** The main line plus up to `radius` lines either side, in value order. */
function ladderWindow(values: number[], main: number | null, radius: number): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  if (main == null) return sorted.slice(0, radius * 2 + 1);
  const i = sorted.indexOf(main);
  if (i < 0) return sorted.slice(0, radius * 2 + 1);
  return sorted.slice(Math.max(0, i - radius), i + radius + 1);
}

/** Title-case a flat outcome label ("yes" -> "Yes", "1X" stays "1X"). */
function prettyOutcome(sel: string): string {
  if (/^[0-9A-Z]+$/.test(sel)) return sel; // 1X / 12 / X2
  return sel.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Canonical key and display order for a `flat` market's outcomes.
 *
 * The grid keyed these on `normalized_selection || selection`, which has two
 * faults. The order was whatever order the rows arrived in, because the rank
 * came from `outcome_no` and that is null on most of the collection — 17,622
 * `double_chance` rows carry a canonical `draw_away` with no outcome number
 * against 7,383 that have both. So Double Chance listed 12, X2, 1X. And the
 * key is not stable where the surface writes the outcome as team names rather
 * than canonically: the same fixture's full-match market comes through as
 * `home_draw` while its first-half twin is `sydney_fc_or_draw`, so the two
 * markets grouped on different things and only one of them could be ordered.
 *
 * The mapping below is the surface's OWN, read off the 21 groups that carry
 * both a normalized name and an outcome number: home_draw is 1, draw_away is
 * 2, home_away is 3, yes is 1 and no is 2. It is not a convention invented
 * here.
 */
const FLAT_RANK: Record<string, number> = {
  home_draw: 1,
  draw_away: 2,
  home_away: 3,
  yes: 1,
  no: 2,
  home: 1,
  away: 2,
  draw: 3,
};

/** The slug shape `normalized_selection` uses: lowercase, non-alphanumerics to _. */
const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

/**
 * Fold a double chance outcome written as team names into the canonical key.
 *
 * "Sydney FC Or Draw" normalizes to `sydney_fc_or_draw` on one market and
 * `home_draw` on another, for the same two teams in the same fixture. Reading
 * the home and away names — which the grid is already given — turns the first
 * into the second, so both markets group and sort the same way, and so a book
 * that spells a team differently from its neighbour cannot split one outcome
 * into two rows.
 *
 * Returns null when it is not recognisably one of the three, which leaves the
 * original key alone rather than guessing.
 */
function canonicalFlatKey(normalized: string, home: string, away: string): string | null {
  const h = slug(home);
  const a = slug(away);
  if (!h || !a) return null;
  const parts = normalized.split('_or_');
  if (parts.length !== 2) return null;
  const has = (want: string) => parts.some((x) => x === want);
  if (has(h) && has('draw')) return 'home_draw';
  if (has(a) && has('draw')) return 'draw_away';
  if (has(h) && has(a)) return 'home_away';
  return null;
}

/** Outcome number -> canonical double chance key, the inverse of FLAT_RANK. */
const DC_BY_OUTCOME: Record<number, string> = { 1: 'home_draw', 2: 'draw_away', 3: 'home_away' };

const isDoubleChance = (marketId: string) => /double_chance/.test(marketId);

type FlatIdentity = (r: OddsRow, home: string, away: string, marketId: string) => string | null;

/**
 * The three things that can tell one outcome of a flat market from another,
 * most trustworthy first.
 *
 * The normalized leg is stable across books and is what the Mongo source
 * carries. The outcome NUMBER is the other canonical identity, and is what the
 * odds surface carries instead — it nulls `normalized_selection` on every row
 * it builds. Raw selection text is last: it is the market written out by each
 * book in its own words, so two books spelling a team differently split one
 * outcome into two rows.
 */
const FLAT_IDENTITIES: FlatIdentity[] = [
  (r, home, away) =>
    r.normalized_selection ? canonicalFlatKey(r.normalized_selection, home, away) ?? r.normalized_selection : null,
  (r, _home, _away, marketId) =>
    r.outcome_no == null
      ? null
      : // Double chance has a known outcome order — FLAT_RANK, measured from the
        // rows carrying both identities — so the number resolves to the key the
        // normalized name would have given and the two sources agree.
        (isDoubleChance(marketId) ? DC_BY_OUTCOME[r.outcome_no] : null) ?? `oc${r.outcome_no}`,
  (r) => r.selection || null,
];

/**
 * Pick the identity that actually distinguishes this market's outcomes.
 *
 * Trust order alone is not enough, because the canonical identities can arrive
 * COLLAPSED: one Argentine fixture has all three of Betfair's double chance
 * outcomes stored as `home_away` AND all three as outcome 3, with only the
 * three names telling them apart — 141 fixture-markets in the collection have
 * a leg with fewer distinct values than it has names. Keyed on the leg, those
 * three became one row and two thirds of the prices vanished. That is what was
 * reported, and preferring the leg because it is normally the best key is
 * exactly what made it happen.
 *
 * The test is an invariant rather than a guess: in a market with no lines, a
 * book quotes each outcome at most once, so if any (key, book) pair holds more
 * than one row the key is merging outcomes and is unusable. The first identity
 * that survives it wins, which keeps the normalized leg in charge whenever it
 * is sound — including when a book's own spelling would have over-split.
 */
function chooseFlatIdentity(
  rows: OddsRow[],
  home: string,
  away: string,
  marketId: string,
): FlatIdentity {
  for (const identity of FLAT_IDENTITIES) {
    const keys = rows.map((r) => identity(r, home, away, marketId));
    // Unusable if any row lacks it — a half-populated identity would group the
    // rows that have it and pile the rest into one bucket.
    if (keys.some((k) => k == null)) continue;
    const seen = new Set<string>();
    const collapses = rows.some((r, i) => {
      const k = `${keys[i]}\u0000${r.sportsbook}`;
      if (seen.has(k)) return true;
      seen.add(k);
      return false;
    });
    if (!collapses) return identity;
  }
  // Nothing distinguishes them cleanly; the most trustworthy is still the least
  // wrong, and the market renders as it did before.
  return FLAT_IDENTITIES[0];
}

/**
 * What to call a canonical outcome when its own text cannot be trusted.
 *
 * Only used when the rows' selection strings do not distinguish the outcomes —
 * see the uniqueness check at the call site. The grouping is fixed by the key
 * alone; this is so the three rows are not all labelled with the one name the
 * surface repeated.
 */
function canonicalFlatLabel(key: string, home: string, away: string): string | null {
  if (key === 'home_draw') return `${home} Or Draw`;
  if (key === 'draw_away') return `${away} Or Draw`;
  if (key === 'home_away') return `${home} Or ${away}`;
  return null;
}

export interface BuiltMarkets {
  groups: MarketGroup[];
  /** Book columns in display order (no-odds books pushed to the far right). */
  books: Bookmaker[];
}

/**
 * A winning-margin market: one outcome per team and band ("Brazil 14-16",
 * "USA 21+"), plus a draw where the sport has one.
 */
const isMarginMarket = (id: string) => /(^|_)winning_margin(_5way)?$/.test(id);

/** The scorer markets: one row a player, drawn the same way. */
const isScorerMarket = (id: string) => /^((first|anytime|last)_goal_scorer|[12]h_first_goal_scorer|to_score_[23]_goals)$/.test(id);

/** Edit distance, for names a book has spelt slightly differently. */
function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * One player under two spellings becomes one row.
 *
 * The stored slug already agrees across books on accents and punctuation. It
 * cannot agree on a different spelling: on 16 Dec 2026 DraftKings had
 * "Ousoumane Camara" where three books had "Ousmane Camara", and "Delaney
 * Matriano" where two had "Laney Matriano" — and the feed gives each spelling
 * its own player id, so nothing upstream joins them either.
 *
 * Two slugs are folded only when all of this holds: the same last name, the
 * whole names within two letters of each other, and NO book quoting both. The
 * last is what keeps two real players apart — a book that prices both men
 * knows they are two — and it is why "Abdul Rahman ... Al Khaibari" and
 * "Abdulelah Mohammed Al Khaibari" stay separate (nowhere near two letters).
 * The spelling more books use is the one kept.
 */
function foldNearNames(byBand: Map<string, OddsRow[]>): void {
  const keys = [...byBand.keys()].filter((k) => k !== 'no_goalscorer');
  const surname = (k: string) => k.slice(k.lastIndexOf('_') + 1);
  const booksOf = (k: string) => new Set((byBand.get(k) ?? []).map((r) => r.sportsbook));
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const a = keys[i];
      const b = keys[j];
      if (!byBand.has(a) || !byBand.has(b)) continue;
      if (surname(a) !== surname(b) || editDistance(a, b) > 2) continue;
      const ba = booksOf(a);
      const bb = booksOf(b);
      if ([...ba].some((x) => bb.has(x))) continue;
      const [keep, drop] = ba.size >= bb.size ? [a, b] : [b, a];
      byBand.get(keep)!.push(...byBand.get(drop)!);
      byBand.delete(drop);
    }
  }
}

/**
 * Markets drawn as a list of named outcomes in a fixed order: the margins, the
 * tri bet, half-time/full-time and the correct score. None can be keyed by
 * side or by playerKey, and each has an order a reader expects.
 */
const isLadderMarket = (id: string) =>
  isMarginMarket(id) || id === 'tri_bet' || id === 'htft' || id === 'correct_score' || isScorerMarket(id);

const HTFT_ORDER = ['home', 'draw', 'away'].flatMap((a) => ['home', 'draw', 'away'].map((b) => `${a}_${b}`));

/** Where one outcome of a ladder market sorts. */
function ladderRank(id: string, r: OddsRow, home: string, away: string): [number, number, number] {
  const sel = r.selection ?? '';
  if (id === 'htft') {
    const i = HTFT_ORDER.indexOf(r.normalized_selection ?? '');
    return [i < 0 ? 99 : i, 0, 0];
  }
  if (id === 'tri_bet') {
    // Each threshold is three outcomes: one side by more, either by less, the other side by more.
    const side = sel.startsWith('Either') ? 1 : sel.startsWith(home) ? 0 : 2;
    return [r.line ?? 0, side, 0];
  }
  if (id === 'correct_score') {
    const m = sel.match(/^(.*?)\s+(\d+)-(\d+)$/);
    if (!m) return [9, 0, 0];
    const team = m[1].trim();
    return [team === home ? 0 : team === 'Draw' ? 1 : team === away ? 2 : 3, Number(m[2]), Number(m[3])];
  }
  return marginRank(sel, home, away);
}

/** One band of a margin: the team, where it starts and ends, and its label without the team. */
function marginBand(selection: string): { team: string; lo: number; hi: number; label: string } | null {
  const m = selection.match(/^(.*?)\s+(\d+)(?:-(\d+)|(\+))?$/);
  if (!m) return null;
  const lo = Number(m[2]);
  const hi = m[4] ? Infinity : m[3] ? Number(m[3]) : lo;
  return { team: m[1].trim(), lo, hi, label: `${m[2]}${m[4] ? '+' : m[3] ? `-${m[3]}` : ''}` };
}

// The cut the books share, by sport: 1-10 / 11+ in basketball, 1-12 / 13+ in
// the football codes, single goals to 4+ in soccer. Named by a ladder's first
// two bands; where a game has none of them the main is the ladder most books
// are on.
const MAIN_MARGINS = ['1-10, 11+', '1-12, 13+', '1, 2'];

/**
 * What a ladder is called: the bracket it runs over, and how it is cut.
 *
 * "1-25 Bracket" is a ladder from 1 to its open band at 25+ (TAB's 1-4, 5-8 …
 * 21-24, 25+). Two ladders can run over the same bracket in different steps,
 * so an even cut is named too ("bands of 4") and an uneven one by its first
 * two bands. A ladder of single margins (soccer's 1, 2, 3, 4+) needs neither.
 * Null where the bands do not start at 1: there is no bracket to name.
 */
function bracketName(bands: { lo: number; hi: number; label: string }[]): string | null {
  if (!bands.length || bands[0].lo !== 1) return null;
  // Three bands or fewer say it all themselves: "1-10, 11+".
  if (bands.length <= 3) return bands.map((b) => b.label).join(', ');
  const last = bands[bands.length - 1];
  const end = last.hi === Infinity ? last.lo : last.hi;
  const closed = bands.filter((b) => b.hi !== Infinity);
  const widths = new Set(closed.map((b) => b.hi - b.lo + 1));
  const cut =
    widths.size === 1
      ? ([...widths][0] > 1 ? ` (bands of ${[...widths][0]})` : '')
      : ` (${bands.slice(0, 2).map((b) => b.label).join(', ')}, …)`;
  return `1-${end} Bracket${cut}`;
}

/**
 * The separate ladders inside one winning-margin market.
 *
 * Books cut the margin differently and each cut is its own market: on one NBA
 * game bet365 sells 1-2 / 3-6 / 7-9, TAB 1-4 / 5-8 / 9-12, Ladbrokes and
 * Sportsbet 1-5 / 6-10 / 11-15, and Fanatics three ladders at once under the
 * one name (fives, tens, and 1-10 / 11+). Drawn together that was forty-four
 * overlapping rows a side, and a price for "1-5" sitting between "1-4" and
 * "1-10" as though the three were one book of outcomes.
 *
 * A ladder is found per book, per side, as a run of bands that follow one
 * another from 1 upward — the next band starts where the last ended, and where
 * a book offers two that do (11-15 and 11-20) the one as wide as the ladder's
 * first band continues it. An open band nobody leads into ("11+" beside
 * "1-10") makes a two-band ladder with the band that ends before it.
 *
 * Ladders are the same across books when their first two bands agree, which
 * is also what names them ("1-5, 6-10"). A book's Draw goes with every ladder
 * it has. Rows that parse as no band stay with the first ladder rather than
 * vanish.
 */
function marginLadders(rows: OddsRow[]): { key: string; bands: string; rows: OddsRow[] }[] {
  type Band = NonNullable<ReturnType<typeof marginBand>>;
  const byBookSide = new Map<string, { row: OddsRow; band: Band }[]>();
  const loose: OddsRow[] = [];
  for (const r of rows) {
    const band = marginBand(r.selection ?? '');
    if (!band) { loose.push(r); continue; }
    const k = `${r.sportsbook}\u0000${band.team}`;
    (byBookSide.get(k) ?? byBookSide.set(k, []).get(k)!).push({ row: r, band });
  }
  const ladders = new Map<string, { first: number; len: number; bands: Band[]; rows: Set<OddsRow>; books: Set<string> }>();
  const put = (chain: { row: OddsRow; band: Band }[]) => {
    const key = chain.slice(0, 2).map((x) => x.band.label).join(', ');
    const l = ladders.get(key) ?? { first: chain[0].band.hi, len: 0, bands: [], rows: new Set<OddsRow>(), books: new Set<string>() };
    if (chain.length > l.len) l.bands = chain.map((x) => x.band);
    l.len = Math.max(l.len, chain.length);
    for (const x of chain) { l.rows.add(x.row); l.books.add(x.row.sportsbook); }
    ladders.set(key, l);
  };
  for (const items of byBookSide.values()) {
    const used = new Set<OddsRow>();
    const starts = items.filter((x) => x.band.lo === 1).sort((a, b) => a.band.hi - b.band.hi);
    const chains: { row: OddsRow; band: Band }[][] = [];
    for (const start of starts) {
      const chain = [start];
      const width = start.band.hi - start.band.lo;
      for (;;) {
        const last = chain[chain.length - 1].band;
        if (last.hi === Infinity) break;
        const next = items.filter((x) => x.band.lo === last.hi + 1);
        const closed = next.filter((x) => x.band.hi !== Infinity);
        // The band as wide as the ladder's first continues it; failing that
        // the open one ends it ("21+" after 11-20, not the fives' 21-25);
        // failing that a lone closed band is an uneven ladder's next step
        // (bet365's 1-2, 3-6, 7-9).
        const pick =
          closed.find((x) => x.band.hi - x.band.lo === width) ??
          next.find((x) => x.band.hi === Infinity) ??
          (closed.length === 1 ? closed[0] : undefined);
        if (!pick) break;
        chain.push(pick);
      }
      for (const x of chain) used.add(x.row);
      chains.push(chain);
    }
    for (const x of items) {
      if (used.has(x.row)) continue;
      // An open band with no ladder leading into it pairs with the band that
      // ends just before it; anything else joins the book's first ladder.
      const lead = x.band.hi === Infinity ? items.find((y) => y.band.lo === 1 && y.band.hi === x.band.lo - 1) : undefined;
      if (lead) chains.push([lead, x]);
      else if (chains.length) chains[0].push(x);
      else chains.push([x]);
    }
    for (const chain of chains) put(chain);
  }
  const out = [...ladders.entries()]
    .sort((a, b) => a[1].first - b[1].first || a[0].localeCompare(b[0], undefined, { numeric: true }))
    .map(([key, l]) => ({
      key,
      bands: bracketName(l.bands) ?? key,
      rows: [
        ...l.rows,
        // The draw, from each book that is on this ladder.
        ...loose.filter((r) => /^(draw|tie)$/i.test((r.selection ?? '').trim()) && [...l.rows].some((x) => x.sportsbook === r.sportsbook && x.market_id === r.market_id)),
      ],
    }));
  if (out.length) {
    const strays = loose.filter((r) => !/^(draw|tie)$/i.test((r.selection ?? '').trim()));
    out[0].rows.push(...strays);
  }
  return out;
}

/**
 * Where a margin outcome sits in its ladder: the home side's bands from the
 * narrowest up, then the away side's, then the draw. Books cut the bands
 * differently (bet365 1-2 / 3-6, Sportsbet 1-5 / 6-10), so two books' rows
 * interleave by where the band starts and only line up where they agree.
 */
function marginRank(selection: string, home: string, away: string): [number, number, number] {
  const m = selection.match(/^(.*?)\s+(\d+)(?:-(\d+)|(\+))?$/);
  if (!m) return [/^(draw|tie)$/i.test(selection.trim()) ? 2 : 3, 0, 0];
  const team = m[1].trim();
  const side = team === home ? 0 : team === away ? 1 : 3;
  const lo = Number(m[2]);
  const hi = m[4] ? Infinity : m[3] ? Number(m[3]) : lo;
  return [side, lo, hi];
}

/**
 * Pivot a fixture's odds rows into the per-market grid. Sides are keyed on the
 * canonical `outcome_no` / `normalized_selection` rather than by matching the
 * selection string to a team name.
 */
export function buildMarkets(
  rows: OddsRow[],
  home: string,
  away: string,
  leagueId: string,
): BuiltMarkets {
  const groups: MarketGroup[] = [];
  const books = eventBooks(rows, leagueId);

  const defs = [
    ...(LEAGUE_MARKETS[leagueId] ?? TEAM_DEFAULT),
    ...(NO_SIDE_MARKETS.has(leagueId) ? [] : SIDE_MARKETS),
  ];
  /*
   * A tri bet is one three-outcome market PER THRESHOLD, not one market.
   *
   * "Cavaliers 11+ / Either 1-10 / Spurs 11+" is a whole book on its own, and
   * so is the 1-5 and the 1-15: TAB lists seven of them on an NBA game. Drawn
   * as one market they were twenty-one rows under a single heading with
   * nothing to say where one bet ended and the next began. Each threshold is
   * its own group here, named for its band.
   *
   * Keyed on the whole number of the line, so a book that writes the same
   * threshold as 5.5 lands with one that writes 5.
   */
  const jobs = defs.flatMap((def) => {
    let all = rows.filter((r) => r.market_id === def.id);
    if (isMarginMarket(def.id)) {
      // Pinnacle writes the home side "Mumbai City FC By 1" where every other
      // book (and Pinnacle's own away side) writes "Mumbai City FC 1". The
      // same outcome, so it is read as the others write it; left alone it was
      // a second set of home rows under the first.
      all = all.map((r) =>
        / By \d+\+?$/i.test(r.selection ?? '')
          ? {
              ...r,
              selection: r.selection!.replace(/ By (\d+\+?)$/i, ' $1'),
              normalized_selection: r.normalized_selection?.replace(/_by_(\d+(?:_plus)?)$/, '_$1') ?? r.normalized_selection,
            }
          : r,
      );
      /*
       * One market per ladder (see marginLadders): the sport's main margin
       * first, as "Winning Margin", then every other cut a book sells as "Alt
       * Winning Margin", each with the bracket it runs over beside the name.
       *
       * The main one is the cut the books share. In basketball that is 1-10 /
       * 11+, which the feed serves as its own market ("Winning Margin 5-Way")
       * — so the full-game 5-Way's rows are read here with the rest, and
       * Fanatics' copy of it inside the fine market lands on the same rows.
       */
      if (def.id === 'winning_margin_5way' && defs.some((d) => d.id === 'winning_margin')) return [];
      if (def.id === 'winning_margin') all = [...all, ...rows.filter((r) => r.market_id === 'winning_margin_5way')];
      const ladders = marginLadders(all);
      if (ladders.length) {
        const books = (l: (typeof ladders)[number]) => new Set(l.rows.map((r) => r.sportsbook)).size;
        const main =
          MAIN_MARGINS.map((k) => ladders.find((l) => l.key === k)).find(Boolean) ??
          [...ladders].sort((a, b) => books(b) - books(a))[0];
        const base = def.label.replace(/ — 5-Way$/, '');
        return [main, ...ladders.filter((l) => l !== main)].map((l) => ({
          def,
          marketRows: l.rows,
          key: l === main ? def.id : `${def.id}:${l.key}`,
          label: l === main ? base : base.replace(/Winning Margin$/, 'Alt Winning Margin'),
          sublabel: l.bands as string | undefined,
        }));
      }
    }
    if (def.id !== 'tri_bet') return [{ def, marketRows: all, key: def.id, label: def.label, sublabel: undefined as string | undefined }];
    const band = (r: OddsRow) => Math.floor(r.line ?? 0);
    return [...new Set(all.map(band))]
      .sort((a, b) => a - b)
      .map((n) => ({
        def,
        marketRows: all.filter((r) => band(r) === n),
        key: `tri_bet_${n}`,
        label: n > 0 ? `Tri Bet — 1-${n}` : def.label,
        sublabel: undefined as string | undefined,
      }));
  });
  for (const { def, marketRows, key, label, sublabel } of jobs) {
    if (marketRows.length === 0) continue;

    // A 3-way market with only one book is noise when the 2-way moneyline is
    // also present — hide it (needs ≥2 books). A 3-way with no 2-way
    // counterpart still shows regardless of book count.
    if (def.id.endsWith('_3way')) {
      const baseId = def.id.slice(0, -'_3way'.length);
      const baseHasPrices = rows.some(
        (r) => r.market_id === baseId && !r.is_lay && (r.current_price ?? r.open_price) != null,
      );
      // Unless the one book is ours. Swiftbet's 1st-half market IS the
      // three-way (home / draw / away) on basketball and the other
      // non-drawable sports, so hiding a lone three-way hid our own price
      // completely — it was only visible in the raw Details tab. Our price is
      // the subject of the page; it shows whether or not the field has caught
      // up. The field's three-ways for the periods are captured too now, so
      // the row usually has company.
      const oursPricesIt = marketRows.some(
        (r) => OUR_BOOK_IDS.has(r.sportsbook) && !r.is_lay && (r.current_price ?? r.open_price) != null,
      );
      if (baseHasPrices && coverage(marketRows) < 2 && !oursPricesIt) continue;
    }

    let selections: SelectionRow[];
    let keyedOn: string = def.kind;

    if (isLadderMarket(def.id)) {
      // One row per named outcome, in the market's own order rather than by
      // price. Keyed on the stored slug, never on playerKey: that drops
      // digits, which would fold every band of a side onto one row.
      const byBand = new Map<string, OddsRow[]>();
      for (const r of marketRows) {
        const key = r.normalized_selection || r.selection || '';
        (byBand.get(key) ?? byBand.set(key, []).get(key)!).push(r);
      }
      if (isScorerMarket(def.id)) foldNearNames(byBand);
      keyedOn = 'band';
      selections = [...byBand.entries()]
        .map(([k, rs]) => {
          const name = rs[0].selection ?? k;
          return { row: makeSelectionRow(books, k, name, rs), rank: ladderRank(def.id, rs[0], home, away) };
        })
        .sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2])
        .map((x) => x.row);
      /*
       * A scorer market has no order of its own: it is forty players, and the
       * one a reader wants is the likeliest. Shortest price first, with
       * "No Goalscorer" at the head whatever it pays. It is drawn here, with
       * the ladders, for the key — the stored slug is the same player across
       * books — not for the ordering.
       */
      if (isScorerMarket(def.id)) {
        const first = (r: SelectionRow) => (/^no goal/i.test(r.label ?? '') ? 0 : 1);
        selections.sort((a, b) => first(a) - first(b) || (a.bestPrice ?? Infinity) - (b.bestPrice ?? Infinity));
      }
    } else if (def.kind === 'outright') {
      // A flat field, one row per player, shortest price first. Merge a player's
      // spellings across books with playerKey — NOT normalized_selection, which
      // isn't cross-book stable for outrights (TAB writes "scheffler_scottie",
      // US books "scottie_scheffler", and accents get dropped inconsistently).
      const byPlayer = new Map<string, OddsRow[]>();
      for (const r of marketRows) {
        // A futures row arrives keyed by the team it resolves to; a golf row
        // merges on the player's name.
        const key = r.selection_key || playerKey(r.selection);
        (byPlayer.get(key) ?? byPlayer.set(key, []).get(key)!).push(r);
      }
      selections = [...byPlayer.values()]
        .map((rs) => {
          const name = playerDisplayName([...new Set(rs.map((r) => r.selection))]);
          // A crest where any book's row carries one — a team on a future; a
          // golfer or a tennis player carries none and draws as before.
          const crest = rs.find((r) => r.selection_logo);
          const row = makeSelectionRow(books, name, name, rs, crest ? name : undefined);
          if (crest) {
            row.logoUrl = crest.selection_logo;
            row.country = crest.selection_country ?? null;
          }
          return row;
        })
        .sort((a, b) => (a.bestPrice ?? Infinity) - (b.bestPrice ?? Infinity));
    } else if (def.kind === 'flat') {
      // Named outcomes (Yes/No, 1X/12/X2), ordered by outcome_no.
      const identity = chooseFlatIdentity(marketRows, home, away, def.id);
      keyedOn = ['leg', 'outcome_no', 'name'][FLAT_IDENTITIES.indexOf(identity)] ?? 'leg';
      const flatKeyOf = (r: OddsRow) => identity(r, home, away, def.id) ?? r.selection ?? '';
      const order = new Map<string, number>();
      for (const r of marketRows) {
        const k = flatKeyOf(r);
        // The outcome number where the row has one, else the canonical rank for
        // the key — so a market whose rows carry neither still sorts the way
        // the same market does elsewhere, instead of by arrival.
        const rank = r.outcome_no ?? FLAT_RANK[k] ?? 99;
        if (!order.has(k) || rank < (order.get(k) ?? 99)) order.set(k, rank);
      }
      const keys = [...order.keys()].sort(
        (a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99),
      );
      const grouped = keys.map((k) => ({
        k,
        rs: marketRows.filter((r) => flatKeyOf(r) === k),
      }));
      /*
       * Does the rows' own text actually tell the outcomes apart?
       *
       * Where the surface repeats one outcome's name across all three, it does
       * not, and labelling from it would print the same line three times. The
       * key has already done the grouping; this only decides what to call it.
       */
      const texts = grouped.map((g) => g.rs[0]?.selection ?? '');
      const textsDistinguish =
        texts.every(Boolean) && new Set(texts).size === grouped.length;
      selections = grouped.map(({ k, rs }) => {
        // A double chance leg is always written the one way, home first:
        // books order the two teams as they please ("Fiorentina Or Napoli" on
        // a Napoli home game), and the row is the same bet either way.
        const canonical = isDoubleChance(def.id) ? canonicalFlatLabel(k, home, away) : null;
        const label = canonical ?? (textsDistinguish
          ? prettyOutcome(rs[0].selection)
          : canonicalFlatLabel(k, home, away) ?? prettyOutcome(rs[0].selection ?? k));
        return makeSelectionRow(books, k, label, rs);
      });
    } else if (def.kind === 'total') {
      const main = mainLine(marketRows, (r) => r.line ?? NaN, isOverRow);
      const lines = [...new Set(marketRows.map((r) => r.line).filter((l): l is number => l != null))];
      const near = new Set(ladderWindow(lines, main, LADDER_RADIUS));
      selections = [...lines]
        .sort((a, b) => Math.abs(a) - Math.abs(b))
        .flatMap((L) => {
          const extra = !near.has(L) || undefined;
          const over = marketRows.filter((r) => r.line === L && isOverRow(r));
          const under = marketRows.filter((r) => r.line === L && !isOverRow(r));
          const isMain = L === main;
          return [
            { ...makeSelectionRow(books, `over_${L}`, `Over ${L}`, over), isMain, groupStart: true, extra },
            { ...makeSelectionRow(books, `under_${L}`, `Under ${L}`, under), isMain, extra },
          ];
        });
    } else if (def.kind === 'spread') {
      // Group on pair_key — the home-signed handicap that both rows of a pair
      // share. home -1.5/away +1.5 and home +1.5/away -1.5 are different markets
      // (different pair_key), which abs(line) would wrongly merge. Fall back to
      // computing it from the home line when pair_key is absent.
      /*
       * The away side is the only one whose line is mirrored. Home and the
       * draw both carry the home-signed number — checked on the data: pair_key
       * -3 holds home@-3, draw@-3 and away@+3 — so negating anything that is
       * not side 1 would have put the draw leg on its own phantom line.
       */
      const keyNum = (r: OddsRow) =>
        r.pair_key ?? (sideOf(r) === 2 ? -(r.line ?? 0) : (r.line ?? 0));
      const isSideA = (r: OddsRow) => sideOf(r) === 1;
      const main = mainLine(marketRows, keyNum, isSideA);
      const keys = [...new Set(marketRows.map(keyNum))];
      const near = new Set(ladderWindow(keys, main, LADDER_RADIUS));
      // In handicap order, running away from zero on the main line's side: a
      // -9.5 favourite reads +9.5 … -0.5, -1.5 … -26.5 with every line listed.
      // (By size alone the full ladder interleaved the two sides: -0.5, +0.5.)
      const dir = (main ?? 0) < 0 ? -1 : 1;
      selections = [...keys]
        .sort((a, b) => dir * (a - b))
        .flatMap((K) => {
          const extra = !near.has(K) || undefined;
          const hr = marketRows.filter((r) => sideOf(r) === 1 && keyNum(r) === K);
          const ar = marketRows.filter((r) => sideOf(r) === 2 && keyNum(r) === K);
          // A three-way handicap has the draw as a real third outcome at each
          // line. Only emitted where such rows exist, so an Asian handicap —
          // which has no draw to emit — renders exactly as it did.
          const dr = marketRows.filter((r) => sideOf(r) === 3 && keyNum(r) === K);
          // Label from each side's actual signed line (home line = K).
          const hLine = hr[0]?.line ?? K;
          const aLine = ar[0]?.line ?? -K;
          const dLine = dr[0]?.line ?? K;
          const isMain = K === main;
          return [
            {
              ...makeSelectionRow(books, `${home}_${K}`, `${home} ${signed(hLine)}`, hr, home),
              isMain,
              groupStart: true,
              extra,
            },
            // Between the two sides, as the Result market puts it.
            ...(dr.length
              ? [{ ...makeSelectionRow(books, `Draw_${K}`, `Draw ${signed(dLine)}`, dr), isMain, extra }]
              : []),
            {
              ...makeSelectionRow(books, `${away}_${K}`, `${away} ${signed(aLine)}`, ar, away),
              isMain,
              extra,
            },
          ];
        });
    } else {
      // H2H / DNB: canonical home (oc1), away (oc2), plus Draw (oc3) in between.
      const homeRows = marketRows.filter((r) => sideOf(r) === 1);
      const awayRows = marketRows.filter((r) => sideOf(r) === 2);
      const drawRows = marketRows.filter((r) => sideOf(r) === 3);
      selections = [makeSelectionRow(books, home, home, homeRows, home)];
      if (drawRows.length) selections.push(makeSelectionRow(books, 'Draw', 'Draw', drawRows));
      selections.push(makeSelectionRow(books, away, away, awayRows, away));
    }

    const nd = <T,>(f: (r: OddsRow) => T) =>
      new Set(marketRows.map(f).filter((v) => v != null && v !== '')).size;
    groups.push({
      key,
      label: label.replace('{home}', home).replace('{away}', away),
      sublabel,
      kind: def.kind,
      selections,
      diag: {
        rows: marketRows.length,
        legs: nd((r) => r.normalized_selection),
        ocs: nd((r) => r.outcome_no),
        names: nd((r) => r.selection),
        books: nd((r) => r.sportsbook),
        keyedOn,
      },
    });
  }

  return { groups, books };
}
