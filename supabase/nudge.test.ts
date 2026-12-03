import { describe, expect, it } from 'vitest'
import { localParts, nudgeDecision, weekRange } from './functions/_shared/nudge'

describe('weigh-in nudge', () => {
  it('computes local date/hour in the user time zone', () => {
    // 2026-11-08 02:30 UTC is still Saturday evening in New York.
    const p = localParts(new Date('2026-11-08T02:30:00Z'), 'America/New_York')
    expect(p).toEqual({ date: '2026-11-07', hour: 21, weekday: 6 })
  })

  it('finds the week containing a date', () => {
    expect(weekRange('2026-11-07', 6, 1)).toEqual(['2026-11-02', '2026-11-08'])
    expect(weekRange('2026-11-07', 6, 0)).toEqual(['2026-11-01', '2026-11-07'])
  })

  it('nudges only near week end and when today is not logged', () => {
    const base = { weekStartsOn: 1 as const }
    expect(nudgeDecision({ ...base, weighInDates: ['2026-11-02'], today: '2026-11-04', weekday: 3 }).send).toBe(false)
    expect(nudgeDecision({ ...base, weighInDates: ['2026-11-02'], today: '2026-11-07', weekday: 6 })).toMatchObject({ count: 1, needed: 2, daysLeft: 2, send: true })
    expect(nudgeDecision({ ...base, weighInDates: ['2026-11-02', '2026-11-07'], today: '2026-11-07', weekday: 6 }).send).toBe(false)
    expect(nudgeDecision({ ...base, weighInDates: ['2026-11-02', '2026-11-03', '2026-11-05'], today: '2026-11-08', weekday: 0 }).send).toBe(false)
    expect(nudgeDecision({ ...base, weighInDates: ['2026-11-02', '2026-11-03'], today: '2026-11-08', weekday: 0 }).send).toBe(true)
  })
})
