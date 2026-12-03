// Pure weigh-in nudge logic shared by the Edge Function (and its tests).
// No imports so it runs unchanged in Deno and Node.

export const WEIGH_INS_PER_WEEK = 3

/** Local calendar date (yyyy-mm-dd) and hour in an IANA time zone. */
export function localParts(now: Date, timeZone: string): { date: string; hour: number; weekday: number } {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  })
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]))
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday)
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), weekday }
}

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Week [start, end] containing `date`. */
export function weekRange(date: string, weekday: number, weekStartsOn: 0 | 1): [string, string] {
  const offset = (weekday - weekStartsOn + 7) % 7
  const start = addDays(date, -offset)
  return [start, addDays(start, 6)]
}

/**
 * Nudge when the week is ending with fewer than 3 weigh-ins: on any of the last
 * days where the remaining days (incl. today) are no more than needed + 1.
 */
export function nudgeDecision(args: { weighInDates: string[]; today: string; weekday: number; weekStartsOn: 0 | 1 }) {
  const [start, end] = weekRange(args.today, args.weekday, args.weekStartsOn)
  const count = new Set(args.weighInDates.filter((d) => d >= start && d <= end)).size
  const daysLeft = Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${args.today}T12:00:00Z`)) / 86_400_000) + 1
  const needed = Math.max(0, WEIGH_INS_PER_WEEK - count)
  const loggedToday = args.weighInDates.includes(args.today)
  return { start, end, count, needed, daysLeft, send: needed > 0 && !loggedToday && daysLeft <= needed + 1 }
}

export function nudgeMessage(d: { count: number; needed: number; daysLeft: number }) {
  return {
    title: 'Weigh in today',
    body:
      d.daysLeft === 1
        ? `Last day of the week — ${d.count}/${WEIGH_INS_PER_WEEK} weigh-ins logged. One more keeps the weekly average honest.`
        : `${d.count}/${WEIGH_INS_PER_WEEK} weigh-ins this week, ${d.daysLeft} days left. Log one today.`,
    url: '/#/body',
  }
}
