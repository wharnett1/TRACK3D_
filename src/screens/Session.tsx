import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Badge, Button, Card, ConfirmSheet, Empty, Page, Segmented, Sheet, Stepper, cx, inputCls } from '../components/ui'
import { RecoveryChip, SESSION_LABEL, TypeBadge } from '../components/common'
import { ExercisePicker, MuscleTags } from '../components/pickers'
import { useEntriesFor, useExercises, useMetrics, useSession, useSessionEntries, useSessions, useSettings } from '../db/hooks'
import {
  addEntry,
  addSet,
  discardSession,
  finishSession,
  logSet,
  moveEntry,
  removeEntry,
  removeSet,
  saveExercise,
  setEntryNotes,
  setSkipped,
  swapEntry,
  unlogSet,
  updateSession,
} from '../db/actions'
import type { Entry, Exercise, JointFlags, Session, SetLog } from '../db/types'
import { fmtLong, fmtShort } from '../lib/dates'
import { fmtSet, fmtWeight, unitLabel } from '../lib/format'
import { comparableSet, computeTarget, didBeat, findPrevEntry, suggestSet, workingSets, type Target } from '../lib/training'
import { useNow, useWakeLock } from '../lib/hooks'

interface Row {
  entry: Entry
  ex: Exercise | undefined
  prev: Entry | null
  target: Target
}

