import { describe, expect, it } from 'vitest'
import { weeklyAverages, weighInStatus } from './bodyweight'

const bw = (date: string, weight = 180) => ({ id: `bw:${date}`, date, weight, unit: 'lb' as const, updatedAt: 1, deleted: 0 as const, dirty: 0 as const })

describe('bodyweight', () => {
  it('nudges when the week is ending with fewer than 3 entries', () => {
    // Week of Mon 2026-11-02 .. Sun 2026-11-08
    expect(weighInStatus([bw('2026-11-02')], '2026-11-04', 1).nudge).toBe(false) // Wed, 5 days left, need 2
    expect(weighInStatus([bw('2026-11-02')], '2026-11-07', 1)).toMatchObject({ count: 1, needed: 2, daysLeft: 2, nudge: true })
    expect(weighInStatus([bw('2026-11-02'), bw('2026-11-03'), bw('2026-11-05')], '2026-11-08', 1).nudge).toBe(false)
    expect(weighInStatus([bw('2026-11-01')], '2026-11-02', 1).count).toBe(0) // previous week
  })
  it('averages by week', () => {
    const avgs = weeklyAverages([bw('2026-11-02', 180), bw('2026-11-04', 182), bw('2026-11-10', 181)], 1, 'lb')
    expect(avgs).toEqual([
      { weekStart: '2026-11-02', avg: 181, n: 2 },
      { weekStart: '2026-11-09', avg: 181, n: 1 },
    ])
  })
})
