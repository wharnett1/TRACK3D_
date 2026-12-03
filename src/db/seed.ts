import type { Block, CompareMode, Exercise, Muscle, Slot, Templates } from './types'
import { todayISO } from '../lib/dates'

// Seed rows use fixed ids and updatedAt = 1 so that two devices seeding
// independently converge on sync, and any real edit (updatedAt = now) wins.
const SEED_TS = 1

type ExSeed = {
  id: string
  name: string
  primary: Muscle[]
  secondary?: Muscle[]
  emphasis?: string
  reps: [number, number]
  inc?: number
  fallbacks?: string[]
  warmup?: boolean
  note?: string
}

const EXERCISES: ExSeed[] = [
  // Anterior
  { id: 'ex-ext-rot', name: 'Cable external rotation', primary: ['rotator_cuff'], secondary: ['rear_delts'], reps: [12, 20], inc: 2.5, warmup: true, note: 'Light shoulder warm-up.' },
  { id: 'ex-jm-press', name: 'Smith machine JM press', primary: ['triceps'], secondary: ['front_delts'], emphasis: 'lateral and medial heads', reps: [6, 10] },
  { id: 'ex-oh-cable-ext', name: 'Seated overhead cable triceps extension', primary: ['triceps'], emphasis: 'long head', reps: [10, 15], fallbacks: ['ex-sa-oh-ext', 'ex-pushdown'], note: 'Bench under the cable stack, V-bar overhead.' },
  { id: 'ex-sa-oh-ext', name: 'Single-arm cable overhead extension', primary: ['triceps'], emphasis: 'long head', reps: [10, 15], inc: 2.5 },
  { id: 'ex-lateral', name: 'Lateral raise', primary: ['side_delts'], secondary: ['upper_traps'], reps: [10, 20], note: 'Cable, machine or DB — rotate variations between blocks.' },
  { id: 'ex-shoulder-press', name: 'Seated shoulder press (machine)', primary: ['front_delts'], secondary: ['side_delts', 'triceps', 'chest'], reps: [6, 10] },
  { id: 'ex-chest-press', name: 'Chest press (machine, neutral grip)', primary: ['chest'], secondary: ['front_delts', 'triceps'], emphasis: 'upper chest if incline', reps: [6, 10] },
  { id: 'ex-pec-fly', name: 'Machine pec fly', primary: ['chest'], secondary: ['front_delts'], reps: [10, 20], note: 'Keep volume low for the shoulders.' },
  { id: 'ex-cable-crunch', name: 'Cable ab crunch', primary: ['abs'], secondary: ['obliques'], reps: [10, 20] },
  { id: 'ex-leg-ext', name: 'Leg extension', primary: ['quads'], emphasis: 'rectus femoris', reps: [10, 20] },
  { id: 'ex-pushdown', name: 'Standing triceps pushdown', primary: ['triceps'], emphasis: 'lateral and medial heads', reps: [10, 15], note: 'Cuffs or V-bar.' },
  { id: 'ex-adductor', name: 'Adductor machine', primary: ['adductors'], reps: [10, 20] },
  // Posterior
  { id: 'ex-preacher', name: 'Single-arm DB preacher curl', primary: ['biceps'], secondary: ['brachialis'], emphasis: 'short head', reps: [6, 10], inc: 2.5 },
  { id: 'ex-incline-curl', name: 'Incline DB curl', primary: ['biceps'], secondary: ['brachialis'], emphasis: 'long head', reps: [6, 10], fallbacks: ['ex-bayesian'], note: 'Watch the shoulder.' },
  { id: 'ex-bayesian', name: 'Bayesian cable curl', primary: ['biceps'], secondary: ['brachialis'], emphasis: 'long head', reps: [6, 10], inc: 2.5 },
  { id: 'ex-pulldown', name: 'Wide-grip lat pulldown', primary: ['lats'], secondary: ['upper_back', 'biceps', 'rear_delts'], reps: [6, 10] },
  { id: 'ex-cs-row', name: 'Chest-supported machine row, neutral grip', primary: ['lats'], secondary: ['upper_back', 'biceps', 'rear_delts'], reps: [6, 10], note: 'Lat priority.' },
  { id: 'ex-wide-row', name: 'Machine row, wide grip, elbows flared', primary: ['upper_back', 'rear_delts'], secondary: ['lats', 'biceps'], reps: [6, 10], note: 'Upper back / rear delt priority.' },
  { id: 'ex-hammer', name: 'Hammer curl / reverse curl', primary: ['brachialis', 'forearms'], secondary: ['biceps'], reps: [6, 10] },
  { id: 'ex-face-pull', name: 'Face pull (D-handles)', primary: ['rear_delts', 'rotator_cuff'], secondary: ['upper_back'], reps: [10, 20], fallbacks: ['ex-rear-fly'], note: 'Lighter weight; emphasis on rotation and stability.' },
  { id: 'ex-rear-fly', name: 'Rear delt fly', primary: ['rear_delts'], secondary: ['upper_back'], reps: [10, 20] },
  { id: 'ex-rev-crunch', name: "Reverse crunch / captain's chair raise", primary: ['abs'], secondary: ['obliques'], emphasis: 'lower abs', reps: [10, 20], note: 'Forearm-supported, no dead hang. Log 0 for bodyweight.' },
  { id: 'ex-leg-curl', name: 'Seated leg curl', primary: ['hamstrings'], reps: [10, 20] },
  { id: 'ex-back-ext', name: '45° back extension, weighted', primary: ['glutes', 'hamstrings'], secondary: ['lower_back'], emphasis: 'technique-dependent', reps: [6, 10] },
]