export default function SessionScreen() {
  const { id } = useParams()
  const nav = useNavigate()
  const session = useSession(id)
  const entries = useSessionEntries(id)
  const exercises = useExercises()
  const sessions = useSessions()
  const metrics = useMetrics()
  const candidates = useEntriesFor(entries?.map((e) => e.exerciseId) ?? [])
  const now = useNow(30_000)
  const [setSel, setSetSel] = useState<{ entryId: string; index: number; carry?: number | null } | null>(null)
  const [swapFor, setSwapFor] = useState<string | null>(null)
  const [noteFor, setNoteFor] = useState<string | null>(null)
  const [entryNoteFor, setEntryNoteFor] = useState<string | null>(null)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [reordering, setReordering] = useState(false)
  const [adding, setAdding] = useState(false)
  const [details, setDetails] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const active = session?.status === 'active'
  useWakeLock(!!active)

  const sessionMap = useMemo(() => new Map((sessions ?? []).map((s) => [s.id, s])), [sessions])

  const rows: Row[] = useMemo(() => {
    if (!entries || !session) return []
    return entries.map((entry) => {
      const ex = exercises?.get(entry.exerciseId)
      const prev = candidates
        ? findPrevEntry(candidates, sessionMap, {
            exerciseId: entry.exerciseId,
            sessionId: entry.sessionId,
            sessionType: session.type,
            compare: entry.compare,
            startedAt: session.startedAt,
          })
        : null
      // Warm-ups aren't progressed: just prefill whatever was done last time.
      const prevTop = prev ? Math.max(...workingSets(prev.sets).map((s) => s.weight)) : null
      const target: Target = !ex
        ? { kind: 'first' }
        : ex.warmup
          ? prevTop != null
            ? { kind: 'beat', weight: prevTop, belowRange: false, underRange: 0, mixed: false }
            : { kind: 'first' }
          : computeTarget(ex, prev?.sets)
      return { entry, ex, prev, target }
    })
  }, [entries, exercises, candidates, sessionMap, session])

  // The first unfinished exercise is highlighted as "current".
  // "Current" = the first exercise that still needs sets, starting from the last
  // one you logged (so doing fewer sets than planned and moving on doesn't leave
  // you stuck on the earlier exercise). Wraps around to anything left behind.
  const needsWork = (r: Row) =>
    !r.entry.skipped && !r.entry.optional && r.entry.sets.filter((x) => x.done).length < r.entry.setsMin && r.entry.sets.some((x) => !x.done)
  const lastLogged = rows.reduce((idx, r, i) => (r.entry.sets.some((x) => x.done) ? i : idx), -1)
  const currentId = (rows.slice(Math.max(0, lastLogged)).find(needsWork) ?? rows.find(needsWork))?.entry.id
  // The most recently logged exercise stays open so an optional extra set is one tap away.
  const recentId = rows.reduce<{ id?: string; at: number }>(
    (best, r) => {
      const at = Math.max(0, ...r.entry.sets.map((s) => (s.done ? (s.at ?? 0) : 0)))
      return at > best.at ? { id: r.entry.id, at } : best
    },
    { at: 0 },
  ).id

  if (session === undefined || entries === undefined) return null
  if (session === null || session.deleted)
    return (
      <Page title="Session" back="/">
        <Empty>This session was deleted.</Empty>
      </Page>
    )

  const loggedSets = rows.reduce((n, r) => n + (r.ex?.warmup ? 0 : workingSets(r.entry.sets).length), 0)
  const minutes = Math.round(((session.endedAt ?? now) - session.startedAt) / 60000)
  const sel = setSel ? rows.find((r) => r.entry.id === setSel.entryId) : undefined
  const swapRow = swapFor ? rows.find((r) => r.entry.id === swapFor) : undefined
  const noteEx = noteFor ? exercises?.get(noteFor) : undefined

  return (
    <Page
      back="/"
      title={
        <span className="flex items-center gap-2">
          <TypeBadge type={session.type} /> {SESSION_LABEL[session.type]}
        </span>
      }
      subtitle={`${fmtLong(session.date)} · ${minutes} min · ${loggedSets} sets${session.deload ? ' · Deload' : ''}${active ? '' : ' · Completed'}`}
      right={
        active ? (
          <Button size="sm" variant="primary" onClick={() => setDetails(true)}>
            Finish
          </Button>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => setDetails(true)}>
            Details
          </Button>
        )
      }
    >
      {(() => {
        const m = metrics?.get(session.date)
        if (!m || m.recovery == null) return null
        return (
          <div className="flex flex-wrap items-center gap-2 px-1 text-xs text-muted">
            <RecoveryChip value={m.recovery} long />
            {m.hrv != null && <span>HRV {Math.round(m.hrv)} ms</span>}
            {m.sleepHours != null && <span>· Sleep {m.sleepHours} h</span>}
            {m.recovery < 34 && <span className="text-warn">· Low recovery — keep sets honest, skip extras if joints complain</span>}
          </div>
        )
      })()}
      {session.deload && (
        <div className="rounded-xl bg-info/10 px-3 py-2 text-sm text-info">
          Deload session — go lighter / fewer sets. It won't become a target to beat.
        </div>
      )}

      {rows.map((r, i) => (
        <EntryCard
          key={r.entry.id}
          n={i + 1}
          row={r}
          current={r.entry.id === currentId}
          recent={r.entry.id === recentId}
          onSet={(index) => setSetSel({ entryId: r.entry.id, index })}
          onSwap={() => setSwapFor(r.entry.id)}
          onNote={() => r.ex && setNoteFor(r.ex.id)}
          onMenu={() => setMenuFor(r.entry.id)}
        />
      ))}

      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={() => setAdding(true)}>
          + Add exercise
        </Button>
        <Button variant="outline" onClick={() => setReordering(true)} disabled={rows.length < 1}>
          ↕︎ Reorder / remove
        </Button>
      </div>

      {active ? (
        <div className="grid grid-cols-2 gap-2 pt-2">
          <Button variant="danger" onClick={() => setConfirmDiscard(true)}>
            Discard
          </Button>
          <Button variant="primary" onClick={() => setDetails(true)}>
            Finish session
          </Button>
        </div>
      ) : (
        <Button variant="danger" className="w-full" onClick={() => setConfirmDiscard(true)}>
          Delete session
        </Button>
      )}

      {active && (
        <RestBar
          rows={rows}
          currentId={currentId}
          onLog={(entryId, index) => setSetSel({ entryId, index })}
          onFinish={() => setDetails(true)}
        />
      )}

      {sel && sel.ex && (
        <SetSheet
          key={`${sel.entry.id}-${setSel!.index}`}
          row={sel}
          index={setSel!.index}
          onClose={() => setSetSel(null)}
          carry={setSel!.carry}
          onIndex={(index, carry) => setSetSel({ entryId: sel.entry.id, index, carry })}
        />
      )}

      <ExercisePicker
        open={!!swapRow}
        onClose={() => setSwapFor(null)}
        title={swapRow?.entry.swappedFromId ? 'Swap exercise (or restore)' : 'Swap exercise'}
        suggestedIds={
          swapRow
            ? [
                ...(swapRow.entry.swappedFromId ? [swapRow.entry.swappedFromId] : []),
                ...(exercises?.get(swapRow.entry.swappedFromId ?? swapRow.entry.exerciseId)?.fallbackIds ?? []),
              ]
            : []
        }
        suggestedLabel={swapRow?.entry.swappedFromId ? 'Original & fallbacks' : 'Defined fallbacks'}
        excludeIds={swapRow ? [swapRow.entry.exerciseId] : []}
        createDefaults={swapRow?.ex}
        onPick={async (exId, kind) => {
          if (!swapRow) return
          await swapEntry(swapRow.entry.id, exId, kind === 'suggested' ? 'fallback' : 'adhoc')
        }}
      />

      <ExercisePicker open={adding} onClose={() => setAdding(false)} title="Add exercise" onPick={(exId) => addEntry(session.id, exId)} />

      {noteEx && <SetupNoteSheet ex={noteEx} onClose={() => setNoteFor(null)} />}
      {(() => {
        const i = menuFor ? rows.findIndex((x) => x.entry.id === menuFor) : -1
        return i >= 0 ? (
          <EntryMenuSheet
            key={rows[i].entry.id}
            row={rows[i]}
            first={i === 0}
            last={i === rows.length - 1}
            onClose={() => setMenuFor(null)}
            onNote={() => {
              setMenuFor(null)
              setEntryNoteFor(rows[i].entry.id)
            }}
            onReorder={() => {
              setMenuFor(null)
              setReordering(true)
            }}
          />
        ) : null
      })()}
      <ReorderSheet open={reordering} rows={rows} onClose={() => setReordering(false)} />
      {(() => {
        const r = entryNoteFor ? rows.find((x) => x.entry.id === entryNoteFor) : undefined
        return r ? <EntryNoteSheet key={r.entry.id} entry={r.entry} name={r.ex?.name ?? ''} onClose={() => setEntryNoteFor(null)} /> : null
      })()}

      <DetailsSheet
        open={details}
        onClose={() => setDetails(false)}
        session={session}
        rows={rows}
        onDone={() => {
          setDetails(false)
          if (active) nav(`/?done=${session.id}`)
        }}
      />

      <ConfirmSheet
        open={confirmDiscard}
        onClose={() => setConfirmDiscard(false)}
        title={active ? 'Discard this session?' : 'Delete this session?'}
        message={`${loggedSets} logged set${loggedSets === 1 ? '' : 's'} will be removed from history and charts.`}
        actions={[
          {
            label: active ? 'Discard session' : 'Delete session',
            variant: 'danger',
            onClick: async () => {
              await discardSession(session.id)
              nav('/')
            },
          },
        ]}
      />
    </Page>
  )
}

