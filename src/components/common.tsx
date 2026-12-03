import { Link } from 'react-router'
import type { JointFlags, SessionType } from '../db/types'
import { jointShort } from '../lib/muscles'
import { useSettings } from '../db/hooks'
import { useSyncStatus } from '../sync/sync'
import { BAND_COLOR, recoveryBand } from '../lib/whoop'
import { cx } from './ui'

export const SESSION_LABEL: Record<SessionType, string> = {
  A1: 'Anterior · triceps first',
  A2: 'Anterior · delts first',
  P: 'Posterior',
}

export function TypeBadge({ type, className }: { type: SessionType; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex h-6 min-w-8 items-center justify-center rounded-md px-1.5 text-xs font-bold',
        type === 'P' ? 'bg-info/15 text-info' : 'bg-accent/15 text-accent',
        className,
      )}
    >
      {type}
    </span>
  )
}

const flagTone = (v: number) =>
  v >= 3 ? 'bg-danger/20 text-danger' : v === 2 ? 'bg-orange-400/20 text-orange-300' : v === 1 ? 'bg-warn/15 text-warn' : 'bg-surface-2 text-muted'

export const flagColor = (v: number | undefined) =>
  v == null ? '#a3e635' : v >= 3 ? '#f87171' : v === 2 ? '#fb923c' : v === 1 ? '#fbbf24' : '#a3e635'

/** Compact joint flag chips for the configured joints. Only shows flags that were recorded. */
export function JointChips({ joints, showZero = false }: { joints: JointFlags; showZero?: boolean }) {
  const defs = useSettings().joints
  const items = defs.filter((j) => joints[j.id] != null && (showZero || (joints[j.id] ?? 0) > 0))
  if (!items.length) return null
  return (
    <span className="inline-flex gap-1">
      {items.map((j) => (
        <span key={j.id} title={j.label} className={cx('rounded px-1 text-[11px] font-semibold tabular', flagTone(joints[j.id]!))}>
          {jointShort(j.label)} {joints[j.id]}
        </span>
      ))}
    </span>
  )
}

export const maxFlag = (j: JointFlags) => {
  const vals = Object.values(j).filter((v): v is number => v != null)
  return vals.length ? Math.max(...vals) : undefined
}

export function SyncDot() {
  const s = useSyncStatus()
  const map = {
    disabled: ['bg-muted/50', 'Local only'],
    'signed-out': ['bg-warn', 'Not signed in'],
    'account-mismatch': ['bg-danger', 'Account changed'],
    'sample-data': ['bg-muted/50', 'Sample data'],
    offline: ['bg-muted', 'Offline'],
    idle: [s.pending ? 'bg-warn' : 'bg-accent', s.pending ? `${s.pending} pending` : 'Synced'],
    syncing: ['bg-info animate-pulse', 'Syncing'],
    error: ['bg-danger', 'Sync error'],
  } as const
  const [color, label] = map[s.state]
  return (
    <Link to="/settings" className="flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-[11px] text-muted" aria-label={`Sync: ${label}`}>
      <span className={cx('h-2 w-2 rounded-full', color)} />
      {label}
    </Link>
  )
}

/** WHOOP recovery as text + band color (never color alone). */
export function RecoveryChip({ value, long }: { value: number | null | undefined; long?: boolean }) {
  const band = recoveryBand(value)
  if (!band) return null
  return (
    <span className="inline-flex items-center gap-1 rounded bg-surface-2 px-1.5 py-0.5 text-[11px] font-semibold tabular text-ink/90" title={`WHOOP recovery ${value}%`}>
      <span className="h-2 w-2 rounded-full" style={{ background: BAND_COLOR[band] }} />
      {long ? 'Recovery ' : 'R '}
      {Math.round(value!)}%
    </span>
  )
}
