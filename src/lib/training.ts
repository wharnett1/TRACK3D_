// Pure training logic: rotation, progression, metrics, volume, deload.
// Kept free of React/Dexie so it can be unit tested directly.

import type {
  Block,
  CompareMode,
  DayType,
  Entry,
  Exercise,
  JointDef,
  Muscle,
  MuscleTiers,
  Session,
  SessionType,
  SetLog,
  Tier,
} from '../db/types'
import { addDaysISO, daysBetween, weekNumberSince, weekStartISO } from './dates'
import { MUSCLES, tierOf, tiersInUse } from './muscles'

// ---------------------------------------------------------------- rotation

export const dayTypeOf = (t: SessionType): DayType => (t === 'P' ? 'P' : 'A')

/**
 * Rotation is A1, P, rest, A2, P, rest. Sessions are tracked by order, not
 * weekday. `history` is done sessions, newest first.
 */
export function suggestNextType(history: Pick<Session, 'type' | 'date'>[], today: string) {
  const last = history[0]
  if (!last) return { type: 'A1' as SessionType, restDue: false }
  if (last.type !== 'P') return { type: 'P' as SessionType, restDue: false }
  const lastA = history.find((s) => s.type !== 'P')
  const type: SessionType = lastA?.type === 'A1' ? 'A2' : 'A1'
  // Rest follows each P. If the P was today or yesterday, today is the rest day.
  return { type, restDue: daysBetween(last.date, today) <= 1 }
}

// ---------------------------------------------------------------- comparison

export function contextMatches(prev: SessionType, cur: SessionType, mode: CompareMode): boolean {
  if (mode === 'any') return true
  return mode === 'variant' ? prev === cur : dayTypeOf(prev) === dayTypeOf(cur)
}

/** Grouping key for a comparison context: 'all', 'A1' / 'A2', or 'A' / 'P'. */
export const contextOf = (mode: CompareMode, type: SessionType): string =>
  mode === 'any' ? 'all' : mode === 'variant' ? type : dayTypeOf(type)

export const workingSets = (sets: SetLog[]) =>
  sets.filter((s) => s.done && s.reps != null && s.weight != null) as (SetLog & {
    weight: number
    reps: number
  })[]

/**
 * Most recent earlier entry of the same exercise in a matching context.
 * Deload sessions and entries without working sets are ignored.
 */
export function findPrevEntry(
  candidates: Entry[],
  sessions: Map<string, Pick<Session, 'deload' | 'deleted'>>,
  cur: { exerciseId: string; sessionId: string; sessionType: SessionType; compare: CompareMode; startedAt: number },
): Entry | null {
  let best: Entry | null = null
  for (const e of candidates) {
    if (e.deleted || e.skipped) continue
    if (e.exerciseId !== cur.exerciseId || e.sessionId === cur.sessionId) continue
    if (e.startedAt >= cur.startedAt) continue
    const s = sessions.get(e.sessionId)
    if (!s || s.deleted || s.deload) continue
    if (!contextMatches(e.sessionType, cur.sessionType, cur.compare)) continue
    if (!workingSets(e.sets).length) continue
    if (!best || e.startedAt > best.startedAt) best = e
  }
  return best
}

// ---------------------------------------------------------------- progression

export type Target =
  | { kind: 'first' }
  | { kind: 'increase'; from: number; to: number }
  | {
      kind: 'beat'
      /** Heaviest working weight last time. */
      weight: number
      /** Every set was under the rep range. */
      belowRange: boolean
      /** Number of sets under the rep range. */
      underRange: number
      /** Last time used more than one weight (e.g. 35x6, 35x6, 30x10). */
      mixed: boolean
    }

const round = (n: number) => Math.round(n * 100) / 100

/** Double progression: all working sets at the top of the range -> add load. */
export function computeTarget(
  ex: Pick<Exercise, 'repMin' | 'repMax' | 'increment'>,
  prevSets: SetLog[] | null | undefined,
): Target {
  const ws = workingSets(prevSets ?? [])
  if (!ws.length) return { kind: 'first' }
  const top = Math.max(...ws.map((s) => s.weight))
  if (ws.every((s) => s.reps >= ex.repMax)) return { kind: 'increase', from: top, to: round(top + ex.increment) }
  const under = ws.filter((s) => s.reps < ex.repMin).length
  return {
    kind: 'beat',
    weight: top,
    belowRange: under === ws.length,
    underRange: under,
    mixed: new Set(ws.map((s) => s.weight)).size > 1,
  }
}

