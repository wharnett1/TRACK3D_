import { beforeEach, describe, expect, it } from 'vitest'
import { db, getMeta, patch, put, setMeta } from '../db/db'
import { adoptAccount, applyRemote, prepareAccount, pullChanges, pushChanges, type PulledRow, type RemoteRow, type SyncBackend } from './sync'

/** In-memory server mirroring the SQL: LWW on updated_at, rev sequence. */
function memoryBackend() {
  const rows = new Map<string, PulledRow>()
  let rev = 0
  const backend: SyncBackend & { rows: typeof rows } = {
    rows,
    async userId() {
      return 'user-1'
    },
    async push(batch: RemoteRow[]) {
      for (const r of batch) {
        const k = `${r.tbl}/${r.id}`
        const cur = rows.get(k)
        if (cur && !(cur.updated_at < r.updated_at)) continue
        rows.set(k, { ...structuredClone(r), rev: ++rev })
      }
    },
    async pull(after: number, limit: number) {
      return [...rows.values()].filter((r) => r.rev > after).sort((a, b) => a.rev - b.rev).slice(0, limit)
    },
  }
  return backend
}

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('sync engine', () => {
  it('pushes seeded and edited rows, then clears dirty flags', async () => {
    const be = memoryBackend()
    await put('bodyweights', { id: 'bw:2026-11-01', date: '2026-11-01', weight: 180, unit: 'lb' })
    const n = await pushChanges(be)
    expect(n).toBeGreaterThan(20) // seeds + bodyweight
    expect(be.rows.get('bodyweights/bw:2026-11-01')?.data.weight).toBe(180)
    expect(await db.bodyweights.where('dirty').equals(1).count()).toBe(0)
    expect(be.rows.get('bodyweights/bw:2026-11-01')?.data).not.toHaveProperty('dirty')
  })

  it('pulls remote changes and keeps newer unpushed local edits', async () => {
    const be = memoryBackend()
    await pushChanges(be)
    // Another device renamed the JM press later than our edit...
    await patch('exercises', 'ex-jm-press', { setupNote: 'local note' })
    const local = (await db.exercises.get('ex-jm-press'))!
    await be.push([{ tbl: 'exercises', id: 'ex-jm-press', data: { ...local, setupNote: 'remote newer' }, updated_at: local.updatedAt + 1000, deleted: false }])
    // ...and edited the lateral raise earlier than our local edit.
    await patch('exercises', 'ex-lateral', { setupNote: 'local wins' })
    const lat = (await db.exercises.get('ex-lateral'))!
    await be.push([{ tbl: 'exercises', id: 'ex-lateral', data: { ...lat, setupNote: 'remote older' }, updated_at: 5, deleted: false }])

    await pullChanges(be, 'user-1')
    expect((await db.exercises.get('ex-jm-press'))!.setupNote).toBe('remote newer')
    expect((await db.exercises.get('ex-jm-press'))!.dirty).toBe(0)
    expect((await db.exercises.get('ex-lateral'))!.setupNote).toBe('local wins')

    await pushChanges(be)
    expect(be.rows.get('exercises/ex-lateral')?.data.setupNote).toBe('local wins')
  })

  it('applies tombstones and new rows from other devices', async () => {
    await applyRemote([
      { tbl: 'bodyweights', id: 'bw:2026-11-02', data: { date: '2026-11-02', weight: 181, unit: 'lb' }, updated_at: 10, deleted: false },
      { tbl: 'exercises', id: 'ex-adductor', data: { name: 'Adductor machine' }, updated_at: 10, deleted: true },
      { tbl: 'unknown', id: 'x', data: {}, updated_at: 10, deleted: false },
    ])
    expect((await db.bodyweights.get('bw:2026-11-02'))!.weight).toBe(181)
    expect((await db.exercises.get('ex-adductor'))!.deleted).toBe(1)
  })

  it('resumes from the stored cursor', async () => {
    const be = memoryBackend()
    await pushChanges(be)
    expect(await pullChanges(be, 'user-1')).toBeGreaterThan(0)
    expect(await pullChanges(be, 'user-1')).toBe(0)
  })
})

describe('sync regressions (review findings)', () => {
  it('a local edit after pulling a future-stamped row still wins (clock skew)', async () => {
    const be = memoryBackend()
    await pushChanges(be)
    const local = (await db.exercises.get('ex-jm-press'))!
    const future = Date.now() + 10 * 24 * 3600_000 // other device's clock is 10 days ahead
    await be.push([{ tbl: 'exercises', id: 'ex-jm-press', data: { ...local, setupNote: 'from fast device' }, updated_at: future, deleted: false }])
    await pullChanges(be, 'user-1')
    await patch('exercises', 'ex-jm-press', { setupNote: 'my newer edit' })
    expect((await db.exercises.get('ex-jm-press'))!.updatedAt).toBeGreaterThan(future)
    await pushChanges(be)
    expect(be.rows.get('exercises/ex-jm-press')?.data.setupNote).toBe('my newer edit')
    // And brand-new rows created afterwards are also stamped past the observed clock.
    await put('bodyweights', { id: 'bw:2026-11-09', date: '2026-11-09', weight: 181, unit: 'lb' })
    expect((await db.bodyweights.get('bw:2026-11-09'))!.updatedAt).toBeGreaterThan(future)
  })

  it('binds data to the first account and refuses a different one', async () => {
    await db.exercises.toCollection().modify({ dirty: 0 }) // pretend some rows were already clean
    expect(await prepareAccount('user-1')).toBe('ok')
    expect(await db.exercises.where('dirty').equals(1).count()).toBeGreaterThan(0) // first sign-in uploads everything
    expect(await getMeta('syncUser')).toBe('user-1')
    expect(await prepareAccount('user-1')).toBe('ok')
    expect(await prepareAccount('user-2')).toBe('mismatch')
    await adoptAccount('user-2')
    expect(await prepareAccount('user-2')).toBe('ok')
    expect(await getMeta('syncCursor')).toBe(0)
  })

  it('re-pulls from scratch when the synced table list changes (app update)', async () => {
    await prepareAccount('user-1')
    await setMeta('syncCursor', 42)
    await setMeta('syncTables', 'exercises,blocks') // as written by an older app version
    await prepareAccount('user-1')
    expect(await getMeta('syncCursor')).toBe(0)
  })
})