// ----------------------------------------------------------------------------

const fmtClock = (ms: number) => {
  const sec = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(sec / 60)
  return `${m}:${String(sec % 60).padStart(2, '0')}`
}

/** Thumb-zone bar: time since the last logged set and a one-tap "log next set". */
function RestBar({
  rows,
  currentId,
  onLog,
  onFinish,
}: {
  rows: Row[]
  currentId: string | undefined
  onLog: (entryId: string, index: number) => void
  onFinish: () => void
}) {
  const now = useNow(1000)
  const lastAt = Math.max(0, ...rows.flatMap((r) => r.entry.sets.map((s) => (s.done ? (s.at ?? 0) : 0))))
  const cur = rows.find((r) => r.entry.id === currentId)
  const nextIndex = cur ? cur.entry.sets.findIndex((s) => !s.done) : -1
  const rest = lastAt ? now - lastAt : null
  const restTone = rest == null ? 'text-muted' : rest < 90_000 ? 'text-warn' : rest < 240_000 ? 'text-accent' : 'text-muted'
  return (
    <div className="pb-safe vv-pin fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg/95 backdrop-blur">
      <div className="mx-auto flex max-w-xl items-center gap-3 px-4 pt-2">
        <div className="w-20 shrink-0">
          <div className="text-[10px] uppercase tracking-wide text-muted">Rest</div>
          <div className={cx('tabular text-xl font-bold', restTone)}>{rest == null ? '—' : fmtClock(rest)}</div>
        </div>
        {cur && cur.ex && nextIndex >= 0 ? (
          <Button variant="primary" size="lg" className="min-w-0 flex-1 justify-between" onClick={() => onLog(cur.entry.id, nextIndex)}>
            <span className="truncate text-left text-base">
              {cur.ex.name}
              <span className="block text-xs font-medium opacity-70">Set {nextIndex + 1}</span>
            </span>
            <span aria-hidden>›</span>
          </Button>
        ) : (
          <Button variant="primary" size="lg" className="flex-1" onClick={onFinish}>
            All planned sets done · Finish
          </Button>
        )}
      </div>
    </div>
  )
}

