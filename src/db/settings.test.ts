import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { saveSettings, startDeload } from './actions'
import { DEFAULT_JOINTS, LEGACY_JOINTS, SINGLE_TIER, resolveSettings } from '../lib/settings'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('settings storage', () => {
  it('does not write a settings row on first launch', async () => {
    expect(await db.settings.count()).toBe(0)
    expect(await db.exercises.count()).toBeGreaterThan(0) // the program is still seeded
  })

  it('creates the row with explicit defaults on the first change', async () => {
    await saveSettings({ defaultUnit: 'kg' })
    const row = (await db.settings.get('settings'))!
    expect(row.defaultUnit).toBe('kg')
    expect(row.joints).toEqual(DEFAULT_JOINTS)
    expect(row.muscleTiers).toEqual(SINGLE_TIER)
    expect(row.dirty).toBe(1)
    expect(row.updatedAt).toBeGreaterThan(1)
  })

  it("leaves an older row's joints and tiers implicit, so they keep resolving to the original setup", async () => {
    await db.settings.put({ id: 'settings', defaultUnit: 'lb', bodyweightUnit: 'lb', weekStartsOn: 1, deloadUntil: null, updatedAt: 1, deleted: 0, dirty: 0 })
    await saveSettings({ weekStartsOn: 0 })
    const row = (await db.settings.get('settings'))!
    expect(row.weekStartsOn).toBe(0)
    expect(row.joints).toBeUndefined()
    expect(resolveSettings(row).joints).toEqual(LEGACY_JOINTS)
  })

  it('renaming a joint keeps its id, so its flag history stays attached', async () => {
    await db.settings.put({ id: 'settings', defaultUnit: 'lb', bodyweightUnit: 'lb', weekStartsOn: 1, deloadUntil: null, updatedAt: 1, deleted: 0, dirty: 0 })
    const joints = resolveSettings(await db.settings.get('settings')).joints.map((j) => (j.id === 'shoulderL' ? { ...j, label: 'Renamed joint' } : j))
    await saveSettings({ joints })
    expect(resolveSettings(await db.settings.get('settings')).joints[0]).toEqual({ id: 'shoulderL', label: 'Renamed joint' })
  })

  it('deload actions work on a fresh device with no settings row', async () => {
    await startDeload()
    expect((await db.settings.get('settings'))!.deloadUntil).toBeTruthy()
  })
})