export function seedExercises(): Exercise[] {
  return EXERCISES.map((e) => ({
    id: e.id,
    name: e.name,
    primary: e.primary,
    secondary: e.secondary ?? [],
    emphasis: e.emphasis ?? '',
    repMin: e.reps[0],
    repMax: e.reps[1],
    increment: e.inc ?? 5,
    unit: 'lb',
    setupNote: e.note ?? '',
    fallbackIds: e.fallbacks ?? [],
    warmup: e.warmup ?? false,
    archived: false,
    createdAt: SEED_TS,
    updatedAt: SEED_TS,
    deleted: 0,
    dirty: 1,
  }))
}

const slot = (
  key: string,
  exerciseId: string,
  sets: [number, number],
  opts: { optional?: boolean; compare?: CompareMode } = {},
): Slot => ({
  id: `slot-${key}`,
  exerciseId,
  setsMin: sets[0],
  setsMax: sets[1],
  optional: opts.optional ?? false,
  compare: opts.compare ?? 'any',
})

export function seedTemplates(): Templates {
  // Every slot compares against the last time the exercise was done in any
  // session, so each exercise has one progression history. A slot can be
  // narrowed to its day type or session type in the program editor.
  const extRot = (k: string) => slot(`${k}-extrot`, 'ex-ext-rot', [1, 2])
  const triceps = (k: string) => [
    slot(`${k}-jm`, 'ex-jm-press', [3, 3]),
    slot(`${k}-ohext`, 'ex-oh-cable-ext', [3, 3]),
  ]
  const delts = (k: string) => [
    slot(`${k}-lat`, 'ex-lateral', [4, 4]),
    slot(`${k}-press`, 'ex-shoulder-press', [3, 3]),
  ]
  const rest = (k: string) => [
    slot(`${k}-chest`, 'ex-chest-press', [2, 3]),
    slot(`${k}-fly`, 'ex-pec-fly', [2, 2]),
    slot(`${k}-crunch`, 'ex-cable-crunch', [3, 3]),
    slot(`${k}-legext`, 'ex-leg-ext', [2, 2]),
    slot(`${k}-pushdown`, 'ex-pushdown', [2, 2], { optional: true }),
    slot(`${k}-adductor`, 'ex-adductor', [2, 2], { optional: true }),
  ]
  return {
    A1: [extRot('a1'), ...triceps('a1'), ...delts('a1'), ...rest('a1')],
    A2: [extRot('a2'), ...delts('a2'), ...triceps('a2'), ...rest('a2')],
    P: [
      slot('p-preacher', 'ex-preacher', [3, 3]),
      slot('p-incline', 'ex-incline-curl', [2, 3]),
      slot('p-pulldown', 'ex-pulldown', [3, 3]),
      slot('p-csrow', 'ex-cs-row', [2, 3]),
      slot('p-widerow', 'ex-wide-row', [2, 3]),
      slot('p-hammer', 'ex-hammer', [2, 3]),
      slot('p-lat', 'ex-lateral', [2, 3]),
      slot('p-facepull', 'ex-face-pull', [3, 3]),
      slot('p-revcrunch', 'ex-rev-crunch', [2, 3]),
      slot('p-legcurl', 'ex-leg-curl', [2, 2]),
      slot('p-backext', 'ex-back-ext', [2, 2]),
    ],
  }
}

export function seedBlock(): Block {
  return {
    id: 'block-1',
    number: 1,
    startDate: todayISO(),
    endDate: null,
    templates: seedTemplates(),
    notes: '',
    updatedAt: SEED_TS,
    deleted: 0,
    dirty: 1,
  }
}

// No settings row is seeded: defaults are derived until the user changes a
// setting (see lib/settings.ts), so a fresh device never overwrites synced settings.