function TargetLine({ ex, target, entry, prev }: { ex: Exercise; target: Target; entry: Entry; prev: Entry | null }) {
  if (ex.warmup) return <div className="text-xs text-muted">Warm-up · not tracked for progression</div>
  const cur = workingSets(entry.sets)
  if (target.kind === 'increase') {
    const hit = cur.some((s) => s.weight >= target.to)
    return (
      <div className={cx('inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-semibold', hit ? 'bg-accent text-accent-ink' : 'bg-accent/15 text-accent')}>
        {hit ? '✓ New load' : '↑ Increase weight'} · {fmtWeight(target.to, ex.unit)}
      </div>
    )
  }
  if (target.kind === 'beat') {
    const beat = prev ? didBeat(prev.sets, entry.sets) : false
    const total = prev ? workingSets(prev.sets).length : 0
    return (
      <div className="space-y-1">
        <div className={cx('inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-semibold', beat ? 'bg-accent text-accent-ink' : 'bg-warn/15 text-warn')}>
          {beat
            ? '✓ Beat last time'
            : target.mixed
              ? 'Beat last time · +1 rep at the same weight on any set'
              : `Beat last time · ${fmtWeight(target.weight, ex.unit)}, +1 rep on any set`}
        </div>
        {target.belowRange ? (
          <div className="text-xs text-danger">All sets were under {ex.repMin} reps last time — consider less weight.</div>
        ) : target.underRange > 0 ? (
          <div className="text-xs text-muted">
            {target.underRange} of {total} sets were under {ex.repMin} reps last time — those don't count toward adding weight.
          </div>
        ) : null}
      </div>
    )
  }
  const ctx = entry.compare === 'any' ? '' : entry.compare === 'variant' ? `${entry.sessionType} ` : entry.sessionType === 'P' ? 'P ' : 'A-day '
  return (
    <div className="text-xs text-muted">
      {ctx ? `No previous ${ctx}session` : 'First time'} — find a weight for {ex.repMin}–{ex.repMax} reps.
    </div>
  )
}

function EntryCard({
  n,
  row,
  current,
  recent,
  onSet,
  onSwap,
  onNote,
  onMenu,
}: {
  n: number
  row: Row
  current: boolean
  recent: boolean
  onSet: (i: number) => void
  onSwap: () => void
  onNote: () => void
  onMenu: () => void
}) {
  const { entry, ex, prev, target } = row
  const exercises = useExercises()
  const doneCount = entry.sets.filter((s) => s.done).length
  const complete = doneCount > 0 && (doneCount >= entry.setsMin || entry.sets.every((x) => x.done))
  const [open, setOpen] = useState<boolean | null>(null)
  // Only the current exercise (and the one just logged, if it has sets left) is
  // expanded by default, so the session reads as a checklist. Tapping a header toggles it.
  const expanded = open ?? (current || (recent && entry.sets.some((s) => !s.done)) || (doneCount > 0 && !complete))

  if (!ex) {
    return (
      <Card className="p-4 text-sm text-muted">
        Exercise was deleted.{' '}
        <button className="text-danger" onClick={() => removeEntry(entry.id)}>
          Remove
        </button>
      </Card>
    )
  }

  if (entry.skipped) {
    return (
      <Card className="flex items-center gap-3 px-4 py-3 opacity-60">
        <span className="w-5 text-center text-sm text-muted">{n}</span>
        <span className="flex-1 truncate text-sm line-through">{ex.name}</span>
        <Button size="sm" variant="ghost" onClick={() => setSkipped(entry.id, false)}>
          Undo skip
        </Button>
      </Card>
    )
  }

  const swappedFrom = entry.swappedFromId ? exercises?.get(entry.swappedFromId) : undefined
  const sugAt = (i: number) => {
    const s = suggestSet(target, prev?.sets, i, ex)
    const before = i > 0 ? entry.sets[i - 1] : undefined
    return { weight: before?.done ? before.weight : s.weight, reps: s.reps }
  }

  return (
    <Card className={cx('overflow-hidden', current && 'border-accent/60 shadow-[0_0_0_1px_rgba(163,230,53,0.25)]')}>
      <button type="button" className="flex w-full items-start gap-3 px-4 pb-2 pt-3 text-left" onClick={() => setOpen(!expanded)}>
        <span
          className={cx(
            'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold',
            complete ? 'bg-accent text-accent-ink' : current ? 'bg-ink text-bg' : 'bg-surface-2 text-muted',
          )}
        >
          {complete ? '✓' : n}
        </span>
        <div className="min-w-0 flex-1">
          <div className="font-semibold leading-snug">{ex.name}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
            <span>
              {entry.setsMin === entry.setsMax ? entry.setsMin : `${entry.setsMin}–${entry.setsMax}`} × {ex.repMin}–{ex.repMax}
            </span>
            {entry.optional && <Badge>Optional</Badge>}
            {ex.warmup && <Badge>Warm-up</Badge>}
            {entry.compare !== 'any' && (
              <Badge tone="info">{entry.compare === 'variant' || entry.sessionType === 'P' ? `${entry.sessionType} only` : 'A days only'}</Badge>
            )}
            {swappedFrom && <Badge tone="warn">{entry.swapKind === 'fallback' ? 'Fallback' : 'Sub'}</Badge>}
          </div>
          {!expanded && doneCount > 0 && (
            <div className="tabular mt-1 text-sm text-ink/80">
              {workingSets(entry.sets)
                .map((s) => fmtSet(s, ex.unit))
                .join('  ·  ')}
            </div>
          )}
          {!expanded && doneCount === 0 && (
            <div className="tabular mt-1 truncate text-xs text-muted">
              {entry.optional
                ? 'Optional · tap to open'
                : ex.warmup
                  ? 'Warm-up'
                  : target.kind === 'increase'
                    ? `↑ Increase to ${fmtWeight(target.to, ex.unit)}`
                    : prev
                      ? `Last: ${workingSets(prev.sets).map((s) => fmtSet(s, ex.unit)).join(' · ')}`
                      : 'First time'}
            </div>
          )}
        </div>
        <span className="mt-1 text-muted">{expanded ? '▾' : '▸'}</span>
      </button>

      {expanded && (
        <div className="space-y-2.5 px-4 pb-3">
          {swappedFrom && <div className="text-xs text-warn">Swapped from {swappedFrom.name}</div>}
          <button
            type="button"
            onClick={onNote}
            className={cx(
              'w-full rounded-lg border border-dashed px-3 py-2 text-left text-[13px]',
              ex.setupNote ? 'border-line bg-surface-2/50 text-ink/90' : 'border-line text-muted',
            )}
          >
            <span className="mr-1">🔧</span>
            {ex.setupNote || 'Add setup note (seat, pin, grip…)'}
          </button>

          <div className="tabular text-[13px] text-muted">
            {prev ? (
              <>
                <span className="text-ink/70">
                  Last {prev.sessionType} · {fmtShort(prev.date)}:
                </span>{' '}
                {workingSets(prev.sets)
                  .map((s) => fmtSet(s, ex.unit, true))
                  .join(' · ')}
              </>
            ) : null}
          </div>

          <TargetLine ex={ex} target={target} entry={entry} prev={prev} />

          <div className="space-y-1.5 pt-1">
            {entry.sets.map((s, i) => (
              <SetRow
                key={i}
                i={i}
                set={s}
                unit={ex.unit}
                extra={i >= entry.setsMin}
                suggestion={sugAt(i)}
                prevSet={comparableSet(prev?.sets, entry.sets, i, s.done ? s.weight : null)}
                onClick={() => onSet(i)}
              />
            ))}
          </div>

          <div className="flex gap-2 pt-1">
            <Button size="sm" variant="secondary" className="flex-1" onClick={() => addSet(entry.id)}>
              + Set
            </Button>
            <Button size="sm" variant="secondary" className="flex-1" onClick={onSwap}>
              ⇄ Swap
            </Button>
            <Button size="sm" variant="secondary" className="flex-1" onClick={() => setSkipped(entry.id, true)}>
              Skip
            </Button>
            <Button size="sm" variant="secondary" aria-label="More: note, move, remove" onClick={onMenu}>
              ⋯
            </Button>
          </div>
          {entry.notes && <div className="text-xs italic text-muted">“{entry.notes}”</div>}
          <Link to={`/exercise/${ex.id}`} className="block pt-1 text-center text-xs text-muted">
            <MuscleTags ex={ex} /> · history →
          </Link>
        </div>
      )}
    </Card>
  )
}