/** Starting values for set `i` in the logger. */
export function suggestSet(
  target: Target,
  prevSets: SetLog[] | null | undefined,
  i: number,
  ex: Pick<Exercise, 'repMin'>,
): { weight: number | null; reps: number | null } {
  const ws = workingSets(prevSets ?? [])
  const p = ws[i] ?? ws[ws.length - 1]
  if (target.kind === 'increase') return { weight: target.to, reps: ex.repMin }
  if (target.kind === 'beat') return { weight: p?.weight ?? target.weight, reps: p?.reps ?? ex.repMin }
  return { weight: null, reps: ex.repMin }
}

type WorkingSet = SetLog & { weight: number; reps: number }

const byWeight = (sets: WorkingSet[]) => {
  const m = new Map<number, WorkingSet[]>()
  for (const s of sets) m.set(s.weight, [...(m.get(s.weight) ?? []), s])
  return m
}

/**
 * True if `cur` beat `prev` on at least one set. Sets are compared at the same
 * weight (1st set at 35 vs last time's 1st set at 35, and so on), so mixing
 * loads in a session (35x6, 35x6, 30x10) still compares like with like:
 * - more reps at a weight used last time, or
 * - a heavier weight than one used last time, for at least as many reps, or
 * - an extra set, at last time's top weight or heavier.
 */
export function didBeat(prevSets: SetLog[], curSets: SetLog[]): boolean {
  const p = workingSets(prevSets)
  const c = workingSets(curSets)
  if (!p.length || !c.length) return false
  const pw = byWeight(p)
  for (const [w, list] of byWeight(c)) {
    const before = pw.get(w)
    if (before) {
      for (let i = 0; i < Math.min(before.length, list.length); i++) if (list[i].reps > before[i].reps) return true
    } else if (p.some((q) => w > q.weight && list.some((s) => s.reps >= q.reps))) return true
  }
  const pTop = Math.max(...p.map((s) => s.weight))
  return c.length > p.length && c.filter((s) => s.weight >= pTop).length > p.filter((s) => s.weight === pTop).length
}

/**
 * The set from last time that set `index` should be measured against: the
 * matching set at the same weight if there is one, otherwise the set in the
 * same position.
 */
export function comparableSet(
  prevSets: SetLog[] | null | undefined,
  curSets: SetLog[],
  index: number,
  weight: number | null,
): WorkingSet | undefined {
  const p = workingSets(prevSets ?? [])
  if (!p.length) return undefined
  if (weight != null) {
    const same = p.filter((s) => s.weight === weight)
    const k = curSets.slice(0, index).filter((s) => s.done && s.weight === weight).length
    if (same.length) return same[Math.min(k, same.length - 1)]
  }
  return p[index] ?? p[p.length - 1]
}

export interface RepRecord {
  weight: number
  reps: number
  date: string
  entryId: string
  sessions: number
}

/** Best reps ever done at each weight (deloads excluded by the caller), heaviest first. */
export function repRecords(entries: Pick<Entry, 'id' | 'date' | 'sets'>[]): RepRecord[] {
  const best = new Map<number, RepRecord>()
  for (const e of entries) {
    const seen = new Set<number>()
    for (const s of workingSets(e.sets)) {
      const cur = best.get(s.weight)
      if (!seen.has(s.weight)) {
        seen.add(s.weight)
        if (cur) cur.sessions++
      }
      if (!cur) best.set(s.weight, { weight: s.weight, reps: s.reps, date: e.date, entryId: e.id, sessions: 1 })
      else if (s.reps > cur.reps) Object.assign(cur, { reps: s.reps, date: e.date, entryId: e.id })
    }
  }
  return [...best.values()].sort((a, b) => b.weight - a.weight)
}

// ---------------------------------------------------------------- metrics

/** Epley estimate. Unreliable above ~12 reps; treat high-rep e1RM as a trend line only. */
export const e1rm = (w: number, r: number) => (r <= 1 ? w : w * (1 + r / 30))

export function entryMetrics(sets: SetLog[]) {
  const ws = workingSets(sets)
  if (!ws.length) return null
  const top = ws.reduce((a, b) => (b.weight > a.weight || (b.weight === a.weight && b.reps > a.reps) ? b : a))
  return {
    topWeight: top.weight,
    topReps: top.reps,
    e1rm: round(Math.max(...ws.map((s) => e1rm(s.weight, s.reps)))),
    volume: round(ws.reduce((sum, s) => sum + s.weight * s.reps, 0)),
    sets: ws.length,
  }
}

