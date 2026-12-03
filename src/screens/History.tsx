import { useMemo } from 'react'
import { Link } from 'react-router'
import { Badge, Card, Empty, Page, SectionTitle } from '../components/ui'
import { JointChips, RecoveryChip, TypeBadge } from '../components/common'
import { useAllEntries, useBlocks, useExercises, useMetrics, useSessions, useSettings } from '../db/hooks'
import { fmtLong, fmtShort, weekNumberSince, weekStartISO, addDaysISO } from '../lib/dates'
import { countedSets } from '../lib/training'

export default function History() {
  const sessions = useSessions()
  const entries = useAllEntries()
  const exercises = useExercises()
  const blocks = useBlocks()
  const settings = useSettings()
  const metrics = useMetrics()

  const stats = useMemo(() => {
    const m = new Map<string, { sets: number; exercises: number; swaps: number }>()
    for (const e of entries ?? []) {
      const ex = exercises?.get(e.exerciseId)
      const n = ex?.warmup || e.skipped ? 0 : countedSets(e.sets)
      const cur = m.get(e.sessionId) ?? { sets: 0, exercises: 0, swaps: 0 }
      cur.sets += n
      if (n) cur.exercises += 1
      if (e.swappedFromId && n) cur.swaps += 1
      m.set(e.sessionId, cur)
    }
    return m
  }, [entries, exercises])

  const weeks = useMemo(() => {
    const groups: { week: string; items: NonNullable<typeof sessions> }[] = []
    for (const s of sessions ?? []) {
      const wk = weekStartISO(s.date, settings.weekStartsOn)
      const g = groups.at(-1)
      if (g && g.week === wk) g.items.push(s)
      else groups.push({ week: wk, items: [s] })
    }
    return groups
  }, [sessions, settings.weekStartsOn])

  const blockFor = (date: string) => [...(blocks ?? [])].reverse().find((b) => b.startDate <= date)

  return (
    <Page title="History" subtitle={sessions ? `${sessions.filter((s) => s.status === 'done').length} sessions` : ' '}>
      {sessions && sessions.length === 0 && <Empty>No sessions logged yet.</Empty>}
      {weeks.map(({ week, items }) => {
        const b = blockFor(items[0].date)
        const totalSets = items.reduce((n, s) => n + (stats.get(s.id)?.sets ?? 0), 0)
        return (
          <section key={week} className="space-y-2">
            <SectionTitle right={<span className="text-xs text-muted">{totalSets} sets</span>}>
              {fmtShort(week)} – {fmtShort(addDaysISO(week, 6))}
              {b && ` · Block ${b.number} wk ${weekNumberSince(b.startDate, week < b.startDate ? b.startDate : week, settings.weekStartsOn)}`}
            </SectionTitle>
            <Card className="divide-y divide-line">
              {items.map((s) => {
                const st = stats.get(s.id)
                return (
                  <Link key={s.id} to={`/session/${s.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-surface-2">
                    <TypeBadge type={s.type} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm font-medium">
                        {fmtLong(s.date)}
                        {s.status === 'active' && <Badge tone="accent">In progress</Badge>}
                        {s.deload && <Badge tone="info">Deload</Badge>}
                      </div>
                      <div className="text-xs text-muted">
                        {st?.sets ?? 0} sets · {st?.exercises ?? 0} exercises
                        {s.endedAt ? ` · ${Math.round((s.endedAt - s.startedAt) / 60000)} min` : ''}
                        {st?.swaps ? ` · ${st.swaps} swapped` : ''}
                      </div>
                      {s.notes && <div className="truncate text-xs italic text-muted">“{s.notes}”</div>}
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <RecoveryChip value={metrics?.get(s.date)?.recovery} />
                      <JointChips joints={s.joints} />
                    </div>
                  </Link>
                )
              })}
            </Card>
          </section>
        )
      })}
    </Page>
  )
}
