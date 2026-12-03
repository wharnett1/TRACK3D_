import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Badge, Button, Card, Page, SectionTitle, Segmented, cx, inputCls } from '../components/ui'
import { STATUS } from '../components/charts'
import { MuscleMap } from '../components/MuscleMap'
import { useAllEntries, useExercises, useSessions, useSettings } from '../db/hooks'
import type { Entry, Exercise, JointFlags, Muscle, MuscleTiers, Tier } from '../db/types'
import { addDaysISO, fmtShort, todayISO, weekStartISO } from '../lib/dates'
import { fmtSet, fmtNum } from '../lib/format'
import { MUSCLE_GROUPS, MUSCLES, muscleLabel, tiersInUse, type MuscleGroup } from '../lib/muscles'
import { computeTarget, emptyMuscleSets, tierAverages, weeklyVolume, workingSets, type MuscleSets } from '../lib/training'
import Analytics from './Analytics'

type View = 'exercises' | 'volume' | 'insights'

export default function Progress() {
  const [params, setParams] = useSearchParams()
  const view = (params.get('v') as View) || 'exercises'
  return (
    <Page title="Progress">
      <Segmented
        value={view}
        onChange={(v) => setParams({ v }, { replace: true })}
        options={[
          { value: 'exercises', label: 'Exercises' },
          { value: 'volume', label: 'Volume' },
          { value: 'insights', label: 'Insights' },
        ]}
      />
      {view === 'exercises' && <ExerciseList />}
      {view === 'volume' && <VolumeView />}
      {view === 'insights' && <Analytics />}
    </Page>
  )
}

// ---------------------------------------------------------------- exercises

