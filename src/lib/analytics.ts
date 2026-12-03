// Advanced analytics over logged history. Pure functions, unit tested.

import type { DailyMetric, Entry, Exercise, JointId, Session, SetLog } from '../db/types'
import { addDaysISO, daysBetween, weekStartISO } from './dates'
import { MUSCLES } from './muscles'
import { contextOf, dayTypeOf, didBeat, entryMetrics, workingSets } from './training'

const DAY = 86_400_000
const round1 = (n: number) => Math.round(n * 10) / 10

export type LiftStatus = 'ready' | 'progressing' | 'stalled' | 'new'

export interface LiftInsight {
  exerciseId: string
  name: string
  context: string // 'all' | 'A1' | 'A2' | 'A' | 'P'
  sessions: number
  status: LiftStatus
  /** e1RM change per week as % of the first value in the window (least squares). */
  ratePerWeek: number | null
  sessionsSinceBeat: number
  lastDate: string
  first: { weight: number; reps: number }
  last: { weight: number; reps: number }
}

interface Ctx {
  entries: Entry[]
  sessions: Map<string, Pick<Session, 'deload' | 'deleted' | 'status' | 'joints' | 'date' | 'type' | 'startedAt' | 'endedAt'>>
  exercises: Map<string, Exercise>
}

const contextKey = (e: Entry) => contextOf(e.compare, e.sessionType)

/** Live, non-deload entries with working sets, oldest first. */
function trainingEntries({ entries, sessions, exercises }: Ctx) {
  return entries
    .filter((e) => {
      const s = sessions.get(e.sessionId)
      const ex = exercises.get(e.exerciseId)
      return !e.deleted && !e.skipped && s && !s.deleted && !s.deload && ex && !ex.warmup && workingSets(e.sets).length > 0
    })
    .sort((a, b) => a.startedAt - b.startedAt)
}

/** Least-squares slope of y over x. */
export function slope(points: { x: number; y: number }[]): number | null {
  if (points.length < 2) return null
  const n = points.length
  const mx = points.reduce((a, p) => a + p.x, 0) / n
  const my = points.reduce((a, p) => a + p.y, 0) / n
  let num = 0
  let den = 0
  for (const p of points) {
    num += (p.x - mx) * (p.y - my)
    den += (p.x - mx) ** 2
  }
  return den === 0 ? null : num / den
}

export function pearson(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length)
  if (n < 3) return null
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my)
    sxx += (xs[i] - mx) ** 2
    syy += (ys[i] - my) ** 2
  }
  return sxx === 0 || syy === 0 ? null : sxy / Math.sqrt(sxx * syy)
}

const progressed = (prev: SetLog[], cur: SetLog[]) => {
  const p = entryMetrics(prev)
  const c = entryMetrics(cur)
  if (!p || !c) return false
  return c.topWeight > p.topWeight || didBeat(prev, cur)
}

/**
 * Status of each lift in each comparison context.
 * - ready: every set hit the top of the range last time
 * - stalled: the last 2 comparisons (3 sessions) didn't beat the session before
 * - progressing: otherwise, with history
 */
