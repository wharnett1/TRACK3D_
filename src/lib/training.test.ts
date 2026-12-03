import { describe, expect, it } from 'vitest'
import type { Entry, Exercise, Session, SetLog } from '../db/types'
import {
  comparableSet,
  computeTarget,
  deloadStatus,
  didBeat,
  emptyMuscleSets,
  entryMetrics,
  findPrevEntry,
  repRecords,
  suggestNextType,
  suggestSet,
  joinNames,
  tierAverages,
  weeklyVolume,
} from './training'
import { seedExercises } from '../db/seed'
import { LEGACY_TIERS, SINGLE_TIER } from './settings'

const S = (weight: number, reps: number, done = true): SetLog => ({ weight, reps, rir: null, done })
const ex = { repMin: 6, repMax: 10, increment: 5 }

describe('rotation', () => {
  it('starts with A1', () => {
    expect(suggestNextType([], '2026-11-06').type).toBe('A1')
  })
  it('follows A1, P, A2, P, A1', () => {
    expect(suggestNextType([{ type: 'A1', date: '2026-11-01' }], '2026-11-02').type).toBe('P')
    const afterP1 = suggestNextType(
      [
        { type: 'P', date: '2026-11-02' },
        { type: 'A1', date: '2026-11-01' },
      ],
      '2026-11-03',
    )
    expect(afterP1).toEqual({ type: 'A2', restDue: true })
    expect(suggestNextType([{ type: 'A2', date: '2026-11-04' }, { type: 'P', date: '2026-11-02' }], '2026-11-05').type).toBe('P')
    const afterP2 = suggestNextType(
      [
        { type: 'P', date: '2026-11-05' },
        { type: 'A2', date: '2026-11-04' },
      ],
      '2026-11-09',
    )
    expect(afterP2).toEqual({ type: 'A1', restDue: false })
  })
})

describe('double progression', () => {
  it('flags increase when every working set hits the top of the range', () => {
    expect(computeTarget(ex, [S(60, 10), S(60, 10), S(60, 11)])).toEqual({ kind: 'increase', from: 60, to: 65 })
  })
  it('otherwise targets beating last time at the same weight', () => {
    expect(computeTarget(ex, [S(60, 10), S(60, 9), S(60, 8)])).toEqual({ kind: 'beat', weight: 60, belowRange: false, underRange: 0, mixed: false })
  })
  it('ignores sets that were not completed', () => {
    expect(computeTarget(ex, [S(60, 10), S(60, 10), S(60, 4, false)]).kind).toBe('increase')
  })
  it('handles variable set counts and no history', () => {
    expect(computeTarget(ex, [S(60, 10), S(60, 10)]).kind).toBe('increase')
    expect(computeTarget(ex, []).kind).toBe('first')
    expect(computeTarget(ex, null).kind).toBe('first')
  })
  it('notes when all sets were below range', () => {
    expect(computeTarget(ex, [S(80, 5), S(80, 4)])).toEqual({ kind: 'beat', weight: 80, belowRange: true, underRange: 2, mixed: false })
  })
  it('flags mixed loads and sets under the range', () => {
    const lat = { repMin: 10, repMax: 20, increment: 2.5 }
    expect(computeTarget(lat, [S(35, 6), S(35, 6), S(30, 10)])).toEqual({ kind: 'beat', weight: 35, belowRange: false, underRange: 2, mixed: true })
  })
  it('suggests set values', () => {
    const prev = [S(60, 10), S(60, 9), S(60, 8)]
    expect(suggestSet(computeTarget(ex, prev), prev, 1, ex)).toEqual({ weight: 60, reps: 9 })
    expect(suggestSet(computeTarget(ex, prev), prev, 3, ex)).toEqual({ weight: 60, reps: 8 })
    const top = [S(60, 10), S(60, 10)]
    expect(suggestSet(computeTarget(ex, top), top, 0, ex)).toEqual({ weight: 65, reps: 6 })
  })
  it('detects beating last time', () => {
    expect(didBeat([S(60, 10), S(60, 9)], [S(60, 10), S(60, 10)])).toBe(true)
    expect(didBeat([S(60, 10), S(60, 9)], [S(60, 10), S(60, 9)])).toBe(false)
    expect(didBeat([S(60, 10)], [S(65, 10)])).toBe(true)
  })
  it('compares mixed loads weight by weight, in any order', () => {
    const last = [S(35, 6), S(35, 6), S(30, 10)]
    expect(didBeat(last, [S(35, 6), S(35, 6), S(30, 11)])).toBe(true) // +1 rep at 30
    expect(didBeat(last, [S(30, 11), S(35, 6), S(35, 6)])).toBe(true) // same, different order
    expect(didBeat(last, [S(35, 7), S(35, 5), S(30, 10)])).toBe(true) // +1 rep on the first 35 set
    expect(didBeat(last, [S(32.5, 10), S(35, 6), S(35, 6)])).toBe(true) // heavier than 30 for the same reps
    expect(didBeat(last, [S(35, 6), S(35, 6), S(30, 10)])).toBe(false) // identical
    expect(didBeat(last, [S(35, 6), S(35, 5), S(30, 9)])).toBe(false) // worse everywhere
    expect(didBeat(last, [S(40, 5), S(35, 6), S(30, 10)])).toBe(false) // heavier but fewer reps than anything lighter
    expect(didBeat(last, [S(35, 6), S(35, 6), S(35, 5), S(30, 10)])).toBe(true) // extra set at the top weight
  })
  it('does not count a fatigue-ordered rematch as a beat', () => {
    expect(didBeat([S(35, 10), S(35, 8), S(35, 6)], [S(35, 7), S(35, 6), S(35, 5)])).toBe(false)
  })
  it('finds the set from last time to compare against', () => {
    const last = [S(35, 6), S(35, 6), S(30, 10)]
    expect(comparableSet(last, [], 0, 30)).toMatchObject({ weight: 30, reps: 10 })
    expect(comparableSet(last, [S(35, 6)], 1, 35)).toMatchObject({ weight: 35, reps: 6 })
    expect(comparableSet(last, [], 2, 32.5)).toMatchObject({ weight: 30, reps: 10 }) // falls back to position
    expect(comparableSet([], [], 0, 30)).toBeUndefined()
  })
  it('keeps the best reps at each weight', () => {
    const recs = repRecords([
      { id: 'a', date: '2026-11-01', sets: [S(35, 6), S(35, 6), S(30, 10)] },
      { id: 'b', date: '2026-11-04', sets: [S(30, 12), S(30, 11)] },
      { id: 'c', date: '2026-11-07', sets: [S(35, 5), S(30, 4, false)] },
    ])
    expect(recs).toEqual([
      { weight: 35, reps: 6, date: '2026-11-01', entryId: 'a', sessions: 2 },
      { weight: 30, reps: 12, date: '2026-11-04', entryId: 'b', sessions: 2 },
    ])
  })
})

