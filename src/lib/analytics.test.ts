import { describe, expect, it } from 'vitest'
import type { Entry, Exercise, Session, SetLog } from '../db/types'
import { seedExercises } from '../db/seed'
import { consistency, effortInsights, jointAssociations, liftInsights, pearson, recentPRs, restByExercise, slope } from './analytics'

const S = (weight: number, reps: number, rir: number | null = null, at?: number): SetLog => ({ weight, reps, rir, done: true, at })
const exercises = new Map<string, Exercise>(seedExercises().map((e) => [e.id, e]))
let n = 0
const day = (d: number) => `2026-10-${String(d).padStart(2, '0')}`

function build(spec: { d: number; type: Session['type']; ex: string; sets: SetLog[]; deload?: boolean; shoulder?: number; compare?: Entry['compare'] }[]) {
  const sessions = new Map<string, Session>()
  const entries: Entry[] = []
  for (const x of spec) {
    const sid = `s-${x.d}-${x.type}`
    const startedAt = new Date(`${day(x.d)}T18:00:00`).getTime()
    if (!sessions.has(sid))
      sessions.set(sid, { id: sid, blockId: 'b', type: x.type, date: day(x.d), startedAt, endedAt: startedAt + 3600_000, status: 'done', deload: !!x.deload, joints: x.shoulder != null ? { shoulderL: x.shoulder } : {}, notes: '', updatedAt: 1, deleted: 0, dirty: 0 })
    entries.push({ id: `e${n++}`, sessionId: sid, exerciseId: x.ex, slotId: null, order: 0, sessionType: x.type, date: day(x.d), startedAt, compare: x.compare ?? 'day', setsMin: 2, setsMax: 3, optional: false, skipped: false, swappedFromId: null, swapKind: null, sets: x.sets, notes: '', updatedAt: 1, deleted: 0, dirty: 0 })
  }
  return { sessions, entries, exercises }
}

