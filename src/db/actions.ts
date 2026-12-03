import { alive, atomically, bulkPut, db, getMeta, newId, patch, put, setMeta, softDelete, softDeleteMany } from './db'
import type {
  BodyUnit,
  DailyMetric,
  BodyWeight,
  Entry,
  Exercise,
  JointFlags,
  Session,
  SessionType,
  SetLog,
  Settings,
  Templates,
} from './types'
import { addDaysISO, daysBetween, todayISO } from '../lib/dates'
import { currentBlock } from '../lib/training'
import { defaultSettings } from '../lib/settings'

export const emptySet = (): SetLog => ({ weight: null, reps: null, rir: null, done: false })

// ---------------------------------------------------------------- sessions

export async function startSession(type: SessionType): Promise<string> {
  const block = currentBlock(await db.blocks.toArray())
  if (!block) throw new Error('No training block')
  const settings = await db.settings.get('settings')
  const exercises = new Map((await db.exercises.toArray()).map((e) => [e.id, e]))
  const today = todayISO()
  const startedAt = Date.now()
  const slots = block.templates[type].filter((s) => {
    const ex = exercises.get(s.exerciseId)
    return alive(ex) && !ex.archived
  })
  // Session and entries are written together so a crash can't leave an empty session.
  return atomically(['sessions', 'entries'], async () => {
  const session = await put('sessions', {
    id: newId(),
    blockId: block.id,
    type,
    date: today,
    startedAt,
    endedAt: null,
    status: 'active',
    deload: !!settings?.deloadUntil && today <= settings.deloadUntil,
    joints: {},
    notes: '',
  })
  await bulkPut(
    'entries',
    slots.map((slot, i) => ({
      id: newId(),
      sessionId: session.id,
      exerciseId: slot.exerciseId,
      slotId: slot.id,
      order: i,
      sessionType: type,
      date: today,
      startedAt,
      compare: slot.compare,
      setsMin: slot.setsMin,
      setsMax: slot.setsMax,
      optional: slot.optional,
      skipped: false,
      swappedFromId: null,
      swapKind: null,
      sets: Array.from({ length: Math.max(1, slot.setsMax) }, emptySet),
      notes: '',
    })),
  )
  return session.id
  })
}

export async function updateSession(id: string, changes: Partial<Pick<Session, 'joints' | 'deload' | 'notes' | 'date' | 'type'>>) {
  const cur = await db.sessions.get(id)
  if (!cur) return
  // Moving a session to another day also moves its timestamps, which order
  // history, comparisons ("last time") and the rotation suggestion.
  const shift = changes.date && changes.date !== cur.date ? daysBetween(cur.date, changes.date) * 86_400_000 : 0
  await patch('sessions', id, {
    ...changes,
    ...(shift ? { startedAt: cur.startedAt + shift, endedAt: cur.endedAt != null ? cur.endedAt + shift : null } : {}),
  })
  if (shift || changes.type) {
    const entries = await db.entries.where('sessionId').equals(id).toArray()
    for (const e of entries) {
      await patch('entries', e.id, {
        ...(shift ? { date: changes.date!, startedAt: e.startedAt + shift, sets: e.sets.map((x) => (x.at ? { ...x, at: x.at + shift } : x)) } : {}),
        ...(changes.type ? { sessionType: changes.type } : {}),
      })
    }
  }
}

export async function finishSession(id: string, final: { joints: JointFlags; deload: boolean; notes: string }) {
  // A session left open for hours (forgot to tap Finish) ends shortly after its last set.
  const entries = await db.entries.where('sessionId').equals(id).toArray()
  const lastSet = Math.max(0, ...entries.flatMap((e) => e.sets.map((s) => (s.done ? (s.at ?? 0) : 0))))
  const now = Date.now()
  const endedAt = lastSet && now - lastSet > 3 * 3600_000 ? lastSet + 5 * 60_000 : now
  await patch('sessions', id, { ...final, status: 'done', endedAt })
}

export async function discardSession(id: string) {
  const entries = await db.entries.where('sessionId').equals(id).primaryKeys()
  await softDeleteMany('entries', entries as string[])
  await softDelete('sessions', id)
}

// ---------------------------------------------------------------- entries & sets

async function mutateSets(entryId: string, fn: (sets: SetLog[]) => SetLog[]) {
  const e = await db.entries.get(entryId)
  if (!e) return
  await patch('entries', entryId, { sets: fn(e.sets.map((s) => ({ ...s }))) })
}

export const logSet = (entryId: string, index: number, v: Pick<SetLog, 'weight' | 'reps' | 'rir'>) =>
  mutateSets(entryId, (sets) => {
    while (sets.length <= index) sets.push(emptySet())
    const at = sets[index].done && sets[index].at ? sets[index].at : Date.now()
    sets[index] = { ...v, done: true, at }
    return sets
  })

export const unlogSet = (entryId: string, index: number) =>
  mutateSets(entryId, (sets) => {
    if (sets[index]) sets[index] = { ...sets[index], done: false }
    return sets
  })

export const addSet = (entryId: string) => mutateSets(entryId, (sets) => [...sets, emptySet()])