// ---------------------------------------------------------------- volume

/** Sets that count toward volume: done, with reps logged (weight may be 0 for bodyweight). */
export const countedSets = (sets: SetLog[]) => sets.filter((s) => s.done && s.reps != null).length

export type MuscleSets = Record<Muscle, number>

export const emptyMuscleSets = (): MuscleSets =>
  Object.fromEntries(MUSCLES.map((m) => [m.key, 0])) as MuscleSets

/** 1 set per primary muscle, 0.5 per secondary. Warm-ups excluded. */
export function addEntryVolume(acc: MuscleSets, entry: Entry, ex: Exercise | undefined) {
  if (!ex || ex.warmup || entry.deleted || entry.skipped) return acc
  const n = countedSets(entry.sets)
  if (!n) return acc
  for (const m of ex.primary) acc[m] += n
  for (const m of ex.secondary) if (!ex.primary.includes(m)) acc[m] += n * 0.5
  return acc
}

export function weeklyVolume(
  entries: Entry[],
  exercises: Map<string, Exercise>,
  weekStartsOn: 0 | 1,
): Map<string, MuscleSets> {
  const byWeek = new Map<string, MuscleSets>()
  for (const e of entries) {
    if (e.deleted) continue
    const wk = weekStartISO(e.date, weekStartsOn)
    const acc = byWeek.get(wk) ?? emptyMuscleSets()
    addEntryVolume(acc, e, exercises.get(e.exerciseId))
    byWeek.set(wk, acc)
  }
  return byWeek
}

/**
 * Average sets per muscle within each tier, for the "do higher tiers really
 * get more volume?" check. `used` lists the tiers that have muscles; with fewer
 * than two the check doesn't apply and `ordered` is trivially true.
 */
export function tierAverages(v: MuscleSets, tiers: MuscleTiers) {
  const sums: Record<Tier, { total: number; n: number }> = {
    1: { total: 0, n: 0 },
    2: { total: 0, n: 0 },
    3: { total: 0, n: 0 },
  }
  for (const m of MUSCLES) {
    const t = tierOf(m.key, tiers)
    if (!t) continue
    sums[t].total += v[m.key]
    sums[t].n += 1
  }
  const avg = (t: Tier) => (sums[t].n ? round(sums[t].total / sums[t].n) : 0)
  const a = { 1: avg(1), 2: avg(2), 3: avg(3) }
  const used = tiersInUse(tiers).filter((t) => sums[t].n > 0)
  const ordered = used.every((t, i) => i === 0 || a[used[i - 1]] >= a[t])
  return { ...a, used, ordered }
}

// ---------------------------------------------------------------- blocks & deload

/** "Shoulder", "Shoulder and Knee", "Shoulder, Knee and Lower back". */
export const joinNames = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

export function currentBlock(blocks: Block[]): Block | undefined {
  return blocks.filter((b) => !b.deleted).sort((a, b) => b.number - a.number)[0]
}

export function deloadStatus(
  block: Pick<Block, 'startDate'>,
  sessions: Pick<Session, 'date' | 'deload' | 'deleted' | 'status' | 'joints'>[],
  today: string,
  deloadUntil: string | null,
  weekStartsOn: 0 | 1 = 1,
  joints: JointDef[] = [],
) {
  const done = sessions.filter((s) => !s.deleted && s.status === 'done')
  const active = !!deloadUntil && today <= deloadUntil
  const lastDeload = done
    .filter((s) => s.deload)
    .map((s) => s.date)
    .sort()
    .at(-1)
  // Count training weeks from the week *after* the last deload (the deload week itself isn't week 1).
  const anchor = lastDeload && lastDeload >= block.startDate ? addDaysISO(lastDeload, 7) : block.startDate
  const weeksSince = weekNumberSince(anchor, today, weekStartsOn)
  const hasDeload = !!lastDeload && lastDeload >= block.startDate
  // Early warning: a configured joint flagged >= 2 in at least 2 of the last 3 sessions.
  const recent = [...done].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 3)
  const flaggedJoints = active ? [] : joints.filter((j) => recent.filter((s) => (s.joints[j.id] ?? 0) >= 2).length >= 2)
  return {
    active,
    weeksSince,
    hasDeload,
    due: !active && weeksSince >= 6,
    overdue: !active && weeksSince >= 8,
    /** Joints behind the early warning, in configured order (empty = no warning). */
    flaggedJoints,
    jointWarning: flaggedJoints.length > 0,
  }
}
