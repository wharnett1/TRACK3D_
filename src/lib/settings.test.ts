import { describe, expect, it } from 'vitest'
import type { Settings } from '../db/types'
import { DEFAULT_JOINTS, LEGACY_JOINTS, LEGACY_TIERS, SINGLE_TIER, defaultSettings, normalizeJoints, resolveSettings } from './settings'
import { jointShort, tiersInUse } from './muscles'

const oldRow: Settings = { id: 'settings', defaultUnit: 'kg', bodyweightUnit: 'lb', weekStartsOn: 0, deloadUntil: null, updatedAt: 5, deleted: 0, dirty: 0 }

describe('settings defaults', () => {
  it('derives generic defaults when no row exists', () => {
    const s = resolveSettings(undefined)
    expect(s.joints).toEqual(DEFAULT_JOINTS)
    expect(s.muscleTiers).toEqual(SINGLE_TIER)
    expect(tiersInUse(s.muscleTiers)).toEqual([1])
    expect(s.updatedAt).toBe(0)
  })
  it('keeps the original joints and tiers for a row saved before they were configurable', () => {
    const s = resolveSettings(oldRow)
    expect(s.joints.map((j) => j.id)).toEqual(['shoulderL', 'neck', 'elbow'])
    expect(s.joints).toEqual(LEGACY_JOINTS)
    expect(s.muscleTiers).toEqual(LEGACY_TIERS)
    expect(s.defaultUnit).toBe('kg')
  })
  it('uses explicit values when the row has them, including an empty joint list', () => {
    const s = resolveSettings({ ...oldRow, joints: [], muscleTiers: SINGLE_TIER })
    expect(s.joints).toEqual([])
    expect(s.muscleTiers).toEqual(SINGLE_TIER)
  })
  it('never shares the default arrays with callers', () => {
    const a = defaultSettings()
    a.joints[0].label = 'changed'
    expect(defaultSettings().joints[0].label).toBe('Shoulder')
  })
})

describe('joint helpers', () => {
  it('cleans up edited joint lists', () => {
    const out = normalizeJoints([
      { id: 'a', label: '  Knee ' },
      { id: 'b', label: '   ' },
      { id: 'a', label: 'Duplicate id' },
      { id: 'c', label: 'Hip' },
      { id: 'd', label: 'Wrist' },
      { id: 'e', label: 'Ankle' },
    ])
    expect(out).toEqual([
      { id: 'a', label: 'Knee' },
      { id: 'c', label: 'Hip' },
      { id: 'd', label: 'Wrist' },
    ])
  })
  it('makes two-letter chip labels', () => {
    expect(jointShort('Shoulder')).toBe('Sh')
    expect(jointShort('Lower back')).toBe('LB')
    expect(jointShort('knee')).toBe('Kn')
  })
})