function SetRow({
  i,
  set,
  unit,
  extra,
  suggestion,
  prevSet,
  onClick,
}: {
  i: number
  set: SetLog
  unit: Exercise['unit']
  extra: boolean
  suggestion: { weight: number | null; reps: number | null }
  prevSet?: { weight: number; reps: number }
  onClick: () => void
}) {
  const delta =
    set.done && prevSet && set.reps != null && set.weight != null
      ? set.weight > prevSet.weight
        ? '↑'
        : set.weight === prevSet.weight && set.reps > prevSet.reps
          ? `+${set.reps - prevSet.reps}`
          : set.weight === prevSet.weight && set.reps < prevSet.reps
            ? `${set.reps - prevSet.reps}`
            : ''
      : ''
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'flex h-12 w-full items-center gap-3 rounded-xl border px-3 text-left transition',
        set.done ? 'border-accent/30 bg-accent/10' : 'border-line bg-bg active:bg-surface-2',
      )}
    >
      <span className={cx('w-10 text-xs', set.done ? 'text-accent' : 'text-muted')}>
        Set {i + 1}
        {extra && !set.done && <span className="block text-[10px] leading-none">opt.</span>}
      </span>
      <span className={cx('tabular flex-1 text-lg font-semibold', !set.done && 'text-muted/50')}>
        {set.done ? fmtSet(set, unit) : suggestion.weight != null ? fmtSet(suggestion as SetLog, unit) : <span className="text-base font-medium">Tap to log</span>}
        {set.done && set.rir != null && <span className="ml-2 text-xs font-normal text-muted">RIR {set.rir}</span>}
      </span>
      {delta && <span className={cx('text-xs font-bold', delta.startsWith('-') ? 'text-danger' : 'text-accent')}>{delta}</span>}
      <span className={cx('flex h-7 w-7 items-center justify-center rounded-full text-sm', set.done ? 'bg-accent text-accent-ink' : 'border border-line text-muted')}>
        {set.done ? '✓' : ''}
      </span>
    </button>
  )
}

