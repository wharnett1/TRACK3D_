import { describe, expect, it } from 'vitest'
import { parseCSV, parseWhoopCycles, recoveryBand } from './whoop'

const CSV = `Cycle start time,Cycle end time,Cycle timezone,Recovery score %,Resting heart rate (bpm),Heart rate variability (ms),Skin temp (celsius),Blood oxygen %,Day Strain,Energy burned (cal),Max HR (bpm),Average HR (bpm),Sleep onset,Wake onset,Sleep performance %,Respiratory rate (rpm),Asleep duration (min),In bed duration (min)
2026-11-04 23:12:40,2026-11-05 22:58:01,UTC-05:00,72,52,68,33.4,96.2,12.4,2650,171,70,2026-11-04 23:12:40,2026-11-05 07:01:12,88,15.2,432,468
2026-11-03 22:40:10,2026-11-04 23:12:40,UTC-05:00,31,58,41,33.6,95.8,15.8,2950,182,74,2026-11-03 22:40:10,2026-11-04 06:20:00,61,15.6,350,390
2026-11-03 01:05:00,2026-11-03 22:40:10,UTC-05:00,,,,,,8.1,2100,150,68,,,,,,
`

describe('whoop import', () => {
  it('parses quoted CSV', () => {
    expect(parseCSV('a,"b,c","d ""q"""\r\n1,2,3\n')).toEqual([
      ['a', 'b,c', 'd "q"'],
      ['1', '2', '3'],
    ])
  })

  it('maps cycles to the wake-up day with recovery, HRV, strain and sleep', () => {
    const rows = parseWhoopCycles(CSV)
    expect(rows.map((r) => r.date)).toEqual(['2026-11-03', '2026-11-04', '2026-11-05'])
    expect(rows[2]).toMatchObject({ id: 'whoop:2026-11-05', recovery: 72, hrv: 68, rhr: 52, strain: 12.4, sleepPerformance: 88, sleepHours: 7.2 })
    expect(rows[1].recovery).toBe(31)
    // A cycle with no sleep data falls back to start + 12h and keeps nulls.
    expect(rows[0]).toMatchObject({ date: '2026-11-03', recovery: null, strain: 8.1 })
  })

  it('rejects other files and bands recovery like WHOOP', () => {
    expect(() => parseWhoopCycles('date,weight\n2026-11-01,180\n')).toThrow(/WHOOP/)
    expect([recoveryBand(80), recoveryBand(50), recoveryBand(20), recoveryBand(null)]).toEqual(['green', 'yellow', 'red', null])
  })
})
