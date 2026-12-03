import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { Badge, Card, Empty, Page, SectionTitle, Segmented } from '../components/ui'
import { JointChips, TypeBadge } from '../components/common'
import { MuscleTags } from '../components/pickers'
import { ExerciseProgressChart, JointStrip, timeDomain, type ProgressPoint } from '../components/charts'
import { useCurrentBlock, useEntriesFor, useExercises, useMetrics, useSessions, useSettings } from '../db/hooks'
import type { SessionType } from '../db/types'
import { addDaysISO, fmtLong, fmtShort, todayISO } from '../lib/dates'
import { fmtSet, fmtWeight, fmtNum, unitLabel } from '../lib/format'
import { entryMetrics, repRecords, workingSets } from '../lib/training'

type Ctx = 'all' | SessionType

export default function ExerciseDetail() {
  const { id = '' } = useParams()
  const exercises = useExercises()
  const ex = exercises?.get(id)
  const entries = useEntriesFor([id])
  const sessions = useSessions()
  const block = useCurrentBlock()
  const metrics = useMetrics()
  const settings = useSettings()
  const [metric, setMetric] = useState<'e1rm' | 'volume'>('e1rm')
  const [ctxSel, setCtx] = useState<Ctx | null>(null)
  const [range, setRange] = useState<0 | 90 | 180>(0)

  const sessionMap = useMemo(() => new Map((sessions ?? []).map((s) => [s.id, s])), [sessions])

  const all = useMemo(() => {
    const rows = (entries ?? [])
      .filter((e) => e.exerciseId === id && !e.skipped && workingSets(e.sets).length)
      .map((e) => ({ e, s: sessionMap.get(e.sessionId), m: entryMetrics(e.sets)! }))
      .filter((r) => r.s && !r.s.deleted)
      .sort((a, b) => a.e.startedAt - b.e.startedAt)
    // Mark PRs (best e1RM so far, excluding deloads).
    let best = 0
    return rows.map((r) => {
      const pr = !r.s!.deload && r.m.e1rm > best
      if (!r.s!.deload) best = Math.max(best, r.m.e1rm)
      return { ...r, pr: pr && rows.length > 1 }
    })
  }, [entries, sessionMap, id])

  const contexts = useMemo(() => [...new Set(all.map((r) => r.e.sessionType))].sort(), [all])
  // One progression history per exercise: every session type by default, filterable.
  const ctx: Ctx = ctxSel ?? 'all'
  const since = range ? addDaysISO(todayISO(), -range) : ''
  const shown = all.filter((r) => (ctx === 'all' || r.e.sessionType === ctx) && r.e.date >= since)

  const points: ProgressPoint[] = shown.map(({ e, s, m }) => ({
    t: e.startedAt,
    date: e.date,
    type: e.sessionType,
    deload: !!s?.deload,
    top: m.topWeight,
    topReps: m.topReps,
    e1rm: m.e1rm,
    volume: m.volume,
    sets: workingSets(e.sets)
      .map((x) => fmtSet(x, ex?.unit ?? 'lb'))
      .join('  '),
    joints: s?.joints ?? {},
    recovery: metrics?.get(e.date)?.recovery ?? null,
  }))
  const domain = timeDomain(points.map((p) => p.t))

  if (exercises && !ex)
    return (
      <Page title="Exercise" back>
        <Empty>This exercise was deleted.</Empty>
      </Page>
    )
  if (!ex) return null

  const usedIn = block
    ? (Object.entries(block.templates) as [SessionType, { exerciseId: string }[]][]).flatMap(([t, slots]) =>
        slots.map((s, i) => (s.exerciseId === id ? `${t} #${i + 1}` : null)).filter(Boolean),
      )
    : []
  const records = repRecords(shown.filter((r) => !r.s?.deload).map((r) => r.e))
  const lastEntryId = shown.at(-1)?.e.id
  const first = shown[0]?.m
  const last = shown.at(-1)?.m
  const bestE1rm = Math.max(0, ...shown.filter((r) => !r.s?.deload).map((r) => r.m.e1rm))

  return (
    <Page
      back
      title={ex.name}
      subtitle={<MuscleTags ex={ex} />}
      right={
        <Link to={`/exercise/${id}/edit`} className="rounded-lg bg-surface-2 px-3 py-1.5 text-sm">
          Edit
        </Link>
      }
    >
      <div className="flex flex-wrap gap-1.5 text-xs">
        <Badge>
          {ex.repMin}–{ex.repMax} reps
        </Badge>
        <Badge>
          +{fmtNum(ex.increment)} {unitLabel(ex.unit)}
        </Badge>
        {ex.emphasis && <Badge tone="info">{ex.emphasis}</Badge>}
        {ex.warmup && <Badge>Warm-up</Badge>}
        {ex.archived && <Badge tone="warn">Archived</Badge>}
        {usedIn.map((u) => (
          <Badge key={u!} tone="accent">
            {u}
          </Badge>
        ))}
      </div>
      {ex.setupNote && <div className="rounded-xl border border-dashed border-line px-3 py-2 text-sm">🔧 {ex.setupNote}</div>}

      {all.length === 0 ? (
        <Empty>No logged sets yet. Charts appear after the first session.</Empty>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat label="Last top set" value={last ? `${fmtNum(last.topWeight)}×${last.topReps}` : '—'} />
            <Stat label="Best e1RM" value={bestE1rm ? fmtNum(Math.round(bestE1rm)) : '—'} />
            <Stat
              label={`Since first (${shown.length})`}
              value={first && last ? `${last.topWeight - first.topWeight >= 0 ? '+' : ''}${fmtNum(last.topWeight - first.topWeight)}` : '—'}
            />
          </div>

          <Card className="space-y-3 p-3">
            <div className="flex gap-2">
              <Segmented
                size="sm"
                className="flex-1"
                value={metric}
                onChange={setMetric}
                options={[
                  { value: 'e1rm', label: 'Top set + e1RM' },
                  { value: 'volume', label: 'Volume' },
                ]}
              />
            </div>
            {all.length > 8 && (
              <Segmented
                size="sm"
                value={range}
                onChange={setRange}
                options={[
                  { value: 90 as const, label: '3M' },
                  { value: 180 as const, label: '6M' },
                  { value: 0 as const, label: 'All' },
                ]}
              />
            )}
            {contexts.length > 1 && (
              <Segmented
                size="sm"
                value={ctx}
                onChange={setCtx}
                options={[{ value: 'all' as Ctx, label: 'All' }, ...contexts.map((c) => ({ value: c as Ctx, label: c }))]}
              />
            )}
            <ExerciseProgressChart points={points} metric={metric} unit={ex.unit} domain={domain} />
            <div className="px-1 text-[11px] leading-snug text-muted">
              {metric === 'e1rm'
                ? 'Estimated 1RM uses your best set each session (weight × (1 + reps ÷ 30)), so different weight/rep combos land on one scale: 35×6 ≈ 42, 30×10 ≈ 40.'
                : 'Volume adds up weight × reps over every working set.'}{' '}
              Tap a point to see all its sets.
            </div>
            <div>
              <div className="mb-1 px-1 text-[11px] uppercase tracking-wide text-muted">Joint flags (same timeline)</div>
              <JointStrip points={points} domain={domain} joints={settings.joints} />
            </div>
          </Card>

          {records.length > 0 && (
            <>
              <SectionTitle>Best reps at each weight</SectionTitle>
              <Card className="divide-y divide-line">
                {records.slice(0, 10).map((r) => (
                  <div key={r.weight} className="flex items-center gap-3 px-4 py-2.5">
                    <span className="tabular w-20 text-[15px] font-semibold">{fmtWeight(r.weight, ex.unit)}</span>
                    <span className="tabular flex-1 text-[15px]">
                      {r.reps} reps
                      {r.entryId === lastEntryId && shown.length > 1 && (
                        <Badge tone="accent" className="ml-2">
                          Latest
                        </Badge>
                      )}
                    </span>
                    <span className="text-right text-xs text-muted">
                      {fmtShort(r.date)}
                      <span className="block">
                        {r.sessions} session{r.sessions === 1 ? '' : 's'}
                      </span>
                    </span>
                  </div>
                ))}
                <div className="px-4 py-2 text-[11px] text-muted">More reps at any weight you've used before counts as progress, even if your top weight didn't change.</div>
              </Card>
            </>
          )}

          <SectionTitle>History</SectionTitle>
          <Card className="divide-y divide-line">
            {[...shown].reverse().map(({ e, s, m, pr }) => {
              const from = e.swappedFromId ? exercises?.get(e.swappedFromId) : undefined
              return (
                <Link key={e.id} to={`/session/${e.sessionId}`} className="block px-4 py-3 active:bg-surface-2">
                  <div className="flex items-center gap-2">
                    <TypeBadge type={e.sessionType} />
                    <span className="flex-1 text-sm font-medium">{fmtLong(e.date)}</span>
                    {pr && <Badge tone="accent">PR</Badge>}
                    {s?.deload && <Badge tone="info">Deload</Badge>}
                    <JointChips joints={s?.joints ?? {}} />
                  </div>
                  <div className="tabular mt-1 text-[15px]">
                    {workingSets(e.sets)
                      .map((x) => fmtSet(x, ex.unit, true))
                      .join('   ')}
                  </div>
                  <div className="tabular text-xs text-muted">
                    Top {fmtWeight(m.topWeight, ex.unit)} × {m.topReps} · e1RM {fmtNum(Math.round(m.e1rm))} · vol {fmtNum(m.volume)}
                    {from && ` · swapped in for ${from.name}`}
                  </div>
                  {e.notes && <div className="text-xs italic text-muted">“{e.notes}”</div>}
                </Link>
              )
            })}
          </Card>
        </>
      )}
    </Page>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface py-2">
      <div className="tabular text-lg font-bold">{value}</div>
      <div className="text-[10px] uppercase tracking-wide text-muted">{label}</div>
    </div>
  )
}
