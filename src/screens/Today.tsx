import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { Badge, Button, Card, Page, SectionTitle, inputCls } from '../components/ui'
import { JointChips, RecoveryChip, SESSION_LABEL, SyncDot, TypeBadge } from '../components/common'
import { WelcomeCard } from '../components/SampleData'
import { useActiveSession, useAllEntries, useBodyweights, useCurrentBlock, useExercises, useMetrics, useSessions, useSettings } from '../db/hooks'
import { saveBodyweight, startSession } from '../db/actions'
import type { SessionType } from '../db/types'
import { fmtLong, fmtShort, todayISO, weekNumberSince } from '../lib/dates'
import { computeTarget, countedSets, deloadStatus, findPrevEntry, joinNames, suggestNextType } from '../lib/training'
import { weighInStatus, WEIGH_INS_PER_WEEK } from '../lib/bodyweight'
import { sessionSummary } from '../lib/analytics'

export default function Today() {
  const nav = useNavigate()
  const settings = useSettings()
  const block = useCurrentBlock()
  const sessions = useSessions()
  const active = useActiveSession()
  const exercises = useExercises()
  const entries = useAllEntries()
  const bodyweights = useBodyweights()
  const metrics = useMetrics()
  const today = todayISO()
  const [starting, setStarting] = useState(false)
  const [params, setParams] = useSearchParams()
  const doneId = params.get('done')
  const summary = useMemo(
    () => (doneId && entries && sessions && exercises ? sessionSummary(doneId, { entries, sessions: new Map(sessions.map((x) => [x.id, x])), exercises }) : null),
    [doneId, entries, sessions, exercises],
  )

  const done = useMemo(() => (sessions ?? []).filter((s) => s.status === 'done'), [sessions])
  const next = suggestNextType(done, today)
  const deload = block ? deloadStatus(block, sessions ?? [], today, settings.deloadUntil, settings.weekStartsOn, settings.joints) : null
  const weigh = weighInStatus(bodyweights ?? [], today, settings.weekStartsOn)

  const setsBySession = useMemo(() => {
    const m = new Map<string, number>()
    for (const e of entries ?? []) {
      const ex = exercises?.get(e.exerciseId)
      if (ex?.warmup || e.skipped) continue
      m.set(e.sessionId, (m.get(e.sessionId) ?? 0) + countedSets(e.sets))
    }
    return m
  }, [entries, exercises])

  // Which lifts in the suggested session are due a load increase.
  const ready = useMemo(() => {
    if (!block || !exercises || !entries || !sessions) return []
    const sMap = new Map(sessions.map((x) => [x.id, x]))
    return block.templates[next.type]
      .map((slot) => {
        const ex = exercises.get(slot.exerciseId)
        if (!ex || ex.warmup || ex.archived) return null
        const prev = findPrevEntry(
          entries.filter((e) => e.exerciseId === slot.exerciseId),
          sMap,
          { exerciseId: slot.exerciseId, sessionId: '', sessionType: next.type, compare: slot.compare, startedAt: Number.MAX_SAFE_INTEGER },
        )
        const t = computeTarget(ex, prev?.sets)
        return t.kind === 'increase' ? ex.name : null
      })
      .filter((x): x is string => !!x)
  }, [block, exercises, entries, sessions, next.type])

  const start = async (type: SessionType) => {
    if (starting) return
    setStarting(true)
    try {
      const id = await startSession(type)
      nav(`/session/${id}`)
    } finally {
      setStarting(false)
    }
  }

  const preview = (type: SessionType) =>
    (block?.templates[type] ?? [])
      .filter((s) => !s.optional && !exercises?.get(s.exerciseId)?.warmup)
      .slice(0, 4)
      .map((s) => exercises?.get(s.exerciseId)?.name)
      .filter(Boolean)
      .join(' · ')

  return (
    <Page
      title={fmtLong(today)}
      subtitle={block ? `Block ${block.number} · Week ${weekNumberSince(block.startDate, today, settings.weekStartsOn)}` : ' '}
      right={
        <div className="flex items-center gap-2">
          <SyncDot />
          <Link to="/settings" aria-label="Settings" className="flex h-10 w-10 items-center justify-center rounded-full text-xl text-muted active:bg-surface-2">
            ⚙
          </Link>
        </div>
      }
    >
      <WelcomeCard />

      {summary && (
        <Card className="border-accent/50 bg-accent/5 p-4">
          <div className="mb-2 flex items-start justify-between">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-accent">Session complete</div>
              <div className="text-lg font-bold">
                {summary.newLoads.length + summary.progressed.length}/{summary.comparable} lifts progressed
              </div>
            </div>
            <button aria-label="Dismiss summary" className="h-8 w-8 rounded-full text-muted active:bg-surface-2" onClick={() => setParams({}, { replace: true })}>
              ×
            </button>
          </div>
          <div className="space-y-1 text-sm">
            {summary.newLoads.length > 0 && (
              <div>
                <span className="font-semibold text-accent">↑ New load:</span> {summary.newLoads.join(', ')}
              </div>
            )}
            {summary.progressed.length > 0 && (
              <div>
                <span className="font-semibold text-accent">+ Beat last time:</span> {summary.progressed.join(', ')}
              </div>
            )}
            {summary.prs.length > 0 && (
              <div>
                <span className="font-semibold text-warn">★ e1RM PR:</span> {summary.prs.join(', ')}
              </div>
            )}
            <div className="text-muted">
              {summary.sets} working sets · {summary.lifts} exercises{summary.minutes != null ? ` · ${summary.minutes} min` : ''}
            </div>
          </div>
        </Card>
      )}

      {/* Alerts */}
      {deload?.active && (
        <Card className="border-info/40 bg-info/5 p-4 text-sm">
          <div className="font-semibold text-info">Deload week active</div>
          <div className="text-muted">Sessions are marked as deload and won't count as targets to beat. Ends {fmtShort(settings.deloadUntil!)}.</div>
        </Card>
      )}
      {deload?.jointWarning && (
        <Card className="border-danger/40 bg-danger/5 p-4 text-sm">
          <div className="font-semibold text-danger">{joinNames(deload.flaggedJoints.map((j) => j.label))} flagged in recent sessions</div>
          <div className="text-muted">Rated 2+ in 2 of your last 3 sessions. Consider taking your deload early.</div>
          <Link to="/program" className="mt-2 inline-block font-semibold text-danger">Plan a deload →</Link>
        </Card>
      )}
      {deload?.due && (
        <Card className={`${deload.overdue ? 'border-danger/40 bg-danger/5' : 'border-warn/40 bg-warn/5'} p-4 text-sm`}>
          <div className={`font-semibold ${deload.overdue ? 'text-danger' : 'text-warn'}`}>
            Week {deload.weeksSince} {deload.hasDeload ? 'since your last deload' : 'of this block, no deload yet'} {deload.overdue ? '— deload overdue' : '— deload due (weeks 6–8)'}
          </div>
          <Link to="/program" className="mt-1 inline-block font-semibold text-ink">Start a deload week →</Link>
        </Card>
      )}

      {/* Session */}
      {active ? (
        <Card className="border-accent/50 p-4">
          <div className="mb-1 flex items-center gap-2">
            <TypeBadge type={active.type} />
            <span className="font-semibold">{SESSION_LABEL[active.type]}</span>
          </div>
          <div className="mb-3 text-sm text-muted">
            In progress · started {formatDistanceToNowStrict(active.startedAt)} ago · {setsBySession.get(active.id) ?? 0} sets logged
          </div>
          {Date.now() - active.startedAt > 8 * 3600_000 && (
            <div className="mb-3 rounded-lg bg-warn/10 px-3 py-2 text-sm text-warn">
              This session has been open since {fmtShort(active.date)}. Open it and tap Finish (it will end at your last set), or discard it.
            </div>
          )}
          <Button variant="primary" size="lg" className="w-full" onClick={() => nav(`/session/${active.id}`)}>
            Resume session
          </Button>
        </Card>
      ) : (
        <Card className="p-4">
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted">Next in rotation</span>
            <RecoveryChip value={metrics?.get(today)?.recovery} long />
          </div>
          <div className="mb-1 flex items-center gap-2">
            <TypeBadge type={next.type} className="h-7 text-sm" />
            <span className="text-lg font-bold">{SESSION_LABEL[next.type]}</span>
          </div>
          <div className="mb-3 line-clamp-2 text-sm text-muted">{preview(next.type)}</div>
          {ready.length > 0 && (
            <div className="mb-3 rounded-lg bg-accent/10 px-3 py-2 text-sm text-accent">
              ↑ {ready.length} lift{ready.length === 1 ? '' : 's'} ready for more weight
              <div className="line-clamp-2 text-xs text-accent/80">{ready.join(' · ')}</div>
            </div>
          )}
          {next.restDue && <div className="mb-3 text-sm text-warn">Rotation says rest day after Posterior — train when you're ready.</div>}
          <Button variant="primary" size="lg" className="w-full" disabled={starting || !block} onClick={() => start(next.type)}>
            Start {next.type}
          </Button>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {(['A1', 'A2', 'P'] as SessionType[])
              .filter((t) => t !== next.type)
              .map((t) => (
                <Button key={t} variant="outline" disabled={starting} onClick={() => start(t)}>
                  Start {t} instead
                </Button>
              ))}
          </div>
        </Card>
      )}

      <BodyweightQuick
        unit={settings.bodyweightUnit}
        lastWeight={bodyweights?.at(-1)?.weight ?? null}
        status={weigh}
        todayWeight={bodyweights?.find((b) => b.date === today)?.weight ?? null}
      />

      {/* Recent */}
      <SectionTitle right={<Link to="/history" className="text-xs text-muted">All →</Link>}>Recent sessions</SectionTitle>
      {done.length === 0 ? (
        <div className="px-1 text-sm text-muted">No sessions yet. Your first one starts above.</div>
      ) : (
        <Card className="divide-y divide-line">
          {done.slice(0, 4).map((s) => (
            <Link key={s.id} to={`/session/${s.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-surface-2">
              <TypeBadge type={s.type} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{fmtLong(s.date)}</div>
                <div className="text-xs text-muted">{setsBySession.get(s.id) ?? 0} working sets</div>
              </div>
              {s.deload && <Badge tone="info">Deload</Badge>}
              <JointChips joints={s.joints} />
            </Link>
          ))}
        </Card>
      )}
    </Page>
  )
}

function BodyweightQuick({
  unit,
  lastWeight,
  todayWeight,
  status,
}: {
  unit: 'lb' | 'kg'
  lastWeight: number | null
  todayWeight: number | null
  status: ReturnType<typeof weighInStatus>
}) {
  const [value, setValue] = useState('')
  const [saved, setSaved] = useState(false)
  const save = async () => {
    const n = Number(value.replace(',', '.'))
    if (!(n > 0)) return
    await saveBodyweight(todayISO(), n, unit)
    setValue('')
    setSaved(true)
    setTimeout(() => setSaved(false), 1500)
  }
  return (
    <Card className={`p-4 ${status.nudge ? 'border-warn/50' : ''}`}>
      <div className="mb-2 flex items-center justify-between">
        <div className="text-sm font-semibold">Bodyweight</div>
        <Link to="/body" className="text-xs text-muted">
          <span className={status.count >= WEIGH_INS_PER_WEEK ? 'text-accent' : status.nudge ? 'text-warn' : ''}>
            {status.count}/{WEIGH_INS_PER_WEEK} this week
          </span>{' '}
          →
        </Link>
      </div>
      {status.nudge && (
        <div className="mb-2 text-sm text-warn">
          Week ends in {status.daysLeft} day{status.daysLeft === 1 ? '' : 's'} — log {status.needed} more for a meaningful average.
        </div>
      )}
      {todayWeight != null && !saved ? (
        <div className="text-sm text-muted">
          Logged today: <span className="font-semibold text-ink">{todayWeight} {unit}</span>
        </div>
      ) : (
        <div className="flex gap-2">
          <input
            inputMode="decimal"
            placeholder={lastWeight ? `${lastWeight}` : `Weight (${unit})`}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && save()}
            className={inputCls}
            aria-label="Today's bodyweight"
          />
          <Button variant={saved ? 'secondary' : 'primary'} onClick={save} className="shrink-0">
            {saved ? '✓ Saved' : 'Log'}
          </Button>
        </div>
      )}
    </Card>
  )
}
