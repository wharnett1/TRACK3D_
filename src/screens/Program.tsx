import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Badge, Button, Card, ConfirmSheet, Page, SectionTitle, Segmented, Sheet, cx, inputCls } from '../components/ui'
import { SESSION_LABEL } from '../components/common'
import { ExercisePicker, MuscleTags } from '../components/pickers'
import { useBlocks, useCurrentBlock, useExercises, useSessions, useSettings } from '../db/hooks'
import { endDeload, saveTemplates, startDeload, startNewBlock, updateBlock } from '../db/actions'
import { newId } from '../db/db'
import type { Block, CompareMode, Exercise, SessionType, Slot } from '../db/types'
import { fmtShort, todayISO, weekNumberSince } from '../lib/dates'
import { deloadStatus, joinNames } from '../lib/training'

export default function Program() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'exercises' ? 'exercises' : 'program'
  return (
    <Page title="Program">
      <Segmented
        value={tab}
        onChange={(v) => setParams({ tab: v }, { replace: true })}
        options={[
          { value: 'program', label: 'Program & blocks' },
          { value: 'exercises', label: 'Exercises' },
        ]}
      />
      {tab === 'program' ? <ProgramTab /> : <ExercisesTab />}
    </Page>
  )
}

// ---------------------------------------------------------------- program

function ProgramTab() {
  const block = useCurrentBlock()
  const blocks = useBlocks()
  const sessions = useSessions()
  const settings = useSettings()
  const exercises = useExercises()
  const [day, setDay] = useState<SessionType>('A1')
  const [slotSel, setSlotSel] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [confirmBlock, setConfirmBlock] = useState(false)
  const nav = useNavigate()
  const today = todayISO()

  if (!block || !exercises) return null
  const status = deloadStatus(block, sessions ?? [], today, settings.deloadUntil, settings.weekStartsOn, settings.joints)
  const slots = block.templates[day]
  const setSlots = (next: Slot[]) => saveTemplates(block.id, { ...block.templates, [day]: next })
  const move = (i: number, d: -1 | 1) => {
    const next = [...slots]
    const j = i + d
    if (j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j], next[i]]
    void setSlots(next)
  }
  const sel = slots.find((s) => s.id === slotSel)
  /** The other A day if it contains the same exercise (A1 ↔ A2). */
  const twinOf = (d: SessionType, slot: Slot): SessionType | null => {
    if (d === 'P') return null
    const other: SessionType = d === 'A1' ? 'A2' : 'A1'
    return block.templates[other].some((s) => s.exerciseId === slot.exerciseId) ? other : null
  }

  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-lg font-bold">Block {block.number}</div>
            <div className="text-sm text-muted">
              Started {fmtShort(block.startDate)} · week {weekNumberSince(block.startDate, today, settings.weekStartsOn)}
            </div>
          </div>
          <label className="text-right text-xs text-muted">
            Start date
            <input
              type="date"
              value={block.startDate}
              max={today}
              onChange={(e) => e.target.value && updateBlock(block.id, { startDate: e.target.value })}
              className="mt-1 block rounded-lg border border-line bg-bg px-2 py-1 text-sm text-ink"
            />
          </label>
        </div>
        <div className={cx('rounded-xl px-3 py-2 text-sm', status.active ? 'bg-info/10 text-info' : status.overdue || status.jointWarning ? 'bg-danger/10 text-danger' : status.due ? 'bg-warn/10 text-warn' : 'bg-surface-2 text-muted')}>
          {status.active
            ? `Deload week active until ${fmtShort(settings.deloadUntil!)}.`
            : status.jointWarning
              ? `${joinNames(status.flaggedJoints.map((j) => j.label))} flagged ≥2 in 2 of your last 3 sessions — consider deloading now.`
              : `Week ${status.weeksSince} ${status.hasDeload ? 'since the last deload' : 'of the block, no deload yet'}${status.overdue ? ' — deload overdue' : status.due ? ' — deload due (weeks 6–8)' : '. Next deload around weeks 6–8.'}`}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {status.active ? (
            <Button onClick={() => endDeload()}>End deload</Button>
          ) : (
            <Button variant={status.due || status.jointWarning ? 'primary' : 'secondary'} onClick={() => startDeload()}>
              Start deload
            </Button>
          )}
          <Button variant="outline" onClick={() => setConfirmBlock(true)}>
            New block…
          </Button>
        </div>
      </Card>

      <Segmented value={day} onChange={setDay} options={(['A1', 'A2', 'P'] as SessionType[]).map((t) => ({ value: t, label: t }))} />
      <div className="px-1 text-sm text-muted">{SESSION_LABEL[day]} · tap an exercise to edit sets, comparison or remove it.</div>

      <Card className="divide-y divide-line">
        {slots.map((s, i) => {
          const ex = exercises.get(s.exerciseId)
          return (
            <div key={s.id} className="flex items-center gap-2 py-2 pl-4 pr-2">
              <button className="min-w-0 flex-1 py-1 text-left" onClick={() => setSlotSel(s.id)}>
                <div className="flex items-center gap-2">
                  <span className="w-5 shrink-0 text-xs text-muted">{i + 1}</span>
                  <span className={cx('truncate text-[15px]', !ex && 'text-danger')}>{ex?.name ?? 'Missing exercise'}</span>
                </div>
                <div className="ml-7 mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  <span>{s.setsMin === s.setsMax ? s.setsMin : `${s.setsMin}–${s.setsMax}`} sets</span>
                  {ex && (
                    <span>
                      · {ex.repMin}–{ex.repMax} reps
                    </span>
                  )}
                  {s.optional && <Badge>Optional</Badge>}
                  {ex?.warmup && <Badge>Warm-up</Badge>}
                  {s.compare !== 'any' && <Badge tone="info">{s.compare === 'variant' || day === 'P' ? `${day} only` : 'A days only'}</Badge>}
                </div>
              </button>
              <div className="flex shrink-0 flex-col">
                <button aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="h-8 w-9 rounded-lg text-muted active:bg-surface-2 disabled:opacity-20">
                  ▲
                </button>
                <button aria-label="Move down" disabled={i === slots.length - 1} onClick={() => move(i, 1)} className="h-8 w-9 rounded-lg text-muted active:bg-surface-2 disabled:opacity-20">
                  ▼
                </button>
              </div>
            </div>
          )
        })}
      </Card>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={() => setAdding(true)}>
          + Add to {day}
        </Button>
        <Button variant="outline" onClick={() => nav(`/exercise/new?addTo=${day}`)}>
          + New exercise
        </Button>
      </div>

      {blocks && blocks.length > 1 && (
        <>
          <SectionTitle>Past blocks</SectionTitle>
          <Card className="divide-y divide-line">
            {[...blocks]
              .reverse()
              .filter((b) => b.id !== block.id)
              .map((b) => (
                <PastBlock key={b.id} block={b} exercises={exercises} />
              ))}
          </Card>
        </>
      )}

      {sel && (
        <SlotSheet
          key={sel.id}
          slot={sel}
          day={day}
          ex={exercises.get(sel.exerciseId)}
          onClose={() => setSlotSel(null)}
          twinDay={twinOf(day, sel)}
          onChange={(next, alsoTwin) => {
            const twin = alsoTwin ? twinOf(day, sel) : null
            const updated = { ...block.templates, [day]: slots.map((s) => (s.id === sel.id ? next : s)) }
            if (twin) {
              // Mirror set counts and optional flag onto the same exercise in the other A day.
              updated[twin] = block.templates[twin].map((s) =>
                s.exerciseId === sel.exerciseId ? { ...s, setsMin: next.setsMin, setsMax: next.setsMax, optional: next.optional } : s,
              )
            }
            void saveTemplates(block.id, updated)
          }}
          onRemove={() => {
            void setSlots(slots.filter((s) => s.id !== sel.id))
            setSlotSel(null)
          }}
        />
      )}

      <ExercisePicker
        open={adding}
        onClose={() => setAdding(false)}
        title={`Add to ${day}`}
        onPick={(exId) =>
          setSlots([...slots, { id: newId(), exerciseId: exId, setsMin: 2, setsMax: 3, optional: false, compare: 'any' }])
        }
      />

      <ConfirmSheet
        open={confirmBlock}
        onClose={() => setConfirmBlock(false)}
        title={`Start Block ${block.number + 1}?`}
        message={`Block ${block.number}'s program is copied into a new block starting today, which you can then edit freely. All past sessions, charts and history are kept. The block and deload week counters reset.`}
        actions={[{ label: `Start Block ${block.number + 1}`, variant: 'primary', onClick: () => void startNewBlock() }]}
      />
    </div>
  )
}