const RIR_OPTIONS: { value: number; label: string }[] = [
  { value: -1, label: '–' },
  { value: 0, label: '0' },
  { value: 1, label: '1' },
  { value: 2, label: '2' },
  { value: 3, label: '3' },
  { value: 4, label: '4+' },
]

function SetSheet({
  row,
  index,
  carry,
  onClose,
  onIndex,
}: {
  row: Row
  index: number
  /** Weight just logged on the previous set (the live query may not have caught up yet). */
  carry?: number | null
  onClose: () => void
  onIndex: (i: number, carry: number | null) => void
}) {
  const { entry, prev, target } = row
  const ex = row.ex!
  const set = entry.sets[index] as SetLog | undefined
  const sug = suggestSet(target, prev?.sets, index, ex)
  const before = index > 0 ? entry.sets[index - 1] : undefined
  const [weight, setWeight] = useState<number | null>(set?.done ? set.weight : carry != null ? carry : before?.done ? before.weight : sug.weight)
  const [reps, setReps] = useState<number | null>(set?.done ? set.reps : sug.reps)
  const [rir, setRir] = useState<number>(set?.rir ?? -1)
  // Measure against last time's set at the same weight (mixed loads), else the same position.
  const prevSet = comparableSet(prev?.sets, entry.sets, index, weight)

  const save = async () => {
    if (weight == null || reps == null) return
    await logSet(entry.id, index, { weight, reps, rir: rir < 0 ? null : rir })
    const next = entry.sets.findIndex((s, i) => i > index && !s.done)
    if (next >= 0 && !set?.done) onIndex(next, weight)
    else onClose()
  }

  let compare = ''
  if (prevSet && weight != null && reps != null) {
    if (weight > prevSet.weight) compare = `+${weight - prevSet.weight} ${unitLabel(ex.unit)} vs last`
    else if (weight === prevSet.weight) compare = reps > prevSet.reps ? `+${reps - prevSet.reps} rep vs last ✓` : reps === prevSet.reps ? 'Matches last time' : `${reps - prevSet.reps} reps vs last`
    else compare = `Lighter than last (${fmtSet(prevSet, ex.unit)})`
  }

  return (
    <Sheet open onClose={onClose} title={`${ex.name}`}>
      <div className="space-y-4">
        <div className="flex items-center justify-between text-sm">
          <span className="font-semibold">
            Set {index + 1}
            {index >= entry.setsMin && <span className="font-normal text-muted"> (optional)</span>}
          </span>
          <span className="tabular text-muted">{prevSet ? `Last: ${fmtSet(prevSet, ex.unit, true)}` : `Target ${ex.repMin}–${ex.repMax} reps`}</span>
        </div>
        {target.kind === 'increase' && (
          <div className="rounded-lg bg-accent/10 px-3 py-2 text-sm text-accent">
            All sets hit {ex.repMax}+ last time → go up to {fmtWeight(target.to, ex.unit)}.
          </div>
        )}
        <Stepper label={`Weight (${unitLabel(ex.unit)})`} value={weight} onChange={setWeight} step={ex.increment} decimal />
        <Stepper label="Reps" value={reps} onChange={setReps} step={1} />
        <div>
          <div className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Reps in reserve (optional)</div>
          <Segmented options={RIR_OPTIONS} value={rir} onChange={setRir} />
        </div>
        <div className="h-5 text-center text-sm text-muted">{compare}</div>
        <Button variant="primary" size="lg" className="w-full" disabled={weight == null || reps == null} onClick={save}>
          {set?.done ? 'Update set' : 'Log set'}
        </Button>
        <div className="flex gap-2">
          {set?.done && (
            <Button
              variant="ghost"
              size="sm"
              className="flex-1"
              onClick={async () => {
                await unlogSet(entry.id, index)
                onClose()
              }}
            >
              Mark not done
            </Button>
          )}
          {entry.sets.length > 1 && (
            <Button
              variant="ghost"
              size="sm"
              className="flex-1 text-danger"
              onClick={async () => {
                await removeSet(entry.id, index)
                onClose()
              }}
            >
              Remove set
            </Button>
          )}
        </div>
      </div>
    </Sheet>
  )
}

const loggedCount = (e: Entry) => e.sets.filter((s) => s.done).length
const ONLY_TODAY = 'Only changes this session — your program stays the same.'