export const removeSet = (entryId: string, index: number) =>
  mutateSets(entryId, (sets) => sets.filter((_, i) => i !== index))

export const setSkipped = (entryId: string, skipped: boolean) => patch('entries', entryId, { skipped })

export const setEntryNotes = (entryId: string, notes: string) => patch('entries', entryId, { notes })

/**
 * Swap to a fallback or ad-hoc substitute, recording the original. Swapping back
 * to the original clears it. If sets were already logged, they stay with the
 * exercise they were done on and the substitute gets a new entry for the rest.
 */
export async function swapEntry(entryId: string, exerciseId: string, kind: 'fallback' | 'adhoc') {
  const e = await db.entries.get(entryId)
  if (!e || exerciseId === e.exerciseId) return
  const original = e.swappedFromId ?? e.exerciseId
  const swap = exerciseId === original ? { swappedFromId: null, swapKind: null } : { swappedFromId: original, swapKind: kind }
  const done = e.sets.filter((x) => x.done)
  if (!done.length) {
    await patch('entries', entryId, { exerciseId, ...swap })
    return
  }
  const remainingMax = Math.max(1, e.setsMax - done.length)
  await atomically(['entries'], async () => {
    await patch('entries', entryId, { sets: done, setsMin: Math.min(e.setsMin, done.length), setsMax: done.length })
    await put('entries', {
      ...e,
      id: newId(),
      exerciseId,
      ...swap,
      order: e.order + 0.5,
      setsMin: Math.max(1, e.setsMin - done.length),
      setsMax: remainingMax,
      sets: Array.from({ length: remainingMax }, emptySet),
      notes: '',
      deleted: 0,
    })
  })
}

export async function addEntry(sessionId: string, exerciseId: string) {
  const session = await db.sessions.get(sessionId)
  if (!session) return
  const existing = await db.entries.where('sessionId').equals(sessionId).toArray()
  await put('entries', {
    id: newId(),
    sessionId,
    exerciseId,
    slotId: null,
    order: Math.max(-1, ...existing.map((e) => e.order)) + 1,
    sessionType: session.type,
    date: session.date,
    startedAt: session.startedAt,
    compare: 'any',
    setsMin: 2,
    setsMax: 3,
    optional: false,
    skipped: false,
    swappedFromId: null,
    swapKind: null,
    sets: [emptySet(), emptySet(), emptySet()],
    notes: '',
  })
}

/** Remove an exercise from this session only (the program is untouched). */
export async function removeEntry(entryId: string) {
  await softDelete('entries', entryId)
}

/** Move an exercise up or down within one session. The program is untouched. */
export async function moveEntry(entryId: string, dir: -1 | 1) {
  const entry = await db.entries.get(entryId)
  if (!entry) return
  await atomically(['entries'], async () => {
    const list = (await db.entries.where('sessionId').equals(entry.sessionId).toArray()).filter(alive).sort((a, b) => a.order - b.order)
    const i = list.findIndex((e) => e.id === entryId)
    const j = i + dir
    if (i < 0 || j < 0 || j >= list.length) return
    ;[list[i], list[j]] = [list[j], list[i]]
    // Renumber 0..n-1 so swap splits (order + 0.5) can't collide later.
    for (const [k, e] of list.entries()) if (e.order !== k) await patch('entries', e.id, { order: k })
  })
}

/**
 * One-time upgrade: every program slot and logged exercise compares against
 * the last time the exercise was done in any session type, so each exercise
 * has one progression history (lateral raises on A1 count for P and back).
 */
export async function migrateCompareAny(): Promise<void> {
  const KEY = 'migration.compareAny'
  if (await getMeta(KEY)) return
  await atomically(['blocks', 'entries'], async () => {
    for (const b of (await db.blocks.toArray()).filter(alive)) {
      const slots = Object.values(b.templates).flat()
      if (slots.every((s) => s.compare === 'any')) continue
      const templates = Object.fromEntries(
        Object.entries(b.templates).map(([t, list]) => [t, list.map((s) => ({ ...s, compare: 'any' as const }))]),
      ) as Templates
      await patch('blocks', b.id, { templates })
    }
    const entries = (await db.entries.toArray()).filter((e) => alive(e) && e.compare !== 'any')
    await bulkPut('entries', entries.map((e) => ({ ...e, compare: 'any' as const })))
  })
  await setMeta(KEY, Date.now())
}

// ---------------------------------------------------------------- exercises

export type ExerciseDraft = Omit<Exercise, 'updatedAt' | 'dirty' | 'deleted' | 'createdAt' | 'id'> & { id?: string }

export function validateExercise(d: ExerciseDraft): string | null {
  if (!d.name.trim()) return 'Name is required'
  if (!d.primary.length) return 'Pick at least one primary muscle'
  if (!(d.repMin > 0) || !(d.repMax >= d.repMin)) return 'Rep range must be like 6–10'
  if (!(d.increment > 0)) return 'Increment must be greater than 0'
  return null
}

