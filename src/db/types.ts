// Domain types. Every synced row carries SyncMeta so the sync engine can do
// last-write-wins per row. Booleans used in indexes are stored as 0/1 because
// IndexedDB cannot index booleans.

export type Muscle =
  | 'triceps'
  | 'biceps'
  | 'brachialis'
  | 'forearms'
  | 'front_delts'
  | 'side_delts'
  | 'rear_delts'
  | 'rotator_cuff'
  | 'chest'
  | 'lats'
  | 'upper_back'
  | 'upper_traps'
  | 'lower_back'
  | 'abs'
  | 'obliques'
  | 'quads'
  | 'hamstrings'
  | 'glutes'
  | 'adductors'

/** 'plate' = machines labeled by pin/plate number rather than weight. */
export type Unit = 'lb' | 'kg' | 'plate'
export type BodyUnit = 'lb' | 'kg'

export type SessionType = 'A1' | 'A2' | 'P'
export type DayType = 'A' | 'P'

/**
 * Which previous sessions an exercise slot compares against.
 * - 'any': the last time you did this exercise, in any session type (default).
 *   One progression history per exercise.
 * - 'day': same day type only (A1 or A2 vs either; P vs P).
 * - 'variant': same session type only (A1 vs A1, A2 vs A2).
 */
export type CompareMode = 'any' | 'day' | 'variant'

/** Stable id of a user-defined joint; flag history is stored under it, so renaming keeps history. */
export type JointId = string

/** A joint the user rates 0–3 after each session. */
export interface JointDef {
  id: JointId
  label: string
}

export type MuscleGroup = 'Arms' | 'Delts' | 'Chest' | 'Back' | 'Abs' | 'Legs' | 'Prehab'
export type Tier = 1 | 2 | 3
/** Priority tier per muscle group; null = tracked but not tiered. */
export type MuscleTiers = Record<MuscleGroup, Tier | null>

export interface SyncMeta {
  id: string
  /** Client timestamp (ms) of the last local change; drives last-write-wins. */
  updatedAt: number
  deleted: 0 | 1
  /** Local only: 1 when the row has changes not yet pushed. */
  dirty: 0 | 1
}

export interface Exercise extends SyncMeta {
  name: string
  primary: Muscle[]
  secondary: Muscle[]
  /** Informational head/region bias, e.g. "long head". */
  emphasis: string
  repMin: number
  repMax: number
  increment: number
  unit: Unit
  setupNote: string
  fallbackIds: string[]
  /** Warm-ups are not tracked for progression and don't count toward volume. */
  warmup: boolean
  archived: boolean
  createdAt: number
}

export interface Slot {
  id: string
  exerciseId: string
  setsMin: number
  setsMax: number
  optional: boolean
  compare: CompareMode
}

export type Templates = Record<SessionType, Slot[]>

/** A training block. Holds its own copy of the program so old blocks keep their history intact. */
export interface Block extends SyncMeta {
  number: number
  startDate: string // yyyy-mm-dd
  endDate: string | null
  templates: Templates
  notes: string
}

export interface SetLog {
  weight: number | null
  reps: number | null
  rir: number | null
  done: boolean
  /** When the set was first logged (ms). Drives the rest timer and density analytics. */
  at?: number | null
}

export type JointFlags = Partial<Record<JointId, number>>

export interface Session extends SyncMeta {
  blockId: string
  type: SessionType
  date: string // local yyyy-mm-dd
  startedAt: number
  endedAt: number | null
  status: 'active' | 'done'
  deload: boolean
  joints: JointFlags
  notes: string
}

/** One exercise performed (or planned) within a session, with its sets embedded. */
export interface Entry extends SyncMeta {
  sessionId: string
  exerciseId: string
  slotId: string | null
  order: number
  // Denormalized from the session for fast history queries.
  sessionType: SessionType
  date: string
  startedAt: number
  compare: CompareMode
  setsMin: number
  setsMax: number
  optional: boolean
  skipped: boolean
  /** Set when this entry replaced the programmed exercise. */
  swappedFromId: string | null
  swapKind: 'fallback' | 'adhoc' | null
  sets: SetLog[]
  notes: string
}

export interface BodyWeight extends SyncMeta {
  date: string // yyyy-mm-dd; id is `bw:${date}` so one entry per day across devices
  weight: number
  unit: BodyUnit
}

export interface Settings extends SyncMeta {
  defaultUnit: BodyUnit
  bodyweightUnit: BodyUnit
  /** 0 = Sunday, 1 = Monday */
  weekStartsOn: 0 | 1
  /** While today <= deloadUntil, new sessions are marked as deload. */
  deloadUntil: string | null
  /**
   * Up to 3 joints to flag after each session. Missing on rows saved before
   * joints were configurable; read through resolveSettings, never directly.
   */
  joints?: JointDef[]
  /** Priority tier per muscle group. Missing on older rows; see resolveSettings. */
  muscleTiers?: MuscleTiers
}

/**
 * Daily recovery/readiness metrics from a wearable (WHOOP today). One row per
 * day and source: id = `${source}:${date}`. Every field is optional so other
 * sources (or the WHOOP API later) can fill what they have.
 */
export interface DailyMetric extends SyncMeta {
  date: string // yyyy-mm-dd (the day the recovery applies to)
  source: 'whoop'
  recovery: number | null // 0–100 %
  hrv: number | null // ms
  rhr: number | null // bpm
  strain: number | null // 0–21
  sleepPerformance: number | null // %
  sleepHours: number | null
}

export type SyncedTable = 'exercises' | 'blocks' | 'sessions' | 'entries' | 'bodyweights' | 'settings' | 'metrics'
export const SYNCED_TABLES: SyncedTable[] = [
  'exercises',
  'blocks',
  'sessions',
  'entries',
  'bodyweights',
  'settings',
  'metrics',
]
