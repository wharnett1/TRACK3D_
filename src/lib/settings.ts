// Settings defaults. A device never writes default settings on first launch:
// defaults are derived whenever no row exists, so a fresh device can't
// overwrite an account's synced settings through last-write-wins.
//
// - No settings row (new user, fresh device): generic defaults.
// - A row saved before joints/tiers were configurable: the values that app
//   version used, so existing history and setup stay exactly as they were.

import type { JointDef, MuscleTiers, Settings } from '../db/types'

export const MAX_JOINTS = 3

export const DEFAULT_JOINTS: JointDef[] = [
  { id: 'shoulder', label: 'Shoulder' },
  { id: 'knee', label: 'Knee' },
  { id: 'lowerBack', label: 'Lower back' },
]

/** Joint ids used before joints were configurable; existing flag history is stored under them. */
export const LEGACY_JOINTS: JointDef[] = [
  { id: 'shoulderL', label: 'Shoulder' },
  { id: 'neck', label: 'Neck' },
  { id: 'elbow', label: 'Elbow' },
]

/** New users: every muscle in one tier, so the tier-average check stays neutral. */
export const SINGLE_TIER: MuscleTiers = { Arms: 1, Delts: 1, Chest: 1, Back: 1, Abs: 1, Legs: 1, Prehab: 1 }

/** Tiers used before they were configurable. */
export const LEGACY_TIERS: MuscleTiers = { Arms: 1, Delts: 1, Chest: 2, Back: 2, Abs: 2, Legs: 3, Prehab: null }

export type ResolvedSettings = Settings & { joints: JointDef[]; muscleTiers: MuscleTiers }

/** The settings a brand-new device starts with (never written until the user changes something). */
export function defaultSettings(): ResolvedSettings {
  return {
    id: 'settings',
    defaultUnit: 'lb',
    bodyweightUnit: 'lb',
    weekStartsOn: 1,
    deloadUntil: null,
    joints: DEFAULT_JOINTS.map((j) => ({ ...j })),
    muscleTiers: { ...SINGLE_TIER },
    updatedAt: 0,
    deleted: 0,
    dirty: 0,
  }
}

export function resolveSettings(row: Settings | null | undefined): ResolvedSettings {
  if (!row) return defaultSettings()
  return { ...row, joints: row.joints ?? LEGACY_JOINTS, muscleTiers: row.muscleTiers ?? LEGACY_TIERS }
}

/** Clean up a joint list from the editor: trimmed, non-empty, unique ids, at most MAX_JOINTS. */
export function normalizeJoints(joints: JointDef[]): JointDef[] {
  const seen = new Set<string>()
  const out: JointDef[] = []
  for (const j of joints) {
    const label = j.label.trim().slice(0, 24)
    if (!label || seen.has(j.id)) continue
    seen.add(j.id)
    out.push({ id: j.id, label })
  }
  return out.slice(0, MAX_JOINTS)
}