describe('math helpers', () => {
  it('slope and pearson', () => {
    expect(slope([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }])).toBe(2)
    expect(pearson([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1)
    expect(pearson([1, 2], [1, 2])).toBeNull()
  })
})

describe('lift insights', () => {
  it('classifies progressing, stalled and ready lifts per context', () => {
    const ctx = build([
      // Leg curl (P): progressing then stalls for 2 comparisons
      { d: 1, type: 'P', ex: 'ex-leg-curl', sets: [S(90, 12), S(90, 11)] },
      { d: 3, type: 'P', ex: 'ex-leg-curl', sets: [S(90, 13), S(90, 11)] },
      { d: 5, type: 'P', ex: 'ex-leg-curl', sets: [S(90, 13), S(90, 11)] },
      { d: 7, type: 'P', ex: 'ex-leg-curl', sets: [S(90, 12), S(90, 11)] },
      // JM press A1 variant: ready
      { d: 2, type: 'A1', ex: 'ex-jm-press', compare: 'variant', sets: [S(75, 9), S(75, 8)] },
      { d: 6, type: 'A1', ex: 'ex-jm-press', compare: 'variant', sets: [S(75, 10), S(75, 10)] },
      // JM press A2 variant: progressing; a deload in between is ignored
      { d: 4, type: 'A2', ex: 'ex-jm-press', compare: 'variant', sets: [S(70, 8)] },
      { d: 8, type: 'A2', ex: 'ex-jm-press', compare: 'variant', sets: [S(40, 5)], deload: true },
      { d: 9, type: 'A2', ex: 'ex-jm-press', compare: 'variant', sets: [S(70, 9)] },
    ])
    const ins = liftInsights(ctx)
    const get = (id: string, c: string) => ins.find((i) => i.exerciseId === id && i.context === c)!
    expect(get('ex-leg-curl', 'P').status).toBe('stalled')
    expect(get('ex-leg-curl', 'P').sessionsSinceBeat).toBe(2)
    expect(get('ex-jm-press', 'A1').status).toBe('ready')
    expect(get('ex-jm-press', 'A2')).toMatchObject({ status: 'progressing', sessions: 2 })
    expect(get('ex-jm-press', 'A2').ratePerWeek).toBeGreaterThan(0)
  })
})

describe('effort, joints, consistency', () => {
  it('summarizes RIR and rep-range fit', () => {
    const ctx = build([{ d: 10, type: 'A1', ex: 'ex-lateral', sets: [S(20, 22, 4), S(20, 18, 3), S(20, 8, null)] }])
    const [r] = effortInsights(ctx, '2026-10-01')
    expect(r).toMatchObject({ sets: 3, rirLogged: 2, avgRir: 3.5, above: 1, within: 1, below: 1 })
  })

  it('associates joint flags with exercises within the same day type', () => {
    const spec = []
    for (let d = 1; d <= 6; d++) spec.push({ d, type: 'A1' as const, ex: 'ex-pec-fly', sets: [S(90, 12)], shoulder: 2 })
    for (let d = 11; d <= 16; d++) spec.push({ d, type: 'A1' as const, ex: 'ex-chest-press', sets: [S(120, 8)], shoulder: 0 })
    const assoc = jointAssociations(build(spec), 'shoulderL')
    expect(assoc[0]).toMatchObject({ exerciseId: 'ex-pec-fly', withAvg: 2, withoutAvg: 0, diff: 2 })
  })

  it('computes consistency, rest and PRs', () => {
    const t0 = new Date('2026-10-20T18:00:00').getTime()
    const ctx = build([
      { d: 13, type: 'A1', ex: 'ex-jm-press', sets: [S(75, 8)] },
      { d: 20, type: 'A1', ex: 'ex-jm-press', sets: [S(80, 8, null, t0), S(80, 8, null, t0 + 120_000), S(80, 7, null, t0 + 300_000)] },
    ])
    const c = consistency([...ctx.sessions.values()], '2026-10-22', 1, 4)
    expect(c.perWeek.map((w) => w.count)).toEqual([0, 0, 1, 1])
    expect(c.avgDuration).toBe(60)
    expect(c.longestGap).toBe(7)
    expect(restByExercise(ctx, '2026-10-01')[0]).toMatchObject({ exerciseId: 'ex-jm-press', median: 180, samples: 2 })
    expect(recentPRs(ctx, '2026-10-15')[0]).toMatchObject({ exerciseId: 'ex-jm-press', set: '80×8' })
  })
})

describe('recovery vs performance', () => {
  it('splits progression rate by recovery band', async () => {
    const { recoveryVsPerformance } = await import('./analytics')
    const ctx = build([
      { d: 1, type: 'P', ex: 'ex-leg-curl', sets: [S(90, 12)] },
      { d: 3, type: 'P', ex: 'ex-leg-curl', sets: [S(90, 13)], shoulder: 0 }, // green, progressed
      { d: 5, type: 'P', ex: 'ex-leg-curl', sets: [S(90, 12)], shoulder: 2 }, // red, regressed
    ])
    const metrics = new Map([
      [day(3), { recovery: 80 }],
      [day(5), { recovery: 20 }],
    ])
    const r = recoveryVsPerformance(ctx, metrics)
    expect(r.find((b) => b.band === 'green')).toMatchObject({ lifts: 1, progressRate: 100, avgJointFlag: 0 })
    expect(r.find((b) => b.band === 'red')).toMatchObject({ lifts: 1, progressRate: 0, avgJointFlag: 2 })
    expect(r.find((b) => b.band === 'yellow')?.progressRate).toBeNull()
  })
})

describe('session summary', () => {
  it('counts progressed lifts, new loads and PRs vs the same context', async () => {
    const { sessionSummary } = await import('./analytics')
    const ctx = build([
      { d: 1, type: 'A1', ex: 'ex-jm-press', compare: 'variant', sets: [S(75, 10), S(75, 10)] },
      { d: 1, type: 'A1', ex: 'ex-pec-fly', sets: [S(90, 12), S(90, 11)] },
      { d: 3, type: 'A2', ex: 'ex-jm-press', compare: 'variant', sets: [S(85, 6)] }, // other context, bigger e1RM
      { d: 5, type: 'A1', ex: 'ex-jm-press', compare: 'variant', sets: [S(80, 7), S(80, 6)] },
      { d: 5, type: 'A1', ex: 'ex-pec-fly', sets: [S(90, 13), S(90, 11)] },
    ])
    const sum = sessionSummary('s-5-A1', ctx)!
    expect(sum).toMatchObject({ sets: 4, lifts: 2, comparable: 2, newLoads: ['Smith machine JM press'], progressed: ['Machine pec fly'] })
    // JM press e1RM 80×7 (98.7) beats 75×10 (100)? No — and A2 85×6 (102) is higher, so no PR.
    expect(sum.prs).toEqual(['Machine pec fly'])
  })
})