export function liftInsights(ctx: Ctx, opts: { sinceMs?: number } = {}): LiftInsight[] {
  const series = new Map<string, Entry[]>()
  for (const e of trainingEntries(ctx)) {
    const k = `${e.exerciseId}|${contextKey(e)}`
    series.set(k, [...(series.get(k) ?? []), e])
  }
  const out: LiftInsight[] = []
  for (const [k, list] of series) {
    const [exerciseId, context] = k.split('|')
    const ex = ctx.exercises.get(exerciseId)!
    const last = list[list.length - 1]
    const lastWs = workingSets(last.sets)
    let sinceBeat = 0
    for (let i = list.length - 1; i > 0; i--) {
      if (progressed(list[i - 1].sets, list[i].sets)) break
      sinceBeat++
    }
    const ready = lastWs.every((s) => s.reps >= ex.repMax)
    const status: LiftStatus = list.length < 2 ? (ready ? 'ready' : 'new') : ready ? 'ready' : sinceBeat >= 2 ? 'stalled' : 'progressing'
    const windowed = list.filter((e) => e.startedAt >= (opts.sinceMs ?? 0))
    const pts = windowed.map((e) => ({ x: e.startedAt / (7 * DAY), y: entryMetrics(e.sets)!.e1rm }))
    const s = slope(pts)
    const base = pts[0]?.y
    const fm = entryMetrics(list[0].sets)!
    const lm = entryMetrics(last.sets)!
    out.push({
      exerciseId,
      name: ex.name,
      context,
      sessions: list.length,
      status,
      ratePerWeek: s != null && base ? round1((s / base) * 100) : null,
      sessionsSinceBeat: sinceBeat,
      lastDate: last.date,
      first: { weight: fm.topWeight, reps: fm.topReps },
      last: { weight: lm.topWeight, reps: lm.topReps },
    })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.context.localeCompare(b.context))
}

// ---------------------------------------------------------------- effort & rep-range fit

export interface EffortInsight {
  exerciseId: string
  name: string
  sets: number
  rirLogged: number
  avgRir: number | null
  below: number
  within: number
  above: number
}

/** Per-exercise RIR and rep-range fit over entries since `sinceISO`. */
export function effortInsights(ctx: Ctx, sinceISO: string): EffortInsight[] {
  const by = new Map<string, EffortInsight & { rirSum: number }>()
  for (const e of trainingEntries(ctx)) {
    if (e.date < sinceISO) continue
    const ex = ctx.exercises.get(e.exerciseId)!
    const cur = by.get(e.exerciseId) ?? { exerciseId: e.exerciseId, name: ex.name, sets: 0, rirLogged: 0, avgRir: null, below: 0, within: 0, above: 0, rirSum: 0 }
    for (const s of workingSets(e.sets)) {
      cur.sets++
      if (s.rir != null) {
        cur.rirLogged++
        cur.rirSum += s.rir
      }
      if (s.reps < ex.repMin) cur.below++
      else if (s.reps > ex.repMax) cur.above++
      else cur.within++
    }
    by.set(e.exerciseId, cur)
  }
  return [...by.values()].map(({ rirSum, ...r }) => ({ ...r, avgRir: r.rirLogged ? round1(rirSum / r.rirLogged) : null }))
}

// ---------------------------------------------------------------- joints

export interface JointAssociation {
  joint: JointId
  exerciseId: string
  name: string
  withAvg: number
  withoutAvg: number
  withN: number
  withoutN: number
  diff: number
}

/**
 * For each joint, compare the average flag in sessions that included an exercise
 * vs same-day-type sessions that didn't. An association, not a cause.
 */
export function jointAssociations(ctx: Ctx, joint: JointId, minN = 3): JointAssociation[] {
  const flagged = [...ctx.sessions.entries()].filter(([, s]) => !s.deleted && !s.deload && s.status === 'done' && s.joints[joint] != null)
  if (flagged.length < minN * 2) return []
  const exBySession = new Map<string, Set<string>>()
  for (const e of trainingEntries(ctx)) {
    const set = exBySession.get(e.sessionId) ?? new Set()
    set.add(e.exerciseId)
    exBySession.set(e.sessionId, set)
  }
  const exerciseIds = new Set([...exBySession.values()].flatMap((s) => [...s]))
  const out: JointAssociation[] = []
  for (const exId of exerciseIds) {
    const ex = ctx.exercises.get(exId)!
    const withV: number[] = []
    const withoutV: number[] = []
    const dayTypes = new Set(flagged.filter(([id]) => exBySession.get(id)?.has(exId)).map(([, s]) => dayTypeOf(s.type)))
    for (const [id, s] of flagged) {
      if (!dayTypes.has(dayTypeOf(s.type))) continue
      ;(exBySession.get(id)?.has(exId) ? withV : withoutV).push(s.joints[joint]!)
    }
    if (withV.length < minN || withoutV.length < minN) continue
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
    const w = avg(withV)
    const wo = avg(withoutV)
    out.push({ joint, exerciseId: exId, name: ex.name, withAvg: round1(w), withoutAvg: round1(wo), withN: withV.length, withoutN: withoutV.length, diff: round1(w - wo) })
  }
  return out.sort((a, b) => b.diff - a.diff)
}

