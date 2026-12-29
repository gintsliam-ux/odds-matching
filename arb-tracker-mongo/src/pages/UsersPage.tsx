import { useEffect, useMemo, useState } from 'react';
import { SignOut } from '../components/SignOut';
import { ChevronDown, KeyRound, Plus, Search, Trash2, Users as UsersIcon, X } from 'lucide-react';
import {
  createUser,
  deleteUser,
  listUsers,
  updateUser,
  type ManagedUser,
  type Role,
} from '../lib/authApi';
import { useAuth } from '../lib/useAuth';
import { Bone } from '../components/Skeleton';

/** This app's skeleton takes no stagger; the shape is all the page wants. */
const Skeleton = ({ className }: { className?: string; delay?: number }) => (
  <Bone className={className} />
)

const ROLES: Role[] = ['admin', 'trading', 'support']

const ROLE_PILL: Record<Role, string> = {
  admin: 'bg-emerald-500/15 text-emerald-300',
  // Amber, because it reads as a different kind of account at a glance without
  // competing with the admin green for "has power".
  trading: 'bg-amber-500/15 text-amber-300',
  support: 'bg-sky-500/15 text-sky-300',
}

/* ------------------------------------------------------------ activity */

// Seen is written at most every two minutes (markSeen, server/lib/auth.mjs),
// so "online" allows for that and a little more.
const ONLINE_MS = 5 * 60e3
const DAY_MS = 24 * 36e5

type Status = 'online' | 'today' | 'week' | 'away' | 'never'

const ms = (iso: string | null) => {
  if (!iso) return null
  const t = new Date(iso).getTime()
  return Number.isNaN(t) ? null : t
}

/** The latest of this site's and the racing desk's, and which it was. */
function lastActive(u: ManagedUser): { at: number | null; site: 'sports' | 'racing' | null } {
  const s = ms(u.sportsLastSeen) ?? ms(u.sportsLastLogin)
  const r = ms(u.racingLastSeen) ?? ms(u.racingLastLogin)
  if (s == null && r == null) return { at: null, site: null }
  if (r == null || (s != null && s >= r)) return { at: s, site: 'sports' }
  return { at: r, site: 'racing' }
}

function statusOf(at: number | null, now: number): Status {
  if (at == null) return 'never'
  const ago = now - at
  if (ago < ONLINE_MS) return 'online'
  if (ago < DAY_MS) return 'today'
  if (ago < 7 * DAY_MS) return 'week'
  return 'away'
}

const STATUS: Record<Status, { dot: string; label: string }> = {
  online: { dot: 'bg-emerald-400 shadow-[0_0_0_3px_rgba(52,211,153,0.18)]', label: 'Online' },
  today: { dot: 'bg-amber-400', label: 'Today' },
  week: { dot: 'bg-slate-400', label: 'This week' },
  away: { dot: 'bg-slate-600', label: 'Away' },
  never: { dot: 'border border-slate-600 bg-transparent', label: 'Not yet' },
}

