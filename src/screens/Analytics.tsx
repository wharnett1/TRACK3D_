import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { parseISO } from 'date-fns'
import { Badge, Card, Empty, Segmented, cx } from '../components/ui'
import { SERIES, STATUS } from '../components/charts'
import { useAllEntries, useCurrentBlock, useExercises, useMetrics, useSessions, useSettings } from '../db/hooks'
import { addDaysISO, fmtShort, todayISO } from '../lib/dates'
import { fmtNum } from '../lib/format'
import { BAND_COLOR } from '../lib/whoop'
import { tierOf, tiersInUse } from '../lib/muscles'
import {
  consistency,
  effortInsights,
  jointAssociations,
  liftInsights,
  recentPRs,
  recoveryVsPerformance,
  restByExercise,
  type LiftInsight,
} from '../lib/analytics'

const NEG = '#e66767'

function Section({ title, hint, children, right }: { title: string; hint?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-sm font-semibold">{title}</div>
          {hint && <div className="text-xs text-muted">{hint}</div>}
        </div>
        {right}
      </div>
      {children}
    </Card>
  )
}

const ctxLabel = (c: string) => (c === 'A' ? 'A days' : c === 'all' ? 'All' : c)

export default function Analytics() {
  const entries = useAllEntries()
  const sessions = useSessions()
  const exercises = useExercises()
  const block = useCurrentBlock()
  const settings = useSettings()
  const metrics = useMetrics()
  const today = todayISO()
  const [scope, setScope] = useState<'block' | 'all'>('block')

  const data = useMemo(() => {
    if (!entries || !sessions || !exercises || !block) return null
    const ctx = { entries, sessions: new Map(sessions.map((s) => [s.id, s])), exercises }
    const since4w = addDaysISO(today, -28)
    const sinceMs = scope === 'block' ? parseISO(block.startDate).getTime() : 0
    return {
      lifts: liftInsights(ctx, { sinceMs }),
      effort: effortInsights(ctx, since4w),
      joints: new Map(settings.joints.map((j) => [j.id, jointAssociations(ctx, j.id)])),
      cons: consistency(sessions, today, settings.weekStartsOn, 8),
      rest: restByExercise(ctx, since4w),
      prs: recentPRs(ctx, addDaysISO(today, -14)),
      recovery: metrics && metrics.size ? recoveryVsPerformance(ctx, metrics) : null,
    }
  }, [entries, sessions, exercises, block, settings.weekStartsOn, settings.joints, today, scope, metrics])

  if (!data) return null
  if (!data.lifts.length) return <Empty>Insights appear after a few logged sessions.</Empty>

  const by = (s: LiftInsight['status']) => data.lifts.filter((l) => l.status === s)
  const ready = by('ready')
  const stalled = by('stalled')
  const progressing = by('progressing')
  const rated = data.lifts.filter((l) => l.ratePerWeek != null && l.sessions >= 3).sort((a, b) => b.ratePerWeek! - a.ratePerWeek!)
  const maxRate = Math.max(1, ...rated.map((l) => Math.abs(l.ratePerWeek!)))
  const hasNeg = rated.some((l) => l.ratePerWeek! < 0)
  const liftCount = new Map<string, number>()
  for (const l of rated) liftCount.set(l.exerciseId, (liftCount.get(l.exerciseId) ?? 0) + 1)
  // Tier highlighting only means something when more than one tier is in use.
  const multiTier = tiersInUse(settings.muscleTiers).length > 1
  const isTier1 = (id: string) => !!exercises?.get(id)?.primary.some((m) => tierOf(m, settings.muscleTiers) === 1)

  const rirLogged = data.effort.reduce((n, e) => n + e.rirLogged, 0)
  const easy = data.effort.filter((e) => e.avgRir != null && e.avgRir >= 3 && e.rirLogged >= 3)
  const tooLight = data.effort.filter((e) => e.sets >= 4 && e.above / e.sets >= 0.3)
  const tooHeavy = data.effort.filter((e) => e.sets >= 4 && e.below / e.sets >= 0.3)
  const jointRows = settings.joints.flatMap((j) => (data.joints.get(j.id) ?? []).filter((a) => a.diff >= 0.5).slice(0, 3).map((a) => ({ ...a, label: j.label })))
  const shoulderSensitive = new Set(['front_delts', 'side_delts', 'rear_delts', 'chest', 'rotator_cuff'])
  const shortRest = data.rest.filter((r) => r.median < 90 && exercises?.get(r.exerciseId)?.primary.some((m) => shoulderSensitive.has(m)))
  const maxWeek = Math.max(1, ...data.cons.perWeek.map((w) => w.count))

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2 text-center">
        <StatTile value={ready.length} label="Ready ↑" tone="text-accent" />
        <StatTile value={progressing.length} label="Progressing" tone="text-ink" />
        <StatTile value={stalled.length} label="Stalled" tone={stalled.length ? 'text-warn' : 'text-ink'} />
      </div>

      {ready.length > 0 && (
        <Section title="Ready for more weight" hint="Every working set hit the top of the range last time.">
          <LiftList lifts={ready} render={(l) => `${fmtNum(l.last.weight)} × ${l.last.reps}`} />
        </Section>
      )}

      {stalled.length > 0 && (
        <Section title="Stalled" hint="No rep or load gain for 2+ comparisons in the same context. Check rest, RIR and setup — or rotate a variation next block.">
          <LiftList lifts={stalled} render={(l) => `${l.sessionsSinceBeat} sessions flat`} tone="warn" />
        </Section>
      )}

      <Section
        title="Rate of progress"
        hint="Estimated-1RM trend per week (least squares), lifts with 3+ sessions."
        right={<Segmented size="sm" className="w-36" value={scope} onChange={setScope} options={[{ value: 'block', label: 'Block' }, { value: 'all', label: 'All' }]} />}
      >
        {rated.length === 0 ? (
          <div className="text-sm text-muted">Needs at least 3 sessions per lift.</div>
        ) : (
          <div className="space-y-1.5">
            {rated.map((l) => (
              <Link key={`${l.exerciseId}|${l.context}`} to={`/exercise/${l.exerciseId}`} className="flex items-center gap-2 text-sm">
                <span className="flex w-40 shrink-0 items-center gap-1">
                  <span className={cx('min-w-0 truncate', !multiTier || isTier1(l.exerciseId) ? 'text-ink' : 'text-muted')}>{l.name}</span>
                  {liftCount.get(l.exerciseId)! > 1 && <span className="shrink-0 text-[10px] text-muted">{ctxLabel(l.context)}</span>}
                </span>
                <div className="relative h-3 flex-1">
                  {hasNeg && <div className="absolute inset-y-0 left-1/2 w-px bg-line" />}
                  <div
                    className="absolute inset-y-0 rounded-full"
                    style={{
                      background: l.ratePerWeek! >= 0 ? SERIES[0] : NEG,
                      left: !hasNeg ? 0 : l.ratePerWeek! >= 0 ? '50%' : `${50 - (Math.abs(l.ratePerWeek!) / maxRate) * 50}%`,
                      width: `${Math.max(1.5, (Math.abs(l.ratePerWeek!) / maxRate) * (hasNeg ? 50 : 100))}%`,
                    }}
                  />
                </div>
                <span className="tabular w-14 text-right text-xs">
                  {l.ratePerWeek! > 0 ? '+' : ''}
                  {fmtNum(l.ratePerWeek!)}%
                </span>
              </Link>
            ))}
            <div className="pt-1 text-[11px] text-muted">{multiTier && 'Brighter names are Tier 1 lifts. '}% of starting e1RM per week.</div>
          </div>
        )}
      </Section>

      <Section title="Effort check · last 4 weeks" hint="Working sets should be close to failure (RIR 0–2).">
        {rirLogged === 0 ? (
          <div className="text-sm text-muted">Log RIR on a few sets to see whether any lifts are drifting away from failure.</div>
        ) : easy.length === 0 ? (
          <div className="text-sm text-accent">✓ Every lift with RIR logged averages under 3 reps in reserve.</div>
        ) : (
          <ul className="space-y-1 text-sm">
            {easy.map((e) => (
              <li key={e.exerciseId} className="flex justify-between">
                <span>{e.name}</span>
                <span className="tabular text-warn">avg RIR {fmtNum(e.avgRir!)}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Rep-range fit · last 4 weeks" hint="Sets above the range mean the load is too light; below means too heavy.">
        {tooLight.length + tooHeavy.length === 0 ? (
          <div className="text-sm text-accent">✓ Loads are landing inside their rep ranges.</div>
        ) : (
          <ul className="space-y-1 text-sm">
            {tooLight.map((e) => (
              <li key={e.exerciseId} className="flex justify-between gap-2">
                <span className="truncate">{e.name}</span>
                <span className="tabular shrink-0 text-warn">{Math.round((e.above / e.sets) * 100)}% above → add load</span>
              </li>
            ))}
            {tooHeavy.map((e) => (
              <li key={e.exerciseId} className="flex justify-between gap-2">
                <span className="truncate">{e.name}</span>
                <span className="tabular shrink-0 text-danger">{Math.round((e.below / e.sets) * 100)}% below → lighten</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {settings.joints.length > 0 && (
      <Section title="Joint watch" hint="Average flag in sessions with vs without an exercise (same day type). Association, not cause.">
        {jointRows.length === 0 ? (
          <div className="text-sm text-muted">No exercise lines up with higher joint flags yet (needs 3+ flagged sessions each way).</div>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {jointRows.map((a) => (
              <li key={`${a.joint}-${a.exerciseId}`} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">
                  <span className="text-muted">{a.label}:</span> {a.name}
                </span>
                <span className="tabular shrink-0 text-xs">
                  {fmtNum(a.withAvg)} vs {fmtNum(a.withoutAvg)}
                  <span className="ml-1 rounded px-1 font-bold text-[#141417]" style={{ background: STATUS[a.diff >= 1.5 ? 3 : a.diff >= 1 ? 2 : 1] }}>
                    +{fmtNum(a.diff)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      )}

      {data.recovery && data.recovery.some((b) => b.lifts > 0) && (
        <Section title="Recovery vs performance" hint="WHOOP recovery on training days: how often lifts beat last time, and the worst joint flag.">
          <div className="grid grid-cols-3 gap-2 text-center">
            {data.recovery.map((b) => (
              <div key={b.band} className="rounded-xl bg-surface-2 px-1 py-2">
                <div className="mb-1 flex items-center justify-center gap-1 text-[11px] uppercase tracking-wide text-muted">
                  <span className="h-2 w-2 rounded-full" style={{ background: BAND_COLOR[b.band] }} />
                  {b.band === 'green' ? '67–100' : b.band === 'yellow' ? '34–66' : '0–33'}
                </div>
                <div className="tabular text-xl font-bold">{b.progressRate == null ? '—' : `${b.progressRate}%`}</div>
                <div className="text-[10px] text-muted">progressed · {b.lifts} lifts</div>
                <div className="tabular mt-1 text-[11px] text-muted">joint avg {b.avgJointFlag ?? '—'}</div>
              </div>
            ))}
          </div>
        </Section>
      )}

      <Section title="Consistency · 8 weeks" hint={`${fmtNum(data.cons.avgPerWeek)} sessions/week${data.cons.avgDuration ? ` · ${data.cons.avgDuration} min avg` : ''}${data.cons.longestGap != null ? ` · longest gap ${data.cons.longestGap} days` : ''}`}>
        <div className="flex h-20 items-end gap-1.5">
          {data.cons.perWeek.map((w) => (
            <div key={w.week} className="flex flex-1 flex-col items-center gap-1">
              <span className="tabular text-[10px] text-muted">{w.count || ''}</span>
              <div className="w-full rounded-t-[4px]" style={{ height: `${(w.count / maxWeek) * 48}px`, minHeight: w.count ? 4 : 1, background: w.count ? SERIES[0] : '#2a2a31' }} />
              <span className="text-[9px] text-muted">{w.week.slice(5).replace('-', '/').replace(/^0/, '')}</span>
            </div>
          ))}
        </div>
      </Section>

      {data.rest.length > 0 && (
        <Section title="Rest between sets · last 4 weeks" hint="Median time between logged sets.">
          {shortRest.length > 0 && (
            <div className="rounded-lg bg-warn/10 px-3 py-2 text-xs text-warn">
              Under 90 s on shoulder-loading lifts: {shortRest.map((r) => r.name).join(', ')}
            </div>
          )}
          <ul className="space-y-1 text-sm">
            {data.rest.slice(0, 8).map((r) => (
              <li key={r.exerciseId} className="flex justify-between gap-2">
                <span className="truncate">{r.name}</span>
                <span className="tabular shrink-0 text-muted">
                  {Math.floor(r.median / 60)}:{String(r.median % 60).padStart(2, '0')}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Recent PRs · 14 days" hint="New best estimated 1RM (deloads excluded).">
        {data.prs.length === 0 ? (
          <div className="text-sm text-muted">No new e1RM records in the last two weeks.</div>
        ) : (
          <ul className="space-y-1 text-sm">
            {data.prs.slice(0, 10).map((p, i) => (
              <li key={i} className="flex items-center justify-between gap-2">
                <Link to={`/exercise/${p.exerciseId}`} className="min-w-0 truncate">
                  {p.name}
                </Link>
                <span className="tabular shrink-0 text-xs text-muted">
                  {fmtShort(p.date)} · {p.set} · <span className="text-accent">+{fmtNum(Math.round((p.e1rm - p.prev) * 10) / 10)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  )
}

function StatTile({ value, label, tone }: { value: number; label: string; tone: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface py-2">
      <div className={cx('tabular text-2xl font-bold', tone)}>{value}</div>
      <div className="text-[10px] uppercase tracking-wide text-muted">{label}</div>
    </div>
  )
}

function LiftList({ lifts, render, tone = 'accent' }: { lifts: LiftInsight[]; render: (l: LiftInsight) => string; tone?: 'accent' | 'warn' }) {
  return (
    <ul className="divide-y divide-line">
      {lifts.map((l) => (
        <li key={`${l.exerciseId}|${l.context}`}>
          <Link to={`/exercise/${l.exerciseId}`} className="flex items-center gap-2 py-2 text-sm">
            <span className="min-w-0 flex-1 truncate">{l.name}</span>
            <Badge tone={l.context === 'P' ? 'info' : 'muted'}>{ctxLabel(l.context)}</Badge>
            <span className={cx('tabular shrink-0 text-xs', tone === 'accent' ? 'text-accent' : 'text-warn')}>{render(l)}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
