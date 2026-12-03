import { addDays, differenceInCalendarDays, format, parseISO, startOfWeek } from 'date-fns'

/** Local calendar date as yyyy-mm-dd. */
export const toISODate = (d: Date) => format(d, 'yyyy-MM-dd')
export const todayISO = () => toISODate(new Date())
export const parseDate = (iso: string) => parseISO(iso)

export function weekStartISO(iso: string, weekStartsOn: 0 | 1): string {
  return toISODate(startOfWeek(parseISO(iso), { weekStartsOn }))
}

export function addDaysISO(iso: string, days: number): string {
  return toISODate(addDays(parseISO(iso), days))
}

export function daysBetween(fromISO: string, toISO: string): number {
  return differenceInCalendarDays(parseISO(toISO), parseISO(fromISO))
}

/**
 * 1-indexed calendar week of `iso` counting from the week containing `startISO`.
 * Calendar-aligned so block weeks match the weekly volume/bodyweight weeks.
 */
export function weekNumberSince(startISO: string, iso: string, weekStartsOn: 0 | 1 = 1): number {
  const a = weekStartISO(startISO, weekStartsOn)
  const b = weekStartISO(iso, weekStartsOn)
  return Math.floor(Math.max(0, daysBetween(a, b)) / 7) + 1
}

export const fmtShort = (iso: string) => format(parseISO(iso), 'MMM d')
export const fmtLong = (iso: string) => format(parseISO(iso), 'EEE, MMM d')
