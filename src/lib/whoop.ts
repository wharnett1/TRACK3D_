// WHOOP data-export import (WHOOP app → Profile → Data export → physiological_cycles.csv).
// Columns are matched by keyword so minor header changes don't break the import.

import { addHours, format, parse, parseISO, isValid } from 'date-fns'
import type { DailyMetric } from '../db/types'

/** Minimal RFC 4180 CSV parser (quotes, escaped quotes, CRLF). */
export function parseCSV(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') q = false
      else cell += c
    } else if (c === '"') q = true
    else if (c === ',') {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ''))
}

function parseWhen(v: string): Date | null {
  const s = v.trim()
  if (!s) return null
  for (const f of ["yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd'T'HH:mm:ss", 'yyyy-MM-dd HH:mm', 'MM/dd/yyyy HH:mm', 'MM/dd/yyyy HH:mm:ss']) {
    const d = parse(s, f, new Date())
    if (isValid(d)) return d
  }
  const d = parseISO(s)
  return isValid(d) ? d : null
}

const num = (v: string | undefined) => {
  if (v == null) return null
  const n = Number(v.replace('%', '').trim())
  return v.trim() === '' || Number.isNaN(n) ? null : n
}

export type MetricDraft = Omit<DailyMetric, 'updatedAt' | 'dirty' | 'deleted'>

/**
 * Parse physiological_cycles.csv into one metric row per day. A cycle starts at
 * sleep onset, so its recovery belongs to the wake-up day: use "Wake onset" when
 * present, otherwise cycle start + 12h.
 */
export function parseWhoopCycles(csv: string): MetricDraft[] {
  const rows = parseCSV(csv.replace(/^﻿/, ''))
  if (rows.length < 2) throw new Error('The file has no data rows.')
  const header = rows[0].map((h) => h.trim().toLowerCase())
  const col = (...keys: string[]) => header.findIndex((h) => keys.every((k) => h.includes(k)))
  const iStart = col('cycle start')
  const iWake = col('wake onset')
  const iRec = col('recovery score')
  if (iStart < 0 || iRec < 0) throw new Error('Not a WHOOP physiological_cycles.csv (missing "Cycle start time" / "Recovery score").')
  const iHrv = col('heart rate variability')
  const iRhr = col('resting heart rate')
  const iStrain = col('day strain')
  const iSleepPerf = col('sleep performance')
  const iAsleep = col('asleep duration')

  const byDate = new Map<string, MetricDraft>()
  for (const r of rows.slice(1)) {
    const wake = iWake >= 0 ? parseWhen(r[iWake] ?? '') : null
    const start = parseWhen(r[iStart] ?? '')
    const day = wake ?? (start ? addHours(start, 12) : null)
    if (!day) continue
    const date = format(day, 'yyyy-MM-dd')
    const recovery = num(r[iRec])
    const m: MetricDraft = {
      id: `whoop:${date}`,
      date,
      source: 'whoop',
      recovery,
      hrv: iHrv >= 0 ? num(r[iHrv]) : null,
      rhr: iRhr >= 0 ? num(r[iRhr]) : null,
      strain: iStrain >= 0 ? num(r[iStrain]) : null,
      sleepPerformance: iSleepPerf >= 0 ? num(r[iSleepPerf]) : null,
      sleepHours: iAsleep >= 0 && num(r[iAsleep]) != null ? Math.round((num(r[iAsleep])! / 60) * 10) / 10 : null,
    }
    // Keep the most complete row if a day appears twice (naps / split cycles).
    const prev = byDate.get(date)
    if (!prev || (prev.recovery == null && recovery != null)) byDate.set(date, m)
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
}

/** WHOOP's own recovery bands. */
export const recoveryBand = (r: number | null | undefined): 'green' | 'yellow' | 'red' | null =>
  r == null ? null : r >= 67 ? 'green' : r >= 34 ? 'yellow' : 'red'

export const BAND_COLOR = { green: '#0ca30c', yellow: '#fab219', red: '#d03b3b' } as const