const mkEntry = (p: Partial<Entry>): Entry => ({
  id: crypto.randomUUID(),
  sessionId: 's',
  exerciseId: 'x',
  slotId: null,
  order: 0,
  sessionType: 'A1',
  date: '2026-11-01',
  startedAt: 1,
  compare: 'day',
  setsMin: 3,
  setsMax: 3,
  optional: false,
  skipped: false,
  swappedFromId: null,
  swapKind: null,
  sets: [S(60, 10)],
  notes: '',
  updatedAt: 1,
  deleted: 0,
  dirty: 0,
  ...p,
})

describe('previous performance lookup', () => {
  const sessions = new Map<string, Pick<Session, 'deload' | 'deleted'>>([
    ['a1-old', { deload: false, deleted: 0 }],
    ['a2-mid', { deload: false, deleted: 0 }],
    ['deload', { deload: true, deleted: 0 }],
    ['p', { deload: false, deleted: 0 }],
  ])
  const candidates = [
    mkEntry({ id: 'e1', sessionId: 'a1-old', sessionType: 'A1', startedAt: 100 }),
    mkEntry({ id: 'e2', sessionId: 'a2-mid', sessionType: 'A2', startedAt: 200 }),
    mkEntry({ id: 'e3', sessionId: 'deload', sessionType: 'A1', startedAt: 300 }),
    mkEntry({ id: 'e4', sessionId: 'p', sessionType: 'P', startedAt: 400 }),
  ]
  const cur = { exerciseId: 'x', sessionId: 'now', sessionType: 'A1' as const, startedAt: 500 }

  it('compares A1 to A1 in variant mode and skips deload sessions', () => {
    expect(findPrevEntry(candidates, sessions, { ...cur, compare: 'variant' })?.id).toBe('e1')
  })
  it('compares across A days in day mode, never against P', () => {
    expect(findPrevEntry(candidates, sessions, { ...cur, compare: 'day' })?.id).toBe('e2')
  })
  it('P compares only to P', () => {
    expect(findPrevEntry(candidates, sessions, { ...cur, sessionType: 'P', compare: 'day' })?.id).toBe('e4')
  })
  it('compares against any session type in any mode (one history per exercise)', () => {
    expect(findPrevEntry(candidates, sessions, { ...cur, compare: 'any' })?.id).toBe('e4')
    expect(findPrevEntry(candidates, sessions, { ...cur, sessionType: 'P', compare: 'any', startedAt: 350 })?.id).toBe('e2')
  })
})

