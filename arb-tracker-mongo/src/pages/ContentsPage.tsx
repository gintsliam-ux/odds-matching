import { Link } from 'react-router-dom';
import {
  AlertTriangle, BookOpen, Check, ChevronDown, Clock, Hourglass, LayoutGrid, Link2, Minus, Radio,
  Scale, TrendingDown, Trophy, Users as UsersIcon,
} from 'lucide-react';
import { SignOut } from '../components/SignOut';
import { useAuth } from '../lib/useAuth';
import { useCapabilities } from '../lib/capabilitiesContext';

/**
 * Contents: what each page is for and how to read it, with a link to it.
 *
 * The same idea as the Contents page on the wagering dashboards. It lists
 * only the pages the signed-in account can open, by the same gates the rail
 * and the router use (see RailLink in App.tsx and the guards in main.tsx), so
 * nobody is pointed at a page that will bounce them back to the board.
 *
 * The same goes for what is said about each page: a line about something the
 * account does not get (the price history, the Bets tab) is left out, and the
 * "who can see it" chips and table are an admin's alone, since they name pages
 * the other roles do not have.
 *
 * When a page changes what it shows, change its entry here in the same commit.
 */

type Gate = 'all' | 'notSupport' | 'desk' | 'admin';

/**
 * Who each gate lets in, for the "who can see it" chips.
 *
 * There are three roles and two of them are restricted (ALLOWED_BY_ROLE in
 * server/lib/routes.mjs): support has the board and its event page, trading
 * has those plus the ticker, and everything else is admin's. 'desk' means
 * "not trading and not support", which with three roles is admin alone; it is
 * kept apart from 'admin' because the server treats them differently (an
 * allow-list for the restricted roles, a deny-list for admin-only routes) and
 * a fourth role would land on the desk side.
 */
type Role = 'admin' | 'trading' | 'support';
const ROLES: Role[] = ['admin', 'trading', 'support'];
const ROLE_LABEL: Record<Role, string> = { admin: 'Admin', trading: 'Trading', support: 'Support' };
const GATE_ROLES: Record<Gate, Role[]> = {
  all: ['admin', 'trading', 'support'],
  notSupport: ['admin', 'trading'],
  desk: ['admin'],
  admin: ['admin'],
};
// The same colours the Users page gives each role.
const ROLE_ON: Record<Role, string> = {
  admin: 'bg-emerald-500/15 text-emerald-300',
  trading: 'bg-amber-500/15 text-amber-300',
  support: 'bg-sky-500/15 text-sky-300',
};

interface Page {
  title: string;
  icon: typeof Radio;
  /** Where the card's button goes; absent for the event page, which is opened from the board. */
  path?: string;
  gate: Gate;
  /** Needs the bets data (the ticker, settlement, late and pending bets). */
  bets?: boolean;
  /** Needs the mapping tables. */
  mapping?: boolean;
  summary: string;
  points: Point[];
  /** Said only to an account without the price history, about what it sees instead. */
  noHistoryNote?: string;
  /** Said only to a trading account. */
  tradingNote?: string;
}

/** A line of a card; `needs` names what the account must have for it to apply. */
type Need = 'history' | 'bets' | 'mapping' | 'liability';
type Point = string | { text: string; needs: Need };

