import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { Badge, Button, Card, ConfirmSheet, Field, Page, Segmented, inputCls } from '../components/ui'
import { ExercisePicker, MusclePicker } from '../components/pickers'
import { useCurrentBlock, useExercises, useSettings } from '../db/hooks'
import {
  archiveExercise,
  deleteExercisePermanently,
  exerciseHistoryCount,
  saveExercise,
  saveTemplates,
  unarchiveExercise,
  validateExercise,
  type ExerciseDraft,
} from '../db/actions'
import { newId } from '../db/db'
import type { SessionType, Unit } from '../db/types'

const blank = (unit: Unit): ExerciseDraft => ({
  name: '',
  primary: [],
  secondary: [],
  emphasis: '',
  repMin: 8,
  repMax: 12,
  increment: 5,
  unit,
  setupNote: '',
  fallbackIds: [],
  warmup: false,
  archived: false,
})

export default function ExerciseEdit() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const addTo = params.get('addTo') as SessionType | null
  const nav = useNavigate()
  const exercises = useExercises()
  const settings = useSettings()
  const block = useCurrentBlock()
  const existing = id ? exercises?.get(id) : undefined
  const [d, setD] = useState<ExerciseDraft | null>(id ? null : blank(settings.defaultUnit))
  const [error, setError] = useState<string | null>(null)
  const [pickFallback, setPickFallback] = useState(false)
  const [confirm, setConfirm] = useState<null | { history: number }>(null)
  const goBack = () => ((window.history.state as { idx?: number } | null)?.idx ? nav(-1) : nav('/program?tab=exercises'))

  useEffect(() => {
    if (id && existing && !d) setD({ ...existing })
  }, [id, existing, d])

  if (!d) return null
  const set = <K extends keyof ExerciseDraft>(k: K, v: ExerciseDraft[K]) => setD({ ...d, [k]: v })

  const save = async () => {
    const err = validateExercise(d)
    if (err) return setError(err)
    const ex = await saveExercise(d)
    if (!id && addTo && block) {
      await saveTemplates(block.id, {
        ...block.templates,
        [addTo]: [...block.templates[addTo], { id: newId(), exerciseId: ex.id, setsMin: 2, setsMax: 3, optional: false, compare: 'any' }],
      })
    }
    goBack()
  }

  const onDelete = async () => {
    if (!id) return
    setConfirm({ history: await exerciseHistoryCount(id) })
  }

  return (
    <Page
      back
      title={id ? 'Edit exercise' : 'New exercise'}
      subtitle={addTo ? `Will be added to ${addTo}` : undefined}
      right={
        <Button size="sm" variant="primary" onClick={save}>
          Save
        </Button>
      }
    >
      {existing?.archived && (
        <Card className="flex items-center justify-between border-warn/40 p-3 text-sm">
          <span className="text-warn">Archived — hidden from programs, history kept.</span>
          <Button size="sm" onClick={() => unarchiveExercise(existing.id)}>
            Restore
          </Button>
        </Card>
      )}
      <Field label="Name">
        <input className={inputCls} value={d.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Cable Y-raise" />
      </Field>

      <Card className="space-y-4 p-4">
        <div>
          <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Primary muscles · 1 set each (required)</div>
          <MusclePicker value={d.primary} onChange={(v) => setD({ ...d, primary: v, secondary: d.secondary.filter((m) => !v.includes(m)) })} />
        </div>
        <div>
          <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Secondary muscles · ½ set each</div>
          <MusclePicker value={d.secondary} onChange={(v) => set('secondary', v)} disabled={d.primary} tone="info" />
        </div>
        <Field label="Emphasis (optional)" hint="Head or region this biases, e.g. “long head”.">
          <input className={inputCls} value={d.emphasis} onChange={(e) => set('emphasis', e.target.value)} />
        </Field>
      </Card>

      <Card className="space-y-4 p-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Rep range min">
            <input className={inputCls} inputMode="numeric" value={d.repMin || ''} onChange={(e) => set('repMin', Number(e.target.value) || 0)} />
          </Field>
          <Field label="Rep range max">
            <input className={inputCls} inputMode="numeric" value={d.repMax || ''} onChange={(e) => set('repMax', Number(e.target.value) || 0)} />
          </Field>
        </div>
        <Field label="Load unit" hint="Use “plate #” for machines labeled by pin number.">
          <Segmented
            value={d.unit}
            onChange={(v) => set('unit', v)}
            options={[
              { value: 'lb' as Unit, label: 'lb' },
              { value: 'kg' as Unit, label: 'kg' },
              { value: 'plate' as Unit, label: 'plate #' },
            ]}
          />
        </Field>
        <Field label="Load increment" hint="How much to add when every set hits the top of the range.">
          <div className="flex gap-2">
            <input className={inputCls} inputMode="decimal" value={d.increment || ''} onChange={(e) => set('increment', Number(e.target.value.replace(',', '.')) || 0)} />
            {(d.unit === 'plate' ? [1] : d.unit === 'kg' ? [1, 2.5, 5] : [2.5, 5, 10]).map((v) => (
              <Button key={v} size="md" variant={d.increment === v ? 'primary' : 'secondary'} onClick={() => set('increment', v)}>
                {v}
              </Button>
            ))}
          </div>
        </Field>
        <Field label="Warm-up">
          <Segmented
            value={d.warmup ? 1 : 0}
            onChange={(v) => set('warmup', v === 1)}
            options={[
              { value: 0, label: 'Working exercise' },
              { value: 1, label: 'Warm-up (not tracked)' },
            ]}
          />
        </Field>
      </Card>

      <Field label="Setup note" hint="Seat height, pin position, machine, grip — shown every time you log it.">
        <textarea rows={3} className={`${inputCls} h-auto py-2`} value={d.setupNote} onChange={(e) => set('setupNote', e.target.value)} />
      </Field>

      <Card className="space-y-2 p-4">
        <div className="text-xs font-medium uppercase tracking-wide text-muted">Fallbacks (offered first when swapping)</div>
        {d.fallbackIds.length === 0 && <div className="text-sm text-muted">None</div>}
        {d.fallbackIds.map((fid) => (
          <div key={fid} className="flex items-center gap-2">
            <span className="flex-1 text-sm">{exercises?.get(fid)?.name ?? 'Deleted exercise'}</span>
            <Button size="sm" variant="ghost" onClick={() => set('fallbackIds', d.fallbackIds.filter((f) => f !== fid))}>
              Remove
            </Button>
          </div>
        ))}
        <Button size="sm" variant="outline" onClick={() => setPickFallback(true)}>
          + Add fallback
        </Button>
      </Card>

      {error && <div className="rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}
      <Button variant="primary" size="lg" className="w-full" onClick={save}>
        Save exercise
      </Button>

      {existing && (
        <div className="space-y-2 pt-4">
          <div className="flex items-center gap-2 text-xs text-muted">
            Danger zone {existing.archived && <Badge tone="warn">Archived</Badge>}
          </div>
          {!existing.archived && (
            <Button variant="outline" className="w-full" onClick={async () => { await archiveExercise(existing.id); goBack() }}>
              Archive (keep history, hide from programs)
            </Button>
          )}
          <Button variant="danger" className="w-full" onClick={onDelete}>
            Delete exercise…
          </Button>
        </div>
      )}

      <ExercisePicker
        open={pickFallback}
        onClose={() => setPickFallback(false)}
        title="Add fallback"
        excludeIds={[...(id ? [id] : []), ...d.fallbackIds]}
        createDefaults={d}
        onPick={(fid) => setD((cur) => (cur ? { ...cur, fallbackIds: [...cur.fallbackIds, fid] } : cur))}
      />

      {existing && confirm && (
        <ConfirmSheet
          open
          onClose={() => setConfirm(null)}
          title={`Delete ${existing.name}?`}
          message={
            confirm.history > 0
              ? `This exercise has ${confirm.history} logged session${confirm.history === 1 ? '' : 's'}. Archive it to keep history and charts but hide it from programs, or delete it permanently along with all its logged sets.`
              : 'It has no logged history. It will also be removed from your program.'
          }
          actions={
            confirm.history > 0
              ? [
                  { label: 'Archive (keep history)', variant: 'primary', onClick: async () => { await archiveExercise(existing.id); nav('/program?tab=exercises') } },
                  { label: `Delete permanently (${confirm.history} sessions of data)`, variant: 'danger', onClick: async () => { await deleteExercisePermanently(existing.id); nav('/program?tab=exercises') } },
                ]
              : [{ label: 'Delete', variant: 'danger', onClick: async () => { await deleteExercisePermanently(existing.id); nav('/program?tab=exercises') } }]
          }
        />
      )}
    </Page>
  )
}
