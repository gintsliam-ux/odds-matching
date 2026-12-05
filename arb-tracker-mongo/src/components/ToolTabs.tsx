import { AlertTriangle, CalendarDays, Clock, Hourglass, Radio, Scale, TrendingDown, Trophy } from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';
import { useCapabilities } from '../lib/capabilitiesContext';
import { useAuth } from '../lib/useAuth';

/**
 * The tools, as tabs across the top of every page that is not the board.
 *
 * These pages are full-width and have no event rail, so the only way from the
 * ticker to the arb tracker was back to the board and into the rail's Tools
 * group. Each tab keeps the gate its rail link has (App.tsx) — a tab that
 * would only redirect is not shown. Events is the board.
 */
function useTabs() {
  const { user } = useAuth();
  const caps = useCapabilities();
  const deskOnly = user?.role !== 'trading' && user?.role !== 'support';
  const hasTicker = user?.role !== 'support';
  return [
    { to: '/', label: 'Events', icon: CalendarDays, show: true },
    { to: '/ticker', label: 'Ticker', icon: Radio, show: caps.bets && hasTicker },
    { to: '/movers', label: 'Movers', icon: TrendingDown, show: deskOnly },
    { to: '/arbs', label: 'Arb Tracker', icon: Scale, show: caps.bets && hasTicker },
    { to: '/futures', label: 'Futures', icon: Trophy, show: deskOnly },
    { to: '/settlement', label: 'Settlement', icon: Clock, show: caps.bets && deskOnly },
    { to: '/late-bets', label: 'Late Bets', icon: AlertTriangle, show: caps.bets && deskOnly },
    { to: '/pending', label: 'Pending Bets', icon: Hourglass, show: caps.bets && user?.role === 'admin' },
  ].filter((t) => t.show);
}

export function ToolTabs() {
  const tabs = useTabs();
  return (
    <nav aria-label="Pages" className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-surface-border bg-surface px-3 py-1.5">
      {tabs.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end
          className={({ isActive }) =>
            `flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] transition ${
              isActive ? 'bg-emerald-500/15 font-medium text-emerald-300' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`
          }
        >
          <Icon size={14} />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

/** The tabs, with the page filling what is left of the window beneath them. */
export default function ToolsLayout() {
  return (
    <div className="flex h-dvh flex-col bg-surface text-slate-200">
      <ToolTabs />
      <div className="min-h-0 flex-1 overflow-hidden">
        <Outlet />
      </div>
    </div>
  );
}