const PAGES: Page[] = [
  {
    // One entry: the event page is the board's right-hand side, not a page
    // you go to. The rail picks the fixture and the rest of the screen is it.
    title: 'Events',
    icon: LayoutGrid,
    path: '/',
    gate: 'all',
    summary: 'The landing page: every fixture in the left rail, and the one you pick on the right with every market, the bets on it and the box score.',
    points: [
      'The rail groups fixtures by sport and league. Pick one, or use the search box to find a team or competition. Games in play show the score and the clock, and update on their own.',
      'Markets: each selection across the books, best price highlighted. Narrow by Moneyline, Handicap, Totals, Margin or Players, by period (1st Half, 1st Qtr and so on) or Specials, and switch between Pre-match and In-play.',
      'A Line or Total opens on the main line and five either side; "Show all lines" on the market lists every line the books price, and "Show less" folds it back.',
      'Winning Margin is the cut the books share (1-10 / 11+ in basketball). Each other cut a book sells is an Alt Winning Margin, named for the bracket it covers. A Tri Bet is one market per threshold.',
      'In soccer, Players has the first, anytime and last goal scorer markets, with No Goalscorer at the top.',
      'The % row under a market is each book\'s margin on it.',
      { text: 'Hover a price to see how it has moved.', needs: 'history' },
      'Props (NBA, NFL, NBL, Euroleague): each player\'s lines across the books, with Swiftbet and Mybet beside them.',
      { text: 'Bets: the bets our brands have taken on this fixture.', needs: 'bets' },
      { text: 'Liability: what we stand to win or lose on the game. How much is on at each book, our result at every final margin and total, how it stands on the score right now, where the money sits by selection, and the biggest bets. Green is ours to keep, red is ours to pay. The strip across the top shows the open stake on each game and puts those games first.', needs: 'liability' },
      'Stats (NBA and NFL): the box score.',
      { text: 'Under Bets on the Stats tab, the player bets sit beside the stat they need. A green row has beaten its line; a grey row is a player who did not take the field, so the bet should be void.', needs: 'bets' },
      { text: 'Details: which brand events and ids this fixture is joined to.', needs: 'mapping' },
    ],
    noHistoryNote: 'Your account shows the current price only: nothing opens when you hover a price, and there are no price-movement figures.',
  },
  {
    title: 'Ticker',
    icon: Radio,
    path: '/ticker',
    gate: 'notSupport',
    bets: true,
    summary: 'Every single bet as it comes in, newest first, across all sports and brands.',
    points: [
      'Each row is one bet: who took it, the selection, the stake and the price they got.',
      'Beside it is what the other books were showing on the same outcome, so a price can be judged against the market.',
      'Player props (points, rebounds, touchdowns and so on) are priced against the other books too.',
      'The Books column lists every book that prices the bet, best first; the Books switch brings back a fixed column for each book.',
    ],
    tradingNote: 'Your account opens on Overs, the bets taken at a bigger price than the market. Switch to All to see every bet.',
  },
  {
    title: 'Movers',
    icon: TrendingDown,
    path: '/movers',
    gate: 'desk',
    summary: 'Head-to-head prices that have moved, and which books have not moved with them.',
    points: [
      'The move leads each row: where the market was, where it is now, and the change in implied probability.',
      'Lagging rows come first, tinted green: a book still showing the old price after the market has shortened.',
      'Click a fixture name to open its event page.',
      'The number in the Books column opens every book on that row: its price, where it came from and how far it has moved.',
    ],
  },
  {
    title: 'Arb Tracker',
    icon: Scale,
    path: '/arbs',
    gate: 'notSupport',
    bets: true,
    summary: 'Selections where Swiftbet or Mybet is a bigger price than every other book.',
    points: [
      'Each row is one of our prices set against the best other book on the same market, line and side, with how far over it is.',
      'Covers game markets, winning margins, tri bets and NBA, NFL, NBL and Euroleague player props.',
      'The number in the Books column opens every book that prices the selection, read fresh when you open it.',
      'Narrow by brand, how far over, price, how many other books price it, and how soon the game starts. The next 12 hours load first, then the rest of the window.',
    ],
  },
  {
    title: 'Futures',
    icon: Trophy,
    path: '/futures',
    gate: 'desk',
    summary: 'Outrights and season-long markets: premiership winners, MVPs, division winners, golf tournaments.',
    points: [
      'Pick a competition on the left. Filter by sport, or switch on "Priced by mybet or Swiftbet" to see only what our brands offer.',
      'The Markets tab has a market picker (Outright, MVP, divisions and so on) above the price grid.',
      'Books shown: TAB, TABtouch, PointsBet, Unibet, Ladbrokes, bet365, William Hill, Paddy Power, DraftKings, FanDuel and Fanatics, beside mybet and Swiftbet.',
      'A book whose prices have not changed in 7 days is left out of the grid. The Details tab lists those books and how long they have been quiet.',
      'The Bets tab shows every bet across the competition, labelled with its market.',
    ],
  },
  {
    title: 'Settlement',
    icon: Clock,
    path: '/settlement',
    gate: 'desk',
    bets: true,
    summary: 'Games that have started and still have bets open: the ones over and not resulted, and the ones still going.',
    points: [
      'A game that is over with open bets is marked Missing once it has waited long enough (30 minutes by default); the wait counts from when the game finished, not from kick-off.',
      'Games still in play are listed too, so you can see what is about to need resulting. Missing settlement narrows to the overdue ones.',
      'The brand switch shows one book\'s bets. The number in the Bets column opens the bets on that game. It refreshes every 30 seconds.',
    ],
  },
  {
    title: 'Late Bets',
    icon: AlertTriangle,
    path: '/late-bets',
    gate: 'desk',
    bets: true,
    summary: 'Bets accepted after the game had already started.',
    points: [
      'We do not offer in-play betting online, so each of these is a market that should have been closed.',
      'Sorted by how late the bet was. Amber is 15 minutes or more after the start, red an hour or more.',
      'Lateness is measured from when the game actually started where that is known, not the advertised time.',
      'Choose the brand, how late a bet must be to count, and how many hours back to look (24 by default).',
    ],
  },
  {
    title: 'Bet Firmers',
    icon: Hourglass,
    path: '/firmers',
    gate: 'admin',
    bets: true,
    summary: 'Bets whose price has shortened since the customer took it: the open ones, and the settled ones with where they ended up.',
    points: [
      'A firmer is a selection now shorter than the price the customer took: the market has moved the customer\'s way.',
      'Pending: open bets that have firmed, with the price taken, our price on that selection now, and the move. "Include not firmed" shows every open bet that can be compared.',
      'Settled: bets from the last 14 days that beat the closing price, with Pinnacle\'s and the blend\'s fair price at the close and "EM vs fair", the margin of the price taken against the blend fair, as a percent of stake with the dollars under it. Sorted by those dollars.',
      'The Books column lists every book that prices the selection, best first.',
      'An open bet is only listed when we have both our own current price and another book\'s on the same selection; the header says how many could not be compared.',
    ],
  },
  {
    title: 'Mapping',
    icon: Link2,
    path: '/mapping',
    gate: 'desk',
    mapping: true,
    summary: 'Which of our brands\' competitions are joined to which league in the odds feed.',
    points: [
      'A work queue: each league is Mapped, ready to map automatically, needs Review, Unmatched or Suspect.',
      'The TAB view joins TAB\'s competitions to leagues the same way, which is what lets TAB\'s prices appear on a game.',
      'A suggested match shows two separate reasons to believe it: how well the names agree, and how much of the squads the two competitions share.',
      'A bet that will not match, or a price that looks stale, usually traces back to a mapping here.',
    ],
  },
  {
    title: 'Users',
    icon: UsersIcon,
    path: '/users',
    gate: 'admin',
    summary: 'Who can sign in, and what they can see.',
    points: [
      'Add an account, change its role, set a new password, or delete it.',
      'Admin sees everything. Trading has the board and the ticker. Support has the board only.',
      'Price history is kept from trading and support accounts.',
    ],
  },
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, '-');

