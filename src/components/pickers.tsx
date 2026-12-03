import { useMemo, useState } from 'react'
import type { Exercise, Muscle } from '../db/types'
import { MUSCLES, muscleLabel, type MuscleGroup } from '../lib/muscles'
import { saveExercise } from '../db/actions'
import { useExercises, useSettings } from '../db/hooks'
import { Badge, Button, Sheet, cx, inputCls } from './ui'

const GROUP_ORDER: MuscleGroup[] = ['Arms', 'Delts', 'Chest', 'Back', 'Abs', 'Legs', 'Prehab']

/** Multi-select muscle chips, grouped by body region. */
export function MusclePicker({
  value,
  onChange,
  disabled = [],
  tone = 'accent',
}: {
  value: Muscle[]
  onChange: (v: Muscle[]) => void
  disabled?: Muscle[]
  tone?: 'accent' | 'info'
}) {
  return (
    <div className="space-y-2">
      {GROUP_ORDER.map((g) => (
        <div key={g} className="flex flex-wrap items-center gap-1.5">
          <span className="w-14 shrink-0 text-[11px] uppercase tracking-wide text-muted">{g}</span>
          {MUSCLES.filter((m) => m.group === g).map((m) => {
            const on = value.includes(m.key)
            const off = disabled.includes(m.key)
            return (
              <button
                key={m.key}
                type="button"
                disabled={off}
                onClick={() => onChange(on ? value.filter((v) => v !== m.key) : [...value, m.key])}
                className={cx(
                  'h-8 rounded-lg border px-2.5 text-[13px] transition disabled:opacity-25',
                  on
                    ? tone === 'accent'
                      ? 'border-accent bg-accent/15 text-accent'
                      : 'border-info bg-info/15 text-info'
                    : 'border-line text-muted',
                )}
              >
                {m.label}
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}

export function MuscleTags({ ex, className }: { ex: Pick<Exercise, 'primary' | 'secondary'>; className?: string }) {
  return (
    <span className={cx('text-xs', className)}>
      <span className="text-ink/80">{ex.primary.map(muscleLabel).join(', ')}</span>
      {ex.secondary.length > 0 && <span className="text-muted"> · {ex.secondary.map(muscleLabel).join(', ')}</span>}
    </span>
  )
}

/** Searchable exercise list with optional suggested group and inline "create new". */
export function ExercisePicker({
  open,
  onClose,
  title,
  onPick,
  suggestedIds = [],
  suggestedLabel = 'Fallbacks',
  excludeIds = [],
  createDefaults,
}: {
  open: boolean
  onClose: () => void
  title: string
  onPick: (exerciseId: string, kind: 'suggested' | 'other' | 'created') => void | Promise<void>
  suggestedIds?: string[]
  suggestedLabel?: string
  excludeIds?: string[]
  createDefaults?: Partial<Pick<Exercise, 'repMin' | 'repMax' | 'increment' | 'unit'>>
}) {
  const exercises = useExercises()
  const settings = useSettings()
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [primary, setPrimary] = useState<Muscle[]>([])
  const [error, setError] = useState<string | null>(null)

  const all = useMemo(
    () =>
      [...(exercises?.values() ?? [])]
        .filter((e) => !e.archived && !excludeIds.includes(e.id))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [exercises, excludeIds],
  )
  const ql = q.trim().toLowerCase()
  const match = (e: Exercise) =>
    !ql || e.name.toLowerCase().includes(ql) || e.primary.some((m) => muscleLabel(m).toLowerCase().includes(ql))
  const suggested = suggestedIds.map((id) => exercises?.get(id)).filter((e): e is Exercise => !!e && !e.archived && match(e))
  const others = all.filter((e) => !suggestedIds.includes(e.id) && match(e))

  const close = () => {
    setQ('')
    setCreating(false)
    setName('')
    setPrimary([])
    setError(null)
    onClose()
  }

  const create = async () => {
    try {
      const ex = await saveExercise({
        name,
        primary,
        secondary: [],
        emphasis: '',
        repMin: createDefaults?.repMin ?? 8,
        repMax: createDefaults?.repMax ?? 12,
        increment: createDefaults?.increment ?? 5,
        unit: createDefaults?.unit ?? settings.defaultUnit,
        setupNote: '',
        fallbackIds: [],
        warmup: false,
        archived: false,
      })
      await onPick(ex.id, 'created')
      close()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const Row = ({ e, kind }: { e: Exercise; kind: 'suggested' | 'other' }) => (
    <button
      type="button"
      onClick={async () => {
        await onPick(e.id, kind)
        close()
      }}
      className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left active:bg-surface-2"
    >
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px]">{e.name}</div>
        <MuscleTags ex={e} />
      </div>
      {e.warmup && <Badge>Warm-up</Badge>}
    </button>
  )

  return (
    <Sheet open={open} onClose={close} title={title}>
      {creating ? (
        <div className="space-y-4">
          <input autoFocus className={inputCls} placeholder="Exercise name" value={name} onChange={(e) => setName(e.target.value)} />
          <div>
            <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Primary muscles (required)</div>
            <MusclePicker value={primary} onChange={setPrimary} />
          </div>
          <div className="text-xs text-muted">Rep range, increment and setup note can be edited later from Program → Exercises.</div>
          {error && <div className="text-sm text-danger">{error}</div>}
          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => setCreating(false)}>
              Back
            </Button>
            <Button variant="primary" className="flex-1" onClick={create}>
              Create & use
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <input className={inputCls} placeholder="Search exercises or muscles" value={q} onChange={(e) => setQ(e.target.value)} />
          {suggested.length > 0 && (
            <div>
              <div className="px-3 pb-1 text-xs font-semibold uppercase tracking-wider text-accent">{suggestedLabel}</div>
              {suggested.map((e) => (
                <Row key={e.id} e={e} kind="suggested" />
              ))}
            </div>
          )}
          <div>
            <div className="px-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted">All exercises</div>
            {others.map((e) => (
              <Row key={e.id} e={e} kind="other" />
            ))}
            {!others.length && <div className="px-3 py-2 text-sm text-muted">No matches.</div>}
          </div>
          <Button
            variant="outline"
            className="w-full"
            onClick={() => {
              setName(q)
              setCreating(true)
            }}
          >
            + Create new exercise{q ? ` “${q}”` : ''}
          </Button>
        </div>
      )}
    </Sheet>
  )
}
