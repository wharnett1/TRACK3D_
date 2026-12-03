import { beforeEach, describe, expect, it } from 'vitest'
import { db, getMeta } from './db'
import { finishSession, logSet, migrateCompareAny, moveEntry, removeEntry, startSession, swapEntry, updateSession } from './actions'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

const entriesOf = async (sid: string) => (await db.entries.where('sessionId').equals(sid).toArray()).filter((e) => !e.deleted).sort((a, b) => a.order - b.order)

describe('session actions', () => {
  it('creates a session with entries in program order', async () => {
    const sid = await startSession('A2')
    const es = await entriesOf(sid)
    expect(es.map((e) => e.exerciseId).slice(0, 3)).toEqual(['ex-ext-rot', 'ex-lateral', 'ex-shoulder-press'])
    expect(es.every((e) => e.dirty === 1)).toBe(true)
  })

  it('moving a session to another day shifts its timestamps (ordering follows the date)', async () => {
    const sid = await startSession('A1')
    const jm = (await entriesOf(sid)).find((e) => e.exerciseId === 'ex-jm-press')!
    await logSet(jm.id, 0, { weight: 80, reps: 8, rir: null })
    await finishSession(sid, { joints: {}, deload: false, notes: '' })
    const before = (await db.sessions.get(sid))!
    const at0 = (await db.entries.get(jm.id))!.sets[0].at!
    const newDate = '2026-01-15'
    await updateSession(sid, { date: newDate })
    const after = (await db.sessions.get(sid))!
    const dayMs = 86_400_000
    const shift = after.startedAt - before.startedAt
    expect(after.date).toBe(newDate)
    expect(Math.round(shift / dayMs)).toBe(Math.round((Date.parse(`${newDate}T12:00:00`) - Date.parse(`${before.date}T12:00:00`)) / dayMs))
    const e = (await db.entries.get(jm.id))!
    expect(e.date).toBe(newDate)
    expect(e.startedAt).toBe(after.startedAt)
    expect(e.sets[0].at).toBe(at0 + shift)
  })

  it('swapping after logging keeps the logged sets on the original exercise', async () => {
    const sid = await startSession('A1')
    const oh = (await entriesOf(sid)).find((e) => e.exerciseId === 'ex-oh-cable-ext')!
    await logSet(oh.id, 0, { weight: 45, reps: 14, rir: null })
    await swapEntry(oh.id, 'ex-sa-oh-ext', 'fallback')
    const es = await entriesOf(sid)
    const orig = es.find((e) => e.id === oh.id)!
    const sub = es.find((e) => e.exerciseId === 'ex-sa-oh-ext')!
    expect(orig.exerciseId).toBe('ex-oh-cable-ext')
    expect(orig.sets).toHaveLength(1)
    expect(orig.setsMin).toBe(1)
    expect(sub).toMatchObject({ swappedFromId: 'ex-oh-cable-ext', swapKind: 'fallback', setsMin: 2, setsMax: 2 })
    expect(sub.sets.every((x) => !x.done)).toBe(true)
    // Ordered right after the original.
    expect(es.indexOf(sub)).toBe(es.indexOf(orig) + 1)
  })

  it('swapping before logging just replaces the exercise, and swapping back clears it', async () => {
    const sid = await startSession('P')
    const inc = (await entriesOf(sid)).find((e) => e.exerciseId === 'ex-incline-curl')!
    await swapEntry(inc.id, 'ex-bayesian', 'fallback')
    expect(await db.entries.get(inc.id)).toMatchObject({ exerciseId: 'ex-bayesian', swappedFromId: 'ex-incline-curl' })
    await swapEntry(inc.id, 'ex-incline-curl', 'fallback')
    expect(await db.entries.get(inc.id)).toMatchObject({ exerciseId: 'ex-incline-curl', swappedFromId: null, swapKind: null })
  })

  it('reorders and removes exercises in one session without touching the program', async () => {
    const block = (await db.blocks.toArray())[0]
    const programBefore = JSON.stringify(block.templates)
    const sid = await startSession('A2')
    const [a, b, c] = await entriesOf(sid)
    await moveEntry(b.id, -1)
    expect((await entriesOf(sid)).slice(0, 3).map((e) => e.id)).toEqual([b.id, a.id, c.id])
    await moveEntry(b.id, -1) // already first: no-op
    await moveEntry(a.id, 1)
    expect((await entriesOf(sid)).slice(0, 3).map((e) => e.id)).toEqual([b.id, c.id, a.id])
    expect((await entriesOf(sid)).map((e) => e.order)).toEqual([...Array((await entriesOf(sid)).length).keys()])
    await removeEntry(c.id)
    expect((await entriesOf(sid)).map((e) => e.id)).not.toContain(c.id)
    expect((await db.entries.get(c.id))!.dirty).toBe(1) // tombstone syncs
    expect(JSON.stringify((await db.blocks.get(block.id))!.templates)).toBe(programBefore)
  })
})

describe('compare migration', () => {
  it('switches old slots and entries to one shared history, once', async () => {
    const block = (await db.blocks.toArray())[0]
    const old = Object.fromEntries(Object.entries(block.templates).map(([t, l]) => [t, l.map((s) => ({ ...s, compare: 'variant' as const }))]))
    await db.blocks.put({ ...block, templates: old as typeof block.templates, dirty: 0 })
    const sid = await startSession('A1')
    for (const e of await entriesOf(sid)) await db.entries.update(e.id, { compare: 'day', dirty: 0 })

    await migrateCompareAny()
    const b = (await db.blocks.get(block.id))!
    expect(Object.values(b.templates).flat().every((s) => s.compare === 'any')).toBe(true)
    expect(b.dirty).toBe(1)
    expect((await entriesOf(sid)).every((e) => e.compare === 'any' && e.dirty === 1)).toBe(true)
    expect(await getMeta('migration.compareAny')).toBeTruthy()

    // Runs once: a later deliberate choice is kept.
    await db.blocks.update(block.id, { templates: old as typeof block.templates })
    await migrateCompareAny()
    expect(Object.values((await db.blocks.get(block.id))!.templates).flat()[0].compare).toBe('variant')
  })
})