export default function ContentsPage() {
  const { user } = useAuth();
  const caps = useCapabilities();
  const role = user?.role ?? '';
  const allowed = (p: Page) => {
    if (p.bets && !caps.bets) return false;
    if (p.mapping && !caps.mapping) return false;
    if (p.gate === 'admin') return role === 'admin';
    if (p.gate === 'desk') return role !== 'trading' && role !== 'support';
    if (p.gate === 'notSupport') return role !== 'support';
    return true;
  };
  const pages = PAGES.filter(allowed);
  const admin = role === 'admin';
  const has: Record<Need, boolean> = { history: caps.priceHistory, bets: caps.bets, mapping: caps.mapping, liability: caps.bets && (admin || role === 'trading') };
  const lines = (p: Page) =>
    p.points.flatMap((pt) => (typeof pt === 'string' ? [pt] : has[pt.needs] ? [pt.text] : []));
  const note = (p: Page) =>
    [!caps.priceHistory && p.noHistoryNote, role === 'trading' && p.tradingNote].filter(Boolean).join(' ');

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface text-slate-200">
      <header className="shrink-0 border-b border-surface-border bg-surface">
        <div className="flex flex-wrap items-center gap-3 px-4 py-2.5">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-slate-100">
              <BookOpen size={16} className="text-emerald-400" />
              Contents
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">What each page shows and how to read it</p>
          </div>
          <div className="ml-auto">
            <SignOut />
          </div>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <nav className="flex flex-wrap gap-2">
          {pages.map((p) => (
            <a
              key={p.title}
              href={`#${slug(p.title)}`}
              className="rounded-lg border border-surface-border bg-white/[0.03] px-2.5 py-1 text-xs text-slate-300 transition hover:border-slate-500 hover:text-slate-100"
            >
              {p.title}
            </a>
          ))}
        </nav>

        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          {pages.map((p) => (
            <PageCard key={p.title} page={p} points={lines(p)} note={note(p)} admin={admin} />
          ))}
        </div>

        {/*
          Who can see what, in one table. At the bottom and closed by default:
          the chips on each card answer it page by page, and this is the same
          answer laid out for whoever wants all of it at once. Admin only: it
          lists pages the other roles do not have.
        */}
        {admin && <details className="group mt-5 max-w-2xl overflow-hidden rounded-xl border border-surface-border bg-white/[0.02]">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-[13px] font-semibold text-slate-100 transition hover:bg-white/[0.03] [&::-webkit-details-marker]:hidden">
            <ChevronDown size={14} className="shrink-0 -rotate-90 text-slate-500 transition group-open:rotate-0" />
            Who can see each page
          </summary>
          <div className="border-t border-surface-border">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-1.5 font-medium">Page</th>
                  {ROLES.map((r) => (
                    <th key={r} className="w-24 px-2 py-1.5 text-center font-medium">{ROLE_LABEL[r]}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {PAGES.map((p) => (
                  <tr key={p.title} className="border-t border-surface-border/60">
                    <td className="px-4 py-1.5">
                      {/* A link only where this account has the card to jump to. */}
                      {pages.includes(p) ? (
                        <a href={`#${slug(p.title)}`} className="text-slate-200 hover:text-emerald-300">{p.title}</a>
                      ) : (
                        <span className="text-slate-400">{p.title}</span>
                      )}
                    </td>
                    {ROLES.map((r) => (
                      <td key={r} className="px-2 py-1.5 text-center">
                        {GATE_ROLES[p.gate].includes(r) ? (
                          <Check size={14} className="inline text-emerald-400" aria-label="can see" />
                        ) : (
                          <Minus size={14} className="inline text-slate-700" aria-label="cannot see" />
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="border-t border-surface-border/60 px-4 py-2 text-xs text-slate-500">
              Roles are set on the Users page. Trading and support see current prices only, with no price history.
            </p>
          </div>
        </details>}

        <p className="mt-5 max-w-3xl text-xs leading-relaxed text-slate-500">
          Terms: a book&apos;s % on a market is its margin, the amount its prices add up to over 100. Implied
          probability is 1 divided by the price. A price that shortens has moved toward the selection; a firmer
          is a bet whose selection has shortened since it was placed.
        </p>
      </main>
    </div>
  );
}

function PageCard({ page, points, note, admin }: { page: Page; points: string[]; note: string; admin: boolean }) {
  const Icon = page.icon;
  return (
    <section
      id={slug(page.title)}
      className="flex scroll-mt-4 flex-col rounded-xl border border-surface-border bg-white/[0.02] p-5"
    >
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/25">
          <Icon size={16} className="text-emerald-300" />
        </div>
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-slate-100">{page.title}</h2>
          <p className="text-sm text-slate-400">{page.summary}</p>
        </div>
      </div>

      <ul className="mt-3 flex-1 list-disc space-y-1.5 pl-5 text-sm text-slate-300 marker:text-slate-600">
        {points.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>

      {/* Who can open it: lit for a role that can, dimmed for one that cannot. An admin's view only. */}
      {admin && <div className="mt-4 flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="mr-0.5 text-slate-500">Who can see it</span>
        {ROLES.map((r) => {
          const on = GATE_ROLES[page.gate].includes(r);
          return (
            <span
              key={r}
              title={`${ROLE_LABEL[r]} ${on ? 'can' : 'cannot'} open ${page.title}`}
              className={`rounded px-1.5 py-0.5 font-semibold uppercase tracking-wide ${
                on ? ROLE_ON[r] : 'bg-white/[0.03] text-slate-600 line-through'
              }`}
            >
              {ROLE_LABEL[r]}
            </span>
          );
        })}
      </div>}
      {note && <p className="mt-3 text-xs text-slate-500">{note}</p>}

      {page.path && (
        <div className="mt-4">
          <Link
            to={page.path}
            className="inline-flex items-center gap-2 rounded-lg border border-surface-border bg-white/[0.04] px-3 py-1.5 text-sm text-slate-200 transition hover:border-emerald-600 hover:bg-emerald-500/10 hover:text-emerald-200"
          >
            Open {page.title}
          </Link>
        </div>
      )}
    </section>
  );
}