// ---------------------------------------------------------------- consistency, rest, PRs

export function consistency(sessions: Pick<Session, 'date' | 'deleted' | 'status' | 'startedAt' | 'endedAt'>[], today: string, weekStartsOn: 0 | 1, weeks = 8) {
  const done = sessions.filter((s) => !s.deleted && s.status === 'done')
  const thisWeek = weekStartISO(today, weekStartsOn)
  const perWeek = Array.from({ length: weeks }, (_, i) => {
    const wk = addDaysISO(thisWeek, -7 * (weeks - 1 - i))
    return { week: wk, count: done.filter((s) => weekStartISO(s.date, weekStartsOn) === wk).length }
  })
  const durations = done.filter((s) => s.endedAt && s.endedAt > s.startedAt).map((s) => (s.endedAt! - s.startedAt) / 60000)
  const sorted = [...done].sort((a, b) => (a.date < b.date ? -1 : 1))
  const gaps = sorted.slice(1).map((s, i) => daysBetween(sorted[i].date, s.date))
  const completeWeeks = perWeek.slice(0, -1)
  return {
    perWeek,
    avgPerWeek: completeWeeks.length ? round1(completeWeeks.reduce((a, w) => a + w.count, 0) / completeWeeks.length) : 0,
    avgDuration: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
    longestGap: gaps.length ? Math.max(...gaps) : null,
  }
}

/** Median rest (seconds) between consecutive logged sets of the same exercise, from set timestamps. */
export function restByExercise(ctx: Ctx, sinceISO: string) {
  const gaps = new Map<string, number[]>()
  for (const e of trainingEntries(ctx)) {
    if (e.date < sinceISO) continue
    const ts = e.sets.filter((s) => s.done && s.at).map((s) => s.at!).sort((a, b) => a - b)
    for (let i = 1; i < ts.length; i++) {
      const g = (ts[i] - ts[i - 1]) / 1000
      if (g > 10 && g < 900) gaps.set(e.exerciseId, [...(gaps.get(e.exerciseId) ?? []), g])
    }
  }
  return [...gaps.entries()]
    .map(([id, g]) => {
      const s = [...g].sort((a, b) => a - b)
      return { exerciseId: id, name: ctx.exercises.get(id)!.name, median: Math.round(s[Math.floor(s.length / 2)]), samples: s.length }
    })
    .sort((a, b) => a.median - b.median)
}

export function recentPRs(ctx: Ctx, sinceISO: string) {
  const best = new Map<string, number>()
  const prs: { exerciseId: string; name: string; date: string; e1rm: number; prev: number; set: string }[] = []
  for (const e of trainingEntries(ctx)) {
    const m = entryMetrics(e.sets)!
    const b = best.get(e.exerciseId)
    if (b != null && m.e1rm > b && e.date >= sinceISO)
      prs.push({ exerciseId: e.exerciseId, name: ctx.exercises.get(e.exerciseId)!.name, date: e.date, e1rm: m.e1rm, prev: b, set: `${m.topWeight}×${m.topReps}` })
    best.set(e.exerciseId, Math.max(b ?? 0, m.e1rm))
  }
  // Latest PR per exercise, newest first.
  const seen = new Set<string>()
  return prs.reverse().filter((p) => !seen.has(p.exerciseId) && seen.add(p.exerciseId))
}

export const TIER1_MUSCLES = MUSCLES.filter((m) => m.group === 'Arms' || m.group === 'Delts').map((m) => m.key)

// ---------------------------------------------------------------- recovery (WHOOP)