describe('metrics and volume', () => {
  it('computes top set, e1RM and volume', () => {
    const m = entryMetrics([S(60, 10), S(65, 6), S(65, 8)])!
    expect(m.topWeight).toBe(65)
    expect(m.topReps).toBe(8)
    expect(m.volume).toBe(60 * 10 + 65 * 6 + 65 * 8)
    expect(m.e1rm).toBeCloseTo(82.33, 1)
  })

  it('counts 1 per primary, 0.5 per secondary, excludes warm-ups', () => {
    const exercises = new Map<string, Exercise>(seedExercises().map((e) => [e.id, e]))
    const entries = [
      mkEntry({ exerciseId: 'ex-shoulder-press', date: '2026-11-03', sets: [S(100, 8), S(100, 8), S(100, 7)] }),
      mkEntry({ exerciseId: 'ex-ext-rot', date: '2026-11-03', sets: [S(10, 15)] }),
      mkEntry({ exerciseId: 'ex-jm-press', date: '2026-11-04', sets: [S(80, 8), S(80, 8, false)] }),
    ]
    const wk = weeklyVolume(entries, exercises, 1).get('2026-11-02')!
    expect(wk.front_delts).toBe(3 + 0.5) // 3 primary from press, 0.5 secondary from JM press
    expect(wk.side_delts).toBe(1.5)
    expect(wk.triceps).toBe(1.5 + 1)
    expect(wk.rotator_cuff).toBe(0)
    expect(tierAverages(wk, LEGACY_TIERS)[1]).toBeGreaterThan(0)
  })
  it('compares tiers only when more than one is in use', () => {
    const wk = emptyMuscleSets()
    wk.triceps = 10
    wk.quads = 20
    const legacy = tierAverages(wk, LEGACY_TIERS)
    expect(legacy.used).toEqual([1, 2, 3])
    expect(legacy.ordered).toBe(false) // legs (tier 3) out-trained arms (tier 1)
    const single = tierAverages(wk, SINGLE_TIER)
    expect(single.used).toEqual([1])
    expect(single.ordered).toBe(true)
    expect(single[1]).toBeCloseTo(30 / 19, 2) // every muscle counts in the one tier
  })
})

describe('deload status', () => {
  const done = (date: string, extra: Partial<Session> = {}) => ({
    date,
    deload: false,
    deleted: 0 as const,
    status: 'done' as const,
    joints: {},
    ...extra,
  })
  it('reminds at week 6 of a block and counts from the last deload', () => {
    expect(deloadStatus({ startDate: '2026-09-01' }, [], '2026-10-06', null).due).toBe(true) // week 6
    expect(deloadStatus({ startDate: '2026-09-01' }, [], '2026-09-30', null).due).toBe(false) // week 5
    const s = [done('2026-10-01', { deload: true })]
    expect(deloadStatus({ startDate: '2026-09-01' }, s, '2026-10-06', null).due).toBe(false)
    // Deload in the week of Oct 12: training week 1 is the week of Oct 19, so week 6 is the week of Nov 23.
    const d = [done('2026-10-13', { deload: true })]
    expect(deloadStatus({ startDate: '2026-09-01' }, d, '2026-11-16', null)).toMatchObject({ weeksSince: 5, due: false })
    expect(deloadStatus({ startDate: '2026-09-01' }, d, '2026-11-23', null)).toMatchObject({ weeksSince: 6, due: true })
  })
  const joints = [
    { id: 'shoulder', label: 'Shoulder' },
    { id: 'knee', label: 'Knee' },
  ]
  const status = (flags: Record<string, number>[], deloadUntil: string | null = null) =>
    deloadStatus(
      { startDate: '2026-09-01' },
      flags.map((j, i) => done(`2026-09-0${i + 2}`, { joints: j })),
      '2026-09-08',
      deloadUntil,
      1,
      joints,
    )
  it('warns early when any configured joint is rated 2+ in 2 of the last 3 sessions, and names it', () => {
    const s = status([{ knee: 2 }, { knee: 0 }, { knee: 3 }])
    expect(s.jointWarning).toBe(true)
    expect(s.flaggedJoints.map((j) => j.label)).toEqual(['Knee'])
  })
  it('names every joint that qualifies, in configured order', () => {
    const s = status([{ knee: 2, shoulder: 2 }, { knee: 2, shoulder: 3 }])
    expect(s.flaggedJoints.map((j) => j.label)).toEqual(['Shoulder', 'Knee'])
    expect(joinNames(s.flaggedJoints.map((j) => j.label))).toBe('Shoulder and Knee')
  })
  it('only looks at the last 3 sessions and needs 2 of them', () => {
    expect(status([{ shoulder: 3 }, { shoulder: 3 }, { shoulder: 0 }, { shoulder: 0 }, { shoulder: 1 }]).jointWarning).toBe(false)
    expect(status([{ shoulder: 3 }, { shoulder: 1 }, { shoulder: 1 }]).jointWarning).toBe(false)
  })
  it('ignores joints that are not configured, and stays quiet during a deload', () => {
    expect(status([{ elbow: 3 }, { elbow: 3 }]).jointWarning).toBe(false)
    expect(status([{ knee: 3 }, { knee: 3 }], '2026-09-10').jointWarning).toBe(false)
    expect(deloadStatus({ startDate: '2026-09-01' }, [done('2026-09-03', { joints: { knee: 3 } }), done('2026-09-05', { joints: { knee: 3 } })], '2026-09-06', null).jointWarning).toBe(false)
  })
})