function ago(at: number | null, now: number): string {
  if (at == null) return 'Never'
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return 'Just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.round(h / 24)
  if (d < 30) return `${d}d ago`
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

const full = (at: number | null) =>
  at == null
    ? 'Never'
    : new Date(at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function when(iso: string | null): string {
  const t = ms(iso)
  return t == null ? '—' : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

function Avatar({ name, status }: { name: string; status: Status }) {
  return (
    <span className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-[11px] font-semibold uppercase text-slate-300">
      {name.slice(0, 2)}
      <span
        className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-surface-raised ${STATUS[status].dot}`}
      />
    </span>
  )
}

function Stat({ label, value, hint, tone }: { label: string; value: number; hint: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-surface-border bg-surface-raised px-4 py-3">
      <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${tone ?? 'text-slate-100'}`}>{value}</div>
      <div className="mt-0.5 text-[11px] text-slate-500">{hint}</div>
    </div>
  )
}

/**
 * The page shell the other full-width routes use.
 *
 * This page is routed OUTSIDE `App`, so nothing above it supplies a surface,
 * a height or a single pixel of padding. Movers, Settlement, Late Bets and
 * Pending Bets all frame themselves the same way.
 */
function Shell({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-surface text-slate-200">
      <header className="shrink-0 border-b border-surface-border bg-surface">
        <div className="flex flex-wrap items-center gap-3 px-4 py-2.5">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-slate-100">
              <UsersIcon size={16} className="text-emerald-400" />
              Users
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              Shared with the other tools on this database — changes here apply everywhere.
            </p>
          </div>
          {action}
          <span className="shrink-0">
            <SignOut />
          </span>
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-3">{children}</div>
    </div>
  );
}

export default function Users() {
  const { user: me } = useAuth()
  const [users, setUsers] = useState<ManagedUser[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [newPass, setNewPass] = useState('')
  const [newRole, setNewRole] = useState<Role>('support')

  const [resetting, setResetting] = useState<ManagedUser | null>(null)
  const [resetPass, setResetPass] = useState('')

  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState<Role | 'all'>('all')

  // Bumped to refetch. Keeps the fetch inside the effect so nothing sets state
  // synchronously during render.
  const [reloadKey, setReloadKey] = useState(0)
  // The clock the "5 min ago"s and online dots are read against.
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let cancelled = false
    listUsers()
      .then((u) => {
        if (cancelled) return
        setUsers(u)
        setError(null)
        setNow(Date.now())
      })
      .catch((e) => {
        if (!cancelled) setError((e as Error).message)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  // Who is online changes on its own: refetch every minute, quietly.
  useEffect(() => {
    const t = setInterval(() => setReloadKey((k) => k + 1), 60e3)
    return () => clearInterval(t)
  }, [])

  const rows = useMemo(() => {
    return users
      .map((u) => {
        const act = lastActive(u)
        return { u, act, status: statusOf(act.at, now), login: ms(u.sportsLastLogin) }
      })
      .sort((a, b) => (b.act.at ?? -1) - (a.act.at ?? -1) || a.u.username.localeCompare(b.u.username))
  }, [users, now])

  const counts = useMemo(() => {
    const c = { online: 0, today: 0, week: 0, never: 0 }
    for (const r of rows) {
      if (r.status === 'online') c.online++
      if (r.status === 'online' || r.status === 'today') c.today++
      if (r.status !== 'away' && r.status !== 'never') c.week++
      if (r.login == null) c.never++
    }
    return c
  }, [rows])

  const shown = rows.filter(
    (r) =>
      (roleFilter === 'all' || r.u.role === roleFilter) &&
      (!query.trim() || r.u.username.toLowerCase().includes(query.trim().toLowerCase())),
  )

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await fn()
      setNotice(ok)
      setReloadKey((k) => k + 1)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (me?.role !== 'admin') {
    return (
      <Shell>
        <p className="text-sm text-slate-400">
          Only admins can manage users. You're signed in as{' '}
          <span className="font-medium text-slate-200">{me?.username}</span> ({me?.role}).
        </p>
      </Shell>
    );
  }

  return (
    <Shell
      action={
        <button
          onClick={() => {
            setAdding((v) => !v);
            setNewName('');
            setNewPass('');
            setNewRole('support');
          }}
          className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-emerald-500"
        >
          {adding ? <X size={15} /> : <Plus size={15} />}
          {adding ? 'Cancel' : 'Add user'}
        </button>
      }
    >
      {error && <p className="text-sm text-red-400">{error}</p>}
      {notice && <p className="text-sm text-emerald-400">{notice}</p>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Online now" value={counts.online} hint="active in the last 5 min" tone="text-emerald-300" />
        <Stat label="Active today" value={counts.today} hint="last 24 hours, either desk" />
        <Stat label="This week" value={counts.week} hint={`of ${users.length} accounts`} />
        <Stat label="Not signed in here" value={counts.never} hint="no sign-in recorded on this site" tone={counts.never ? 'text-slate-400' : undefined} />
      </div>

      {adding && (
        <div className="bg-surface-raised border border-surface-border rounded-xl p-4 flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider text-slate-400">Username</label>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-surface border border-surface-border focus:border-emerald-500/60 focus:outline-none text-sm text-slate-100"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider text-slate-400">Password</label>
            <input
              type="password"
              autoComplete="new-password"
              value={newPass}
              onChange={(e) => setNewPass(e.target.value)}
              placeholder="min 8 characters"
              className="px-3 py-1.5 rounded-lg bg-surface border border-surface-border focus:border-emerald-500/60 focus:outline-none text-sm text-slate-100 placeholder:text-slate-600"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs uppercase tracking-wider text-slate-400">Role</label>
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as Role)}
              className="px-3 py-1.5 rounded-lg bg-surface border border-surface-border focus:border-emerald-500/60 focus:outline-none text-sm text-slate-100"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <button
            disabled={busy || !newName.trim() || newPass.length < 8}
            onClick={() =>
              run(async () => {
                await createUser(newName.trim(), newPass, newRole)
                setAdding(false)
              }, `Created ${newName.trim()}.`)
            }
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-medium transition-colors"
          >
            Create
          </button>
        </div>
      )}

      <div className="bg-surface-raised border border-surface-border rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-surface-border px-3 py-2">
          <div className="relative min-w-0 flex-1 sm:max-w-xs">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search users"
              className="w-full rounded-lg border border-surface-border bg-surface py-1.5 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500/60 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-1">
            {(['all', ...ROLES] as const).map((r) => {
              const n = r === 'all' ? users.length : users.filter((u) => u.role === r).length
              const on = roleFilter === r
              return (
                <button
                  key={r}
                  onClick={() => setRoleFilter(r)}
                  className={`rounded-md px-2 py-1 text-xs capitalize transition-colors ${on ? 'bg-white/10 text-slate-100' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'}`}
                >
                  {r} <span className="tabular-nums text-slate-500">{n}</span>
                </button>
              )
            })}
          </div>
        </div>

        {loading ? (
          <div className="divide-y divide-surface-border">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-3">
                <Skeleton delay={i} className="h-8 w-8 shrink-0 rounded-full" />
                <Skeleton delay={i} className="h-4 w-28 shrink-0" />
                <Skeleton delay={i} className="h-3.5 w-14 shrink-0" />
                <Skeleton delay={i} className="h-3 w-20 shrink-0 hidden sm:block" />
                <Skeleton delay={i} className="h-4 w-16 ml-auto shrink-0" />
              </div>
            ))}
          </div>
        ) : shown.length === 0 ? (
          <p className="px-4 py-6 text-sm text-center text-slate-500">{users.length ? 'No users match.' : 'No users.'}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-slate-500 border-b border-surface-border">
                <th className="text-left font-medium px-4 py-2.5">User</th>
                <th className="text-left font-medium px-3 py-2.5">Role</th>
                <th className="text-left font-medium px-3 py-2.5 hidden md:table-cell">Last active</th>
                <th className="text-left font-medium px-3 py-2.5 hidden md:table-cell">Last login</th>
                <th className="text-left font-medium px-3 py-2.5 hidden lg:table-cell">Created</th>
                <th className="text-right font-medium px-4 py-2.5"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-border">
              {shown.map(({ u, act, status, login }) => {
                const isMe = u.id === me?.id
                return (
                  <tr key={u.id} className="transition-colors hover:bg-white/5">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-3">
                        <Avatar name={u.username} status={status} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate font-medium text-slate-100">{u.username}</span>
                            {isMe && <span className="text-[10px] uppercase tracking-wider text-slate-500">you</span>}
                          </div>
                          <div className={`text-[11px] ${status === 'online' ? 'text-emerald-400' : 'text-slate-500'}`}>
                            {STATUS[status].label}
                            {/* On a phone the activity columns are hidden; keep the gist here. */}
                            <span className="md:hidden">{act.at != null && status !== 'online' ? ` · ${ago(act.at, now)}` : ''}</span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      {/*
                        * appearance-none with our own arrow and pr-6 reserved
                        * for it: the browser's arrow sat inside the tinted
                        * pill hard against the uppercase text.
                        */}
                      <span className="relative inline-flex items-center">
                        <select
                          value={u.role}
                          disabled={busy}
                          title={`Change ${u.username}'s role`}
                          onChange={(e) =>
                            run(
                              () => updateUser(u.id, { role: e.target.value as Role }).then(() => undefined),
                              `${u.username} is now ${e.target.value}.`,
                            )
                          }
                          className={`cursor-pointer appearance-none rounded border-0 py-1 pl-2 pr-6 text-xs font-semibold uppercase tracking-wider outline-none transition hover:brightness-125 disabled:cursor-not-allowed disabled:opacity-50 ${ROLE_PILL[u.role]}`}
                        >
                          {ROLES.map((r) => (
                            <option key={r} value={r} className="bg-surface-raised text-slate-100">
                              {r}
                            </option>
                          ))}
                        </select>
                        <ChevronDown size={12} className="pointer-events-none absolute right-1.5 opacity-70" />
                      </span>
                    </td>
                    <td className="px-3 py-2.5 hidden md:table-cell" title={full(act.at)}>
                      <div className={status === 'online' ? 'text-emerald-300' : 'text-slate-300'}>
                        {status === 'online' ? 'Now' : ago(act.at, now)}
                      </div>
                      {act.site && (
                        <div className="text-[11px] text-slate-500">{act.site === 'sports' ? 'Sports desk' : 'Racing desk'}</div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 hidden md:table-cell" title={full(login)}>
                      <div className={login == null ? 'text-slate-500' : 'text-slate-300'}>{ago(login, now)}</div>
                      {login != null && <div className="text-[11px] text-slate-500">{full(login)}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-slate-400 hidden lg:table-cell">{when(u.createdAt)}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => {
                            setResetting(u)
                            setResetPass('')
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs text-slate-400 hover:text-slate-100 hover:bg-white/5 transition-colors"
                          title="Set a new password"
                        >
                          <KeyRound size={14} /> <span className="hidden sm:inline">Password</span>
                        </button>
                        <button
                          disabled={busy || isMe}
                          onClick={() => {
                            if (!confirmDelete(u.username)) return
                            run(() => deleteUser(u.id), `Deleted ${u.username}.`)
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs text-red-400 hover:text-red-300 hover:bg-red-500/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                          title={isMe ? "You can't delete your own account" : 'Delete user'}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      <p className="px-1 text-[11px] text-slate-500">
        Last login is a sign-in on this site, recorded from 30 Dec 2026. Last active is the latest of this site and the racing desk.
      </p>

      {resetting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
          <div className="absolute inset-0 bg-black/60" onClick={() => setResetting(null)} />
          <div className="relative w-full max-w-sm bg-surface-raised border border-surface-border rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-slate-100 font-semibold">New password for {resetting.username}</h2>
              <button onClick={() => setResetting(null)} className="text-slate-400 hover:text-slate-200">
                <X size={15} />
              </button>
            </div>
            <input
              type="password"
              autoComplete="new-password"
              autoFocus
              value={resetPass}
              onChange={(e) => setResetPass(e.target.value)}
              placeholder="min 8 characters"
              className="w-full px-3 py-2 rounded-lg bg-surface border border-surface-border focus:border-emerald-500/60 focus:outline-none text-sm text-slate-100 placeholder:text-slate-600"
            />
            <button
              disabled={busy || resetPass.length < 8}
              onClick={() => {
                const name = resetting.username
                const id = resetting.id
                setResetting(null)
                run(() => updateUser(id, { password: resetPass }).then(() => undefined), `Password updated for ${name}.`)
              }}
              className="w-full px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors"
            >
              Update password
            </button>
          </div>
        </div>
      )}
    </Shell>
  );
}

// Kept out of the JSX so the confirm text stays readable and testable.
function confirmDelete(username: string): boolean {
  return window.confirm(
    `Delete ${username}?\n\nThis account is shared with the other tools on this database — they will lose access too.`,
  )
}