export type Band = 'green' | 'yellow' | 'red'
const bandOf = (r: number): Band => (r >= 67 ? 'green' : r >= 34 ? 'yellow' : 'red')

/**
 * For sessions on days with a recovery score: share of comparable lifts that
 * progressed (beat last time or added load), and average joint flag, per band.
 */
export function recoveryVsPerformance(ctx: Ctx, metrics: Map<string, Pick<DailyMetric, 'recovery'>>) {
  const series = new Map<string, Entry[]>()
  for (const e of trainingEntries(ctx)) {
    const k = `${e.exerciseId}|${contextKey(e)}`
    series.set(k, [...(series.get(k) ?? []), e])
  }
  const acc: Record<Band, { lifts: number; progressed: number; sessions: Set<string>; flags: number[] }> = {
    green: { lifts: 0, progressed: 0, sessions: new Set(), flags: [] },
    yellow: { lifts: 0, progressed: 0, sessions: new Set(), flags: [] },
    red: { lifts: 0, progressed: 0, sessions: new Set(), flags: [] },
  }
  for (const list of series.values()) {
    for (let i = 1; i < list.length; i++) {
      const r = metrics.get(list[i].date)?.recovery
      if (r == null) continue
      const b = acc[bandOf(r)]
      b.lifts++
      if (progressed(list[i - 1].sets, list[i].sets)) b.progressed++
      b.sessions.add(list[i].sessionId)
    }
  }
  for (const [id, s] of ctx.sessions) {
    const r = metrics.get(s.date)?.recovery
    if (r == null || s.deleted || s.status !== 'done') continue
    const vals = Object.values(s.joints).filter((v): v is number => v != null)
    if (vals.length) acc[bandOf(r)].flags.push(Math.max(...vals))
    void id
  }
  return (['green', 'yellow', 'red'] as Band[]).map((band) => ({
    band,
    sessions: acc[band].sessions.size,
    lifts: acc[band].lifts,
    progressRate: acc[band].lifts ? Math.round((acc[band].progressed / acc[band].lifts) * 100) : null,
    avgJointFlag: acc[band].flags.length ? round1(acc[band].flags.reduce((a, b) => a + b, 0) / acc[band].flags.length) : null,
  }))
}

// ---------------------------------------------------------------- session summary

export interface SessionSummary {
  sets: number
  lifts: number
  comparable: number
  progressed: string[]
  newLoads: string[]
  prs: string[]
  minutes: number | null
}

/** What changed in one session vs each lift's previous comparable session. */
export function sessionSummary(sessionId: string, ctx: Ctx): SessionSummary | null {
  const s = ctx.sessions.get(sessionId)
  if (!s) return null
  const all = trainingEntries(ctx)
  const mine = ctx.entries.filter((e) => e.sessionId === sessionId && !e.deleted && !e.skipped && workingSets(e.sets).length && !ctx.exercises.get(e.exerciseId)?.warmup)
  const out: SessionSummary = { sets: 0, lifts: mine.length, comparable: 0, progressed: [], newLoads: [], prs: [], minutes: s.endedAt ? Math.round((s.endedAt - s.startedAt) / 60000) : null }
  for (const e of mine) {
    const ex = ctx.exercises.get(e.exerciseId)!
    out.sets += workingSets(e.sets).length
    if (s.deload) continue
    const earlier = all.filter((x) => x.exerciseId === e.exerciseId && x.startedAt < e.startedAt)
    const prev = earlier.filter((x) => contextKey(x) === contextKey(e)).at(-1)
    const m = entryMetrics(e.sets)!
    if (prev) {
      out.comparable++
      const pm = entryMetrics(prev.sets)!
      if (m.topWeight > pm.topWeight) out.newLoads.push(ex.name)
      else if (didBeat(prev.sets, e.sets)) out.progressed.push(ex.name)
    }
    const best = Math.max(0, ...earlier.map((x) => entryMetrics(x.sets)!.e1rm))
    if (earlier.length && m.e1rm > best) out.prs.push(ex.name)
  }
  return out
}