export async function saveExercise(d: ExerciseDraft): Promise<Exercise> {
  const err = validateExercise(d)
  if (err) throw new Error(err)
  const existing = d.id ? await db.exercises.get(d.id) : undefined
  return put('exercises', {
    ...d,
    name: d.name.trim(),
    secondary: d.secondary.filter((m) => !d.primary.includes(m)),
    id: d.id ?? newId(),
    createdAt: existing?.createdAt ?? Date.now(),
  })
}

export async function exerciseHistoryCount(id: string): Promise<number> {
  const entries = await db.entries.where('exerciseId').equals(id).toArray()
  return entries.filter((e) => alive(e) && e.sets.some((s) => s.done)).length
}

/** Remove an exercise's slots from the current block (archived exercises are hidden from programs). */
async function removeFromCurrentProgram(exerciseId: string) {
  const block = currentBlock(await db.blocks.toArray())
  if (!block) return
  const templates = Object.fromEntries(
    Object.entries(block.templates).map(([k, slots]) => [k, slots.filter((s) => s.exerciseId !== exerciseId)]),
  ) as Templates
  await patch('blocks', block.id, { templates })
}

export async function archiveExercise(id: string) {
  await patch('exercises', id, { archived: true })
  await removeFromCurrentProgram(id)
}

export const unarchiveExercise = (id: string) => patch('exercises', id, { archived: false })

/** Permanent delete: exercise, its logged entries, its program slots and fallback references. */
export async function deleteExercisePermanently(id: string) {
  const entries = await db.entries.where('exerciseId').equals(id).primaryKeys()
  await softDeleteMany('entries', entries as string[])
  for (const b of await db.blocks.toArray()) {
    const templates = Object.fromEntries(
      Object.entries(b.templates).map(([k, slots]) => [k, slots.filter((s) => s.exerciseId !== id)]),
    ) as Templates
    if (JSON.stringify(templates) !== JSON.stringify(b.templates)) await patch('blocks', b.id, { templates })
  }
  for (const ex of await db.exercises.toArray()) {
    if (ex.fallbackIds.includes(id))
      await patch('exercises', ex.id, { fallbackIds: ex.fallbackIds.filter((f) => f !== id) })
  }
  await softDelete('exercises', id)
}

// ---------------------------------------------------------------- program & blocks

export const saveTemplates = (blockId: string, templates: Templates) => patch('blocks', blockId, { templates })

export async function startNewBlock(): Promise<string> {
  const cur = currentBlock(await db.blocks.toArray())
  if (!cur) throw new Error('No block')
  const today = todayISO()
  await patch('blocks', cur.id, { endDate: addDaysISO(today, -1) })
  const next = await put('blocks', {
    id: newId(),
    number: cur.number + 1,
    startDate: today,
    endDate: null,
    templates: structuredClone(cur.templates),
    notes: '',
  })
  await saveSettings({ deloadUntil: null })
  return next.id
}

export const updateBlock = (id: string, changes: { startDate?: string; notes?: string }) => patch('blocks', id, changes)

export async function startDeload() {
  const today = todayISO()
  await saveSettings({ deloadUntil: addDaysISO(today, 6) })
  const active = await db.sessions.where('status').equals('active').toArray()
  for (const s of active.filter(alive)) await patch('sessions', s.id, { deload: true })
}

export const endDeload = () => saveSettings({ deloadUntil: null })

// ---------------------------------------------------------------- bodyweight & settings

export const saveBodyweight = (date: string, weight: number, unit: BodyUnit): Promise<BodyWeight> =>
  put('bodyweights', { id: `bw:${date}`, date, weight, unit })

export const deleteBodyweight = (id: string) => softDelete('bodyweights', id)

export type SettingsChanges = Partial<Omit<Settings, 'id' | 'updatedAt' | 'dirty' | 'deleted'>>

/**
 * Change settings. The first change on a device creates the row from the
 * defaults (so it carries explicit joints and tiers); later changes only
 * touch the fields given, so an older row keeps the joints and tiers it
 * resolves to.
 */
export async function saveSettings(changes: SettingsChanges): Promise<void> {
  await atomically(['settings'], async () => {
    const cur = await db.settings.get('settings')
    if (cur) {
      await patch('settings', 'settings', changes)
    } else {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { updatedAt: _u, dirty: _d, deleted: _x, ...base } = defaultSettings()
      await put('settings', { ...base, ...changes })
    }
  })
}

export const updateSettings = saveSettings

export type { Entry }

// ---------------------------------------------------------------- wearable metrics

export async function importMetrics(rows: Omit<DailyMetric, 'updatedAt' | 'dirty' | 'deleted'>[]): Promise<{ added: number; updated: number }> {
  const existing = new Set((await db.metrics.bulkGet(rows.map((r) => r.id))).filter(alive).map((m) => m.id))
  await bulkPut('metrics', rows)
  return { added: rows.filter((r) => !existing.has(r.id)).length, updated: rows.filter((r) => existing.has(r.id)).length }
}

export async function clearMetrics(source: DailyMetric['source']) {
  const ids = (await db.metrics.toArray()).filter((m) => m.source === source && alive(m)).map((m) => m.id)
  await softDeleteMany('metrics', ids)
}