/** Per-exercise menu: note, move, remove. */
function EntryMenuSheet({
  row,
  first,
  last,
  onClose,
  onNote,
  onReorder,
}: {
  row: Row
  first: boolean
  last: boolean
  onClose: () => void
  onNote: () => void
  onReorder: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  const logged = loggedCount(row.entry)
  const remove = async () => {
    if (logged && !confirm) return setConfirm(true)
    await removeEntry(row.entry.id)
    onClose()
  }
  return (
    <Sheet open onClose={onClose} title={row.ex?.name ?? 'Exercise'}>
      <div className="space-y-2">
        <Button variant="secondary" size="lg" className="w-full justify-start" onClick={onNote}>
          ✎ Note for today{row.entry.notes ? ' (edit)' : ''}
        </Button>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" size="lg" disabled={first} onClick={() => moveEntry(row.entry.id, -1)}>
            ▲ Move up
          </Button>
          <Button variant="secondary" size="lg" disabled={last} onClick={() => moveEntry(row.entry.id, 1)}>
            ▼ Move down
          </Button>
        </div>
        <Button variant="secondary" size="lg" className="w-full justify-start" onClick={onReorder}>
          ↕︎ Reorder all exercises…
        </Button>
        <Button variant="danger" size="lg" className="w-full" onClick={remove}>
          {confirm ? `Remove — deletes ${logged} logged set${logged === 1 ? '' : 's'}` : 'Remove from this session'}
        </Button>
        <div className="pt-1 text-center text-xs text-muted">{ONLY_TODAY}</div>
      </div>
    </Sheet>
  )
}

/** Today's exercise list with move up / down and remove. */
function ReorderSheet({ open, rows, onClose }: { open: boolean; rows: Row[]; onClose: () => void }) {
  const [confirmId, setConfirmId] = useState<string | null>(null)
  return (
    <Sheet open={open} onClose={onClose} title="Reorder / remove">
      <div className="space-y-2">
        <div className="text-xs text-muted">{ONLY_TODAY}</div>
        {rows.map((r, i) => {
          const logged = loggedCount(r.entry)
          if (confirmId === r.entry.id)
            return (
              <div key={r.entry.id} className="flex items-center gap-2 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2">
                <span className="min-w-0 flex-1 text-sm">
                  Remove <b>{r.ex?.name ?? 'exercise'}</b>
                  {logged ? ` and its ${logged} logged set${logged === 1 ? '' : 's'}` : ''}?
                </span>
                <Button size="sm" variant="ghost" onClick={() => setConfirmId(null)}>
                  Keep
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    await removeEntry(r.entry.id)
                    setConfirmId(null)
                  }}
                >
                  Remove
                </Button>
              </div>
            )
          return (
            <div key={r.entry.id} className="flex items-center gap-2 rounded-xl border border-line bg-bg py-1 pl-3 pr-1">
              <span className="w-5 shrink-0 text-center text-xs text-muted">{i + 1}</span>
              <span className={cx('min-w-0 flex-1', r.entry.skipped && 'line-through opacity-60')}>
                <span className="line-clamp-2 block text-sm font-medium leading-snug">{r.ex?.name ?? 'Deleted exercise'}</span>
                <span className="block text-[11px] text-muted">
                  {logged ? `${logged} set${logged === 1 ? '' : 's'} logged` : r.entry.skipped ? 'Skipped' : 'Not started'}
                </span>
              </span>
              <button
                type="button"
                aria-label={`Move ${r.ex?.name ?? 'exercise'} up`}
                disabled={i === 0}
                onClick={() => moveEntry(r.entry.id, -1)}
                className="h-11 w-11 shrink-0 rounded-lg text-lg active:bg-surface-2 disabled:opacity-25"
              >
                ▲
              </button>
              <button
                type="button"
                aria-label={`Move ${r.ex?.name ?? 'exercise'} down`}
                disabled={i === rows.length - 1}
                onClick={() => moveEntry(r.entry.id, 1)}
                className="h-11 w-11 shrink-0 rounded-lg text-lg active:bg-surface-2 disabled:opacity-25"
              >
                ▼
              </button>
              <button
                type="button"
                aria-label={`Remove ${r.ex?.name ?? 'exercise'}`}
                onClick={() => setConfirmId(r.entry.id)}
                className="h-11 w-11 shrink-0 rounded-lg text-lg text-danger active:bg-danger/10"
              >
                ✕
              </button>
            </div>
          )
        })}
        <Button variant="primary" size="lg" className="w-full" onClick={onClose}>
          Done
        </Button>
      </div>
    </Sheet>
  )
}

