import { beforeEach, describe, expect, it } from 'vitest'
import { db, getMeta } from '../db/db'
import { eraseSampleData, isSampleDataLoaded, loadSampleData, WELCOME_DISMISSED } from './sampleData'
import { getSyncStatus, syncNow } from '../sync/sync'
import { DEFAULT_JOINTS } from '../lib/settings'
import { todayISO, addDaysISO } from '../lib/dates'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('sample data', () => {
  it('loads recent history using the generic default joints', async () => {
    await loadSampleData(4)
    expect(await isSampleDataLoaded()).toBe(true)
    const sessions = await db.sessions.toArray()
    expect(sessions.length).toBeGreaterThan(8)
    const ids = new Set(sessions.flatMap((s) => Object.keys(s.joints)))
    expect([...ids].sort()).toEqual(DEFAULT_JOINTS.map((j) => j.id).sort())
    // Dated relative to today, so the charts look current.
    const last = sessions.map((s) => s.date).sort().at(-1)!
    expect(last >= addDaysISO(todayISO(), -3)).toBe(true)
    // Loading sample data doesn't create a settings row either.
    expect(await db.settings.count()).toBe(0)
  })

  it('keeps sync off while sample data is loaded', async () => {
    await loadSampleData(1)
    await syncNow()
    expect(getSyncStatus().state).toBe('sample-data')
  })

  it('erases everything and starts fresh without the welcome card', async () => {
    await loadSampleData(1)
    await eraseSampleData()
    expect(await isSampleDataLoaded()).toBe(false)
    expect(await db.sessions.count()).toBe(0)
    expect(await getMeta(WELCOME_DISMISSED)).toBeTruthy()
  })
})
