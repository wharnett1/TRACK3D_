import { beforeEach, describe, expect, it } from 'vitest'
import { db, patch } from '../db/db'
import { startSession, logSet, finishSession, saveBodyweight } from '../db/actions'
import { bodyweightCSV, buildBackup, importBackup, setsCSV } from './exportData'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('export / import', () => {
  it('round-trips a backup and only takes newer rows', async () => {
    const sid = await startSession('A1')
    const entries = await db.entries.where('sessionId').equals(sid).sortBy('order')
    const jm = entries.find((e) => e.exerciseId === 'ex-jm-press')!
    await logSet(jm.id, 0, { weight: 80, reps: 8, rir: 2 })
    await finishSession(sid, { joints: { shoulderL: 1 }, deload: false, notes: 'felt good' })
    await saveBodyweight('2026-11-05', 181.4, 'lb')

    const backup = await buildBackup()
    expect(backup.tables.sessions).toHaveLength(1)
    expect(backup.tables.entries.length).toBe(entries.length)
    const json = JSON.stringify(backup)

    await db.delete()
    await db.open()
    const res = await importBackup(json)
    expect(res.added).toBeGreaterThan(0)
    expect((await db.sessions.get(sid))?.notes).toBe('felt good')
    expect((await db.sessions.get(sid))?.dirty).toBe(1)

    // A newer local edit is not overwritten by re-importing the older backup.
    await patch('sessions', sid, { notes: 'edited later' })
    await importBackup(json)
    expect((await db.sessions.get(sid))?.notes).toBe('edited later')
  })

  it('exports sets and bodyweight as CSV', async () => {
    const sid = await startSession('P')
    const e = (await db.entries.where('sessionId').equals(sid).sortBy('order'))[0]
    await logSet(e.id, 0, { weight: 30, reps: 9, rir: null })
    await finishSession(sid, { joints: {}, deload: false, notes: '' })
    await saveBodyweight('2026-11-05', 181.4, 'lb')
    const csv = await setsCSV()
    const lines = csv.trim().split('\n')
    expect(lines[0]).toContain('date,session_type,block')
    expect(lines).toHaveLength(2)
    expect(lines[1]).toContain('Single-arm DB preacher curl,1,30,lb,9')
    expect(await bodyweightCSV()).toBe('date,weight,unit\n2026-11-05,181.4,lb\n')
  })

  it('skips malformed rows instead of importing them', async () => {
    const bad = { app: 'track3d', version: 1, exportedAt: '', tables: { entries: [{ id: 'x', updatedAt: 5, sessionId: 's' }], bodyweights: [{ id: 'bw:2026-01-01', updatedAt: 5, date: '2026-01-01', weight: 180, unit: 'lb' }] } }
    const r = await importBackup(JSON.stringify(bad))
    expect(r).toMatchObject({ added: 1, skipped: 1 })
    expect(await db.entries.get('x')).toBeUndefined()
  })

  it('rejects files that are not track3d backups', async () => {
    await expect(importBackup('{"foo":1}')).rejects.toThrow()
  })
})