function EntryNoteSheet({ entry, name, onClose }: { entry: Entry; name: string; onClose: () => void }) {
  const [note, setNote] = useState(entry.notes)
  return (
    <Sheet open onClose={onClose} title="Note for today">
      <div className="space-y-3">
        <div className="text-sm text-muted">{name} — saved with this session only (shown in the exercise's history).</div>
        <textarea autoFocus rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Grip slipped on set 3, shoulder felt tight…" className={`${inputCls} h-auto py-2`} />
        <Button
          variant="primary"
          className="w-full"
          onClick={async () => {
            await setEntryNotes(entry.id, note.trim())
            onClose()
          }}
        >
          Save note
        </Button>
      </div>
    </Sheet>
  )
}

function SetupNoteSheet({ ex, onClose }: { ex: Exercise; onClose: () => void }) {
  const [note, setNote] = useState(ex.setupNote)
  return (
    <Sheet open onClose={onClose} title="Setup note">
      <div className="space-y-3">
        <div className="text-sm text-muted">{ex.name} — saved to the exercise, shown every session.</div>
        <textarea
          autoFocus
          rows={4}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Seat 4, back pad 2, cable pin at 7, neutral grip…"
          className={`${inputCls} h-auto py-2`}
        />
        <Button
          variant="primary"
          className="w-full"
          onClick={async () => {
            await saveExercise({ ...ex, setupNote: note.trim() })
            onClose()
          }}
        >
          Save note
        </Button>
      </div>
    </Sheet>
  )
}

function DetailsSheet({
  open,
  onClose,
  session,
  rows,
  onDone,
}: {
  open: boolean
  onClose: () => void
  session: Session
  rows: Row[]
  onDone: () => void
}) {
  const jointDefs = useSettings().joints
  const [joints, setJoints] = useState<JointFlags>(session.joints)
  const [deload, setDeload] = useState(session.deload)
  const [notes, setNotes] = useState(session.notes)
  const [date, setDate] = useState(session.date)
  // Reset the form only when the sheet opens, not when a sync echo updates the row.
  useEffect(() => {
    if (open) {
      setJoints(session.joints)
      setDeload(session.deload)
      setNotes(session.notes)
      setDate(session.date)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const active = session.status === 'active'

  const tracked = rows.filter((r) => r.ex && !r.ex.warmup && workingSets(r.entry.sets).length)
  const increases = tracked.filter((r) => r.target.kind === 'increase' && workingSets(r.entry.sets).some((s) => s.weight >= (r.target as { to: number }).to)).length
  const beats = tracked.filter((r) => r.target.kind === 'beat' && r.prev && didBeat(r.prev.sets, r.entry.sets)).length
  const comparable = tracked.filter((r) => r.target.kind !== 'first').length

  return (
    <Sheet open={open} onClose={onClose} title={active ? 'Finish session' : 'Session details'}>
      <div className="space-y-5">
        <div className="grid grid-cols-3 gap-2 text-center">
          <Stat label="Exercises" value={tracked.length} />
          <Stat label="Progressed" value={`${increases + beats}/${comparable}`} />
          <Stat label="New loads" value={increases} />
        </div>
        {jointDefs.length > 0 && (
          <div>
            <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Joint check (0 = fine, 3 = bad)</div>
            <div className="space-y-2">
              {jointDefs.map((j) => (
                <div key={j.id} className="flex items-center gap-3">
                  <span className="w-28 truncate text-sm">{j.label}</span>
                  <Segmented
                    size="sm"
                    className="flex-1"
                    value={joints[j.id] ?? -1}
                    options={[-1, 0, 1, 2, 3].map((v) => ({ value: v, label: v < 0 ? '–' : String(v) }))}
                    onChange={(v) => setJoints((cur) => {
                      const next = { ...cur }
                      if (v < 0) delete next[j.id]
                      else next[j.id] = v
                      return next
                    })}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="flex items-center gap-3">
          <span className="w-28 text-sm">Deload session</span>
          <Segmented size="sm" className="flex-1" value={deload ? 1 : 0} options={[{ value: 0, label: 'No' }, { value: 1, label: 'Yes' }]} onChange={(v) => setDeload(v === 1)} />
        </div>
        {!active && (
          <label className="flex items-center gap-3">
            <span className="w-28 text-sm">Date</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          </label>
        )}
        <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Session notes (optional)" className={`${inputCls} h-auto py-2`} />
        {active && tracked.length === 0 && (
          <div className="rounded-lg bg-warn/10 px-3 py-2 text-sm text-warn">No working sets logged yet. Finishing keeps an empty session in history — discard it instead if you didn't train.</div>
        )}
        <Button
          variant="primary"
          size="lg"
          className="w-full"
          onClick={async () => {
            if (active) await finishSession(session.id, { joints, deload, notes })
            else await updateSession(session.id, { joints, deload, notes, ...(date !== session.date && date ? { date } : {}) })
            onDone()
          }}
        >
          {active ? 'Finish session' : 'Save'}
        </Button>
      </div>
    </Sheet>
  )
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl bg-surface-2 py-2">
      <div className="tabular text-xl font-bold">{value}</div>
      <div className="text-[11px] uppercase tracking-wide text-muted">{label}</div>
    </div>
  )
}