function PastBlock({ block, exercises }: { block: Block; exercises: Map<string, Exercise> }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="px-4 py-3">
      <button className="flex w-full items-center justify-between text-left" onClick={() => setOpen(!open)}>
        <span className="text-sm font-medium">Block {block.number}</span>
        <span className="text-xs text-muted">
          {fmtShort(block.startDate)} – {block.endDate ? fmtShort(block.endDate) : '…'} {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <div className="mt-2 space-y-2 text-xs text-muted">
          {(['A1', 'A2', 'P'] as SessionType[]).map((t) => (
            <div key={t}>
              <span className="font-semibold text-ink">{t}: </span>
              {block.templates[t].map((s) => exercises.get(s.exerciseId)?.name ?? '?').join(' · ')}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function MiniStepper({ label, value, onChange, min = 1, max = 10 }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-sm">{label}</span>
      <div className="flex items-center gap-2">
        <Button size="sm" aria-label={`Decrease ${label}`} onClick={() => onChange(Math.max(min, value - 1))}>
          −
        </Button>
        <span className="tabular w-6 text-center text-lg font-bold">{value}</span>
        <Button size="sm" aria-label={`Increase ${label}`} onClick={() => onChange(Math.min(max, value + 1))}>
          +
        </Button>
      </div>
    </div>
  )
}

function SlotSheet({
  slot,
  day,
  ex,
  twinDay,
  onClose,
  onChange: emit,
  onRemove,
}: {
  slot: Slot
  day: SessionType
  ex: Exercise | undefined
  twinDay: SessionType | null
  onClose: () => void
  onChange: (s: Slot, alsoTwin: boolean) => void
  onRemove: () => void
}) {
  const [replace, setReplace] = useState(false)
  const [both, setBoth] = useState(true)
  const onChange = (s: Slot) => emit(s, both && !!twinDay)
  const nav = useNavigate()
  return (
    <Sheet open onClose={onClose} title={ex?.name ?? 'Exercise'}>
      <div className="space-y-4">
        {ex && <MuscleTags ex={ex} />}
        {twinDay && (
          <label className="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm">
            <input type="checkbox" checked={both} onChange={(e) => setBoth(e.target.checked)} className="h-4 w-4 accent-[#a3e635]" />
            Apply set changes to {twinDay} too
          </label>
        )}
        <MiniStepper label="Minimum sets" value={slot.setsMin} onChange={(v) => onChange({ ...slot, setsMin: v, setsMax: Math.max(v, slot.setsMax) })} />
        <MiniStepper label="Maximum sets" value={slot.setsMax} onChange={(v) => onChange({ ...slot, setsMax: v, setsMin: Math.min(v, slot.setsMin) })} />
        <div>
          <div className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Optional</div>
          <Segmented
            value={slot.optional ? 1 : 0}
            onChange={(v) => onChange({ ...slot, optional: v === 1 })}
            options={[
              { value: 0, label: 'Always' },
              { value: 1, label: 'Optional' },
            ]}
          />
        </div>
        <div>
          <div className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Compare progress against</div>
          <Segmented
            value={slot.compare}
            onChange={(v: CompareMode) => onChange({ ...slot, compare: v })}
            options={[
              { value: 'any' as CompareMode, label: 'Any session' },
              ...(day === 'P'
                ? [{ value: 'day' as CompareMode, label: 'P only' }]
                : [
                    { value: 'day' as CompareMode, label: 'A days' },
                    { value: 'variant' as CompareMode, label: `${day} only` },
                  ]),
            ]}
          />
          <div className="mt-1 text-xs text-muted">
            “Any session” keeps one progression history per exercise. Narrow it only if this exercise is done much more fatigued on some days.
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={() => setReplace(true)}>Replace exercise</Button>
          {ex && (
            <Button onClick={() => nav(`/exercise/${ex.id}/edit`)}>Edit exercise</Button>
          )}
        </div>
        <Button variant="danger" className="w-full" onClick={onRemove}>
          Remove from {day}
        </Button>
      </div>
      <ExercisePicker
        open={replace}
        onClose={() => setReplace(false)}
        title="Replace with"
        suggestedIds={ex?.fallbackIds ?? []}
        excludeIds={[slot.exerciseId]}
        createDefaults={ex}
        onPick={(exId) => emit({ ...slot, exerciseId: exId }, false)}
      />
    </Sheet>
  )
}

// ---------------------------------------------------------------- exercise library

function ExercisesTab() {
  const exercises = useExercises()
  const block = useCurrentBlock()
  const [q, setQ] = useState('')
  const nav = useNavigate()
  const inProgram = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const [t, slots] of Object.entries(block?.templates ?? {})) for (const s of slots) m.set(s.exerciseId, [...(m.get(s.exerciseId) ?? []), t])
    return m
  }, [block])
  const all = [...(exercises?.values() ?? [])].sort((a, b) => a.name.localeCompare(b.name))
  const ql = q.trim().toLowerCase()
  const list = all.filter((e) => !ql || e.name.toLowerCase().includes(ql))
  const active = list.filter((e) => !e.archived)
  const archived = list.filter((e) => e.archived)

  const Row = ({ e }: { e: Exercise }) => (
    <Link to={`/exercise/${e.id}/edit`} className="flex items-center gap-3 px-4 py-3 active:bg-surface-2">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px]">{e.name}</div>
        <div className="truncate text-xs text-muted">
          {e.repMin}–{e.repMax} reps · +{e.increment} {e.unit === 'plate' ? 'plate' : e.unit}
          {e.setupNote ? ' · 🔧' : ''}
        </div>
      </div>
      <div className="flex shrink-0 gap-1">
        {(inProgram.get(e.id) ?? []).map((t) => (
          <Badge key={t} tone={t === 'P' ? 'info' : 'accent'}>
            {t}
          </Badge>
        ))}
      </div>
    </Link>
  )

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <input className={inputCls} placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button variant="primary" className="shrink-0" onClick={() => nav('/exercise/new')}>
          + New
        </Button>
      </div>
      <Card className="divide-y divide-line">
        {active.map((e) => (
          <Row key={e.id} e={e} />
        ))}
      </Card>
      {archived.length > 0 && (
        <>
          <SectionTitle>Archived · history kept</SectionTitle>
          <Card className="divide-y divide-line opacity-70">
            {archived.map((e) => (
              <Row key={e.id} e={e} />
            ))}
          </Card>
        </>
      )}
    </div>
  )
}
