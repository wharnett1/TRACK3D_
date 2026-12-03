import type { BodyUnit, BodyWeight } from '../db/types'
import { addDaysISO, daysBetween, weekStartISO } from './dates'

export const WEIGH_INS_PER_WEEK = 3

export const convertBody = (w: number, from: BodyUnit, to: BodyUnit) =>
  from === to ? w : from === 'kg' ? w * 2.20462 : w / 2.20462

/** Weigh-in count for the current week and whether to nudge (week ending with < 3 entries). */
export function weighInStatus(entries: Pick<BodyWeight, 'date' | 'deleted'>[], today: string, weekStartsOn: 0 | 1) {
  const start = weekStartISO(today, weekStartsOn)
  const end = addDaysISO(start, 6)
  const count = entries.filter((e) => !e.deleted && e.date >= start && e.date <= end).length
  const daysLeft = daysBetween(today, end) + 1 // including today
  const needed = Math.max(0, WEIGH_INS_PER_WEEK - count)
  return { count, needed, daysLeft, nudge: needed > 0 && daysLeft <= needed + 1, loggedToday: entries.some((e) => !e.deleted && e.date === today) }
}

export function weeklyAverages(entries: BodyWeight[], weekStartsOn: 0 | 1, unit: BodyUnit) {
  const byWeek = new Map<string, number[]>()
  for (const e of entries) {
    if (e.deleted) continue
    const wk = weekStartISO(e.date, weekStartsOn)
    byWeek.set(wk, [...(byWeek.get(wk) ?? []), convertBody(e.weight, e.unit, unit)])
  }
  return [...byWeek.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([weekStart, ws]) => ({ weekStart, avg: Math.round((ws.reduce((a, b) => a + b, 0) / ws.length) * 10) / 10, n: ws.length }))
}
