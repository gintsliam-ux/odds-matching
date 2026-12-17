import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * The site's one dropdown.
 *
 * A native select, so the list itself is the browser's and works everywhere,
 * with its own arrow and room either side of it: the browser's arrow sits hard
 * against the text and the right edge. Every filter bar uses this, so a sport
 * or league menu looks the same on the arb tracker, the movers, the ticker and
 * the bets pages. `active` marks a menu that is narrowing the page.
 */
export function Dropdown({
  value,
  onChange,
  label,
  active = false,
  full = false,
  children,
}: {
  value: string;
  onChange: (value: string) => void;
  /** What it chooses, for a screen reader: there is no visible label. */
  label: string;
  active?: boolean;
  /** Fill the width of its container (a sidebar), not just its own text. */
  full?: boolean;
  children: ReactNode;
}) {
  return (
    <span className={`relative items-center ${full ? 'flex w-full' : 'inline-flex'}`}>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className={`${full ? 'w-full ' : ''}cursor-pointer appearance-none rounded-md border bg-surface py-1.5 pl-3 pr-8 text-xs outline-none transition hover:border-slate-600 focus:border-emerald-500/60 [&>option]:bg-surface-raised [&>option]:text-slate-100 ${
          active ? 'border-emerald-500/50 text-emerald-200' : 'border-surface-border text-slate-300'
        }`}
      >
        {children}
      </select>
      <ChevronDown size={13} className="pointer-events-none absolute right-2.5 text-slate-500" />
    </span>
  );
}
