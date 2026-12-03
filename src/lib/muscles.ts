import type { Muscle, MuscleGroup, MuscleTiers, Tier } from '../db/types'

export type { MuscleGroup } from '../db/types'

export interface MuscleInfo {
  key: Muscle
  label: string
  group: MuscleGroup
}

export const MUSCLE_GROUPS: MuscleGroup[] = ['Arms', 'Delts', 'Chest', 'Back', 'Abs', 'Legs', 'Prehab']

export const MUSCLES: MuscleInfo[] = [
  { key: 'triceps', label: 'Triceps', group: 'Arms' },
  { key: 'biceps', label: 'Biceps', group: 'Arms' },
  { key: 'brachialis', label: 'Brachialis', group: 'Arms' },
  { key: 'forearms', label: 'Forearms', group: 'Arms' },
  { key: 'front_delts', label: 'Front delts', group: 'Delts' },
  { key: 'side_delts', label: 'Side delts', group: 'Delts' },
  { key: 'rear_delts', label: 'Rear delts', group: 'Delts' },
  { key: 'chest', label: 'Chest', group: 'Chest' },
  { key: 'lats', label: 'Lats', group: 'Back' },
  { key: 'upper_back', label: 'Upper back', group: 'Back' },
  { key: 'upper_traps', label: 'Upper traps', group: 'Back' },
  { key: 'lower_back', label: 'Lower back', group: 'Back' },
  { key: 'abs', label: 'Abs', group: 'Abs' },
  { key: 'obliques', label: 'Obliques', group: 'Abs' },
  { key: 'quads', label: 'Quads', group: 'Legs' },
  { key: 'hamstrings', label: 'Hamstrings', group: 'Legs' },
  { key: 'glutes', label: 'Glutes', group: 'Legs' },
  { key: 'adductors', label: 'Adductors', group: 'Legs' },
  { key: 'rotator_cuff', label: 'Rotator cuff', group: 'Prehab' },
]

export const MUSCLE_BY_KEY: Record<Muscle, MuscleInfo> = Object.fromEntries(
  MUSCLES.map((m) => [m.key, m]),
) as Record<Muscle, MuscleInfo>

export const muscleLabel = (m: Muscle) => MUSCLE_BY_KEY[m]?.label ?? m

export const tierOf = (m: Muscle, tiers: MuscleTiers): Tier | null => tiers[MUSCLE_BY_KEY[m].group]

/** Distinct tiers in use, ascending. One tier means tier comparisons don't apply. */
export const tiersInUse = (tiers: MuscleTiers): Tier[] =>
  [...new Set(Object.values(tiers).filter((t): t is Tier => t != null))].sort()

/** Two-letter label for compact joint chips: "Lower back" → "LB", "Knee" → "Kn". */
export function jointShort(label: string): string {
  const words = label.trim().split(/\s+/).filter(Boolean)
  if (words.length > 1) return (words[0][0] + words[1][0]).toUpperCase()
  const w = words[0] ?? '?'
  return w.slice(0, 1).toUpperCase() + w.slice(1, 2).toLowerCase()
}