function ExerciseList() {
  const exercises = useExercises()
  const entries = useAllEntries()
  const [q, setQ] = useState('')

  const rows = useMemo(() => {
    const byEx = new Map<string, Entry[]>()
    for (const e of entries ?? []) {
      if (e.skipped || !workingSets(e.sets).length) continue
      byEx.set(e.exerciseId, [...(byEx.get(e.exerciseId) ?? []), e])
    }
    return [...(exercises?.values() ?? [])]
      .filter((ex) => !ex.warmup || byEx.has(ex.id))
      .map((ex) => {
        const list = (byEx.get(ex.id) ?? []).sort((a, b) => b.startedAt - a.startedAt)
        return { ex, last: list[0] as Entry | undefined, count: list.length }
      })
      .sort((a, b) => (b.last?.startedAt ?? 0) - (a.last?.startedAt ?? 0) || a.ex.name.localeCompare(b.ex.name))
  }, [exercises, entries])

  const ql = q.trim().toLowerCase()
  const filtered = rows.filter((r) => !ql || r.ex.name.toLowerCase().includes(ql) || r.ex.primary.some((m) => muscleLabel(m).toLowerCase().includes(ql)))
  const logged = filtered.filter((r) => r.count)
  const unlogged = filtered.filter((r) => !r.count && !r.ex.archived)

  const Row = ({ ex, last, count }: { ex: Exercise; last?: Entry; count: number }) => {
    const ready = last && !ex.warmup && computeTarget(ex, last.sets).kind === 'increase'
    return (
      <Link to={`/exercise/${ex.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-surface-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px]">{ex.name}</div>
          <div className="tabular truncate text-xs text-muted">
            {last
              ? `${fmtShort(last.date)} · ${workingSets(last.sets)
                  .map((s) => fmtSet(s, ex.unit))
                  .join(' ')} · ${count} session${count === 1 ? '' : 's'}`
              : 'Not logged yet'}
          </div>
        </div>
        {ex.archived && <Badge tone="warn">Archived</Badge>}
        {ready && <Badge tone="accent">↑ Ready</Badge>}
        <span className="text-muted">›</span>
      </Link>
    )
  }

  return (
    <div className="space-y-4">
      <input className={inputCls} placeholder="Search exercises or muscles" value={q} onChange={(e) => setQ(e.target.value)} />
      {logged.length > 0 && (
        <Card className="divide-y divide-line">
          {logged.map((r) => (
            <Row key={r.ex.id} {...r} />
          ))}
        </Card>
      )}
      {unlogged.length > 0 && (
        <>
          <SectionTitle>Not logged yet</SectionTitle>
          <Card className="divide-y divide-line">
            {unlogged.map((r) => (
              <Row key={r.ex.id} {...r} />
            ))}
          </Card>
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- volume

interface VolumeSection {
  title: string
  tier: Tier | null
  groups: MuscleGroup[]
}

/** Volume sections: one per tier when several are in use, otherwise one plain list. */
function volumeSections(tiers: MuscleTiers): VolumeSection[] {
  if (tiersInUse(tiers).length < 2) return [{ title: 'Sets per muscle', tier: null, groups: MUSCLE_GROUPS }]
  const secs: VolumeSection[] = tiersInUse(tiers).map((t) => {
    const groups = MUSCLE_GROUPS.filter((g) => tiers[g] === t)
    return { title: `Tier ${t} · ${groups.join(', ')}`, tier: t, groups }
  })
  const untiered = MUSCLE_GROUPS.filter((g) => tiers[g] == null)
  if (untiered.length) secs.push({ title: `Not tiered · ${untiered.join(', ')}`, tier: null, groups: untiered })
  return secs
}

const groupAvg = (v: MuscleSets, g: MuscleGroup) => {
  const ms = MUSCLES.filter((m) => m.group === g)
  return ms.reduce((n, m) => n + v[m.key], 0) / ms.length
}

function VolumeView() {
  const settings = useSettings()
  const exercises = useExercises()
  const entries = useAllEntries()
  const sessions = useSessions()
  const thisWeek = weekStartISO(todayISO(), settings.weekStartsOn)
  const [week, setWeek] = useState(thisWeek)

  const byWeek = useMemo(
    () => (exercises && entries ? weeklyVolume(entries, exercises, settings.weekStartsOn) : new Map<string, MuscleSets>()),
    [entries, exercises, settings.weekStartsOn],
  )
  const jointsByWeek = useMemo(() => {
    const m = new Map<string, JointFlags>()
    for (const s of sessions ?? []) {
      if (s.status !== 'done') continue
      const wk = weekStartISO(s.date, settings.weekStartsOn)
      const cur = { ...(m.get(wk) ?? {}) }
      for (const [k, v] of Object.entries(s.joints) as [keyof JointFlags, number][]) cur[k] = Math.max(cur[k] ?? 0, v)
      m.set(wk, cur)
    }
    return m
  }, [sessions, settings.weekStartsOn])
  const sessionsInWeek = (sessions ?? []).filter((s) => s.status === 'done' && weekStartISO(s.date, settings.weekStartsOn) === week)

  const v = byWeek.get(week) ?? emptyMuscleSets()
  const tiers = tierAverages(v, settings.muscleTiers)
  const multiTier = tiersInUse(settings.muscleTiers).length > 1
  const sections = volumeSections(settings.muscleTiers)
  const max = Math.max(1, ...Object.values(v))
  const trendWeeks = Array.from({ length: 6 }, (_, i) => addDaysISO(thisWeek, -7 * (5 - i)))

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Button size="sm" variant="secondary" aria-label="Previous week" onClick={() => setWeek(addDaysISO(week, -7))}>
          ‹
        </Button>
        <div className="flex-1 text-center">
          <div className="text-sm font-semibold">
            {week === thisWeek ? 'This week' : `Week of ${fmtShort(week)}`}
          </div>
          <div className="text-xs text-muted">
            {fmtShort(week)} – {fmtShort(addDaysISO(week, 6))} · {sessionsInWeek.length} session{sessionsInWeek.length === 1 ? '' : 's'}
          </div>
        </div>
        <Button size="sm" variant="secondary" aria-label="Next week" disabled={week >= thisWeek} onClick={() => setWeek(addDaysISO(week, 7))}>
          ›
        </Button>
      </div>

      <Card className="p-3">
        <MuscleMap values={v} />
      </Card>

      {tiers.used.length > 1 ? (
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-sm font-semibold">Average sets per muscle, by tier</div>
            {Object.values(v).some((x) => x > 0) &&
              (tiers.ordered ? <Badge tone="accent" className="shrink-0">✓ In order</Badge> : <Badge tone="warn" className="shrink-0">⚠ Out of order</Badge>)}
          </div>
          <div className={cx('grid gap-2 text-center', tiers.used.length === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
            {tiers.used.map((t) => (
              <div key={t} className="rounded-xl bg-surface-2 py-2">
                <div className="tabular text-xl font-bold">{tiers[t].toFixed(1)}</div>
                <div className="text-[11px] uppercase tracking-wide text-muted">Tier {t}</div>
              </div>
            ))}
          </div>
          <div className="mt-2 text-xs text-muted">Counting: 1 set per primary muscle, ½ per secondary. Warm-ups excluded.</div>
        </Card>
      ) : (
        <div className="px-1 text-xs text-muted">Counting: 1 set per primary muscle, ½ per secondary. Warm-ups excluded.</div>
      )}

      {sections.map((sec) => (
        <section key={sec.title} className="space-y-2">
          <SectionTitle>{sec.title}</SectionTitle>
          <Card className="space-y-2 p-4">
            {sec.groups.map((g) => (
              <div key={g} className="space-y-2">
                {!multiTier && <div className="pt-1 text-[11px] font-medium uppercase tracking-wide text-muted first:pt-0">{g}</div>}
                {MUSCLES.filter((m) => m.group === g).map((m) => (
                  <VolumeBar key={m.key} label={m.label} value={v[m.key]} max={max} tier={multiTier ? settings.muscleTiers[g] : 1} />
                ))}
              </div>
            ))}
          </Card>
        </section>
      ))}

      <SectionTitle>Last 6 weeks · avg sets per muscle</SectionTitle>
      <Card className="overflow-x-auto p-3">
        <table className="tabular w-full text-center text-xs">
          <thead>
            <tr className="text-muted">
              <th className="py-1 text-left font-medium">Group</th>
              {trendWeeks.map((w) => (
                <th key={w} className={cx('py-1 font-medium', w === week && 'text-ink')}>
                  {fmtShort(w).replace(' ', ' ')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(['Arms', 'Delts', 'Chest', 'Back', 'Abs', 'Legs'] as MuscleGroup[]).map((g) => (
              <tr key={g}>
                <td className="py-1 text-left text-muted">
                  {g} {multiTier && <span className="text-[10px]">{settings.muscleTiers[g] ? `T${settings.muscleTiers[g]}` : ''}</span>}
                </td>
                {trendWeeks.map((w) => {
                  const val = groupAvg(byWeek.get(w) ?? emptyMuscleSets(), g)
                  return (
                    <td key={w} className="p-0.5">
                      <div className="rounded py-1" style={{ background: val ? `rgba(57,135,229,${Math.min(0.85, 0.12 + val / 14)})` : 'transparent' }}>
                        {val ? fmtNum(Math.round(val * 10) / 10) : '·'}
                      </div>
                    </td>
                  )
                })}
              </tr>
            ))}
            {settings.joints.length > 0 && (
            <tr>
              <td className="pt-2 text-left text-muted">Joints max</td>
              {trendWeeks.map((w) => {
                const j = jointsByWeek.get(w) ?? {}
                const worst = Math.max(0, ...settings.joints.map((d) => j[d.id] ?? 0))
                return (
                  <td key={w} className="p-0.5 pt-2">
                    {worst > 0 ? (
                      <span className="inline-block min-w-6 rounded px-1 py-0.5 font-bold text-[#141417]" style={{ background: STATUS[worst as 1 | 2 | 3] }}>
                        {worst}
                      </span>
                    ) : (
                      <span className="text-muted">·</span>
                    )}
                  </td>
                )
              })}
            </tr>
            )}
          </tbody>
        </table>
      </Card>
    </div>
  )
}

const TIER_COLOR = { 1: '#3987e5', 2: '#d95926', 3: '#199e70' } as const

function VolumeBar({ label, value, max, tier }: { label: string; value: number; max: number; tier: 1 | 2 | 3 | null }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-24 shrink-0 text-sm">{label}</span>
      <div className="h-3 flex-1 rounded-full bg-surface-2">
        <div
          className="h-3 rounded-full"
          style={{ width: `${(value / max) * 100}%`, background: tier ? TIER_COLOR[tier] : '#8b8b96', minWidth: value ? 6 : 0 }}
        />
      </div>
      <span className="tabular w-9 text-right text-sm font-semibold">{fmtNum(value)}</span>
    </div>
  )
}

export type { Muscle }
