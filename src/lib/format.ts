import type { SetLog, Unit } from '../db/types'

const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ''))

export function fmtWeight(w: number | null | undefined, unit: Unit): string {
  if (w == null) return '—'
  if (unit === 'plate') return `#${num(w)}`
  if (w === 0) return 'BW'
  return `${num(w)} ${unit}`
}

/** Compact "60×10" (weight unit omitted), with optional "@2" RIR. */
export function fmtSet(s: Pick<SetLog, 'weight' | 'reps' | 'rir'>, unit: Unit, withRir = false): string {
  const w = s.weight == null ? '—' : unit === 'plate' ? `#${num(s.weight)}` : s.weight === 0 ? 'BW' : num(s.weight)
  const r = s.reps == null ? '—' : String(s.reps)
  return `${w}×${r}${withRir && s.rir != null ? ` @${s.rir}` : ''}`
}

export const unitLabel = (u: Unit) => (u === 'plate' ? 'plate #' : u)

export { num as fmtNum }
