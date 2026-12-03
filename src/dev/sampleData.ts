// Generates realistic sample history (rotation, double progression, joint
// flags, bodyweight), dated relative to today. Offered on the first screen and
// in Settings so the app can be explored without an account. While it's loaded
// the `sampleData` flag is set, which keeps sync off so it never reaches Supabase.

import { db, getMeta, newId, notify, setMeta, stamp } from '../db/db'
import { resolveSettings } from '../lib/settings'
import type { BodyWeight, DailyMetric, Entry, Exercise, Session, SessionType, SetLog } from '../db/types'
import { addDaysISO, todayISO } from '../lib/dates'
import { contextOf, currentBlock } from '../lib/training'

const START_WEIGHTS: Record<string, number> = {
  'ex-ext-rot': 10,
  'ex-jm-press': 75,
  'ex-oh-cable-ext': 45,
  'ex-sa-oh-ext': 20,
  'ex-lateral': 20,
  'ex-shoulder-press': 90,
  'ex-chest-press': 120,
  'ex-pec-fly': 90,
  'ex-cable-crunch': 70,
  'ex-leg-ext': 110,
  'ex-pushdown': 50,
  'ex-adductor': 120,
  'ex-preacher': 25,
  'ex-incline-curl': 25,
  'ex-bayesian': 20,
  'ex-pulldown': 130,
  'ex-cs-row': 110,
  'ex-wide-row': 100,
  'ex-hammer': 30,
  'ex-face-pull': 35,
  'ex-rear-fly': 60,
  'ex-rev-crunch': 0,
  'ex-leg-curl': 90,
  'ex-back-ext': 25,
}

// Deterministic PRNG so sample data is reproducible.
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
}

export const SAMPLE_FLAG = 'sampleData'

export const isSampleDataLoaded = async () => !!(await getMeta<number>(SAMPLE_FLAG))

export async function loadSampleData(weeks = 8): Promise<void> {
  // Set first, so even a partly loaded sample is never synced.
  await setMeta(SAMPLE_FLAG, Date.now())
  const rand = rng(42)
  const joints = resolveSettings(await db.settings.get('settings')).joints
  const block = currentBlock(await db.blocks.toArray())
  if (!block) throw new Error('No block')
  const exercises = new Map((await db.exercises.toArray()).map((e) => [e.id, e]))
  const today = todayISO()
  const start = addDaysISO(today, -weeks * 7)

  const meta = () => ({ updatedAt: stamp(), deleted: 0 as const, dirty: 1 as const })
  await db.blocks.update(block.id, { startDate: start, ...meta() })

  // Progress state per exercise + context.
  const state = new Map<string, { w: number; reps: number[] }>()
  const sessions: Session[] = []
  const entries: Entry[] = []
  const rotation: SessionType[] = ['A1', 'P', 'A2', 'P']
  let day = 0
  let r = 0

  while (day < weeks * 7 - 1) {
    const type = rotation[r % rotation.length]
    const date = addDaysISO(start, day)
    const startedAt = new Date(`${date}T17:30:00`).getTime() + Math.floor(rand() * 3600_000)
    const weekIdx = Math.floor(day / 7)
    // The first joint gets worse late in the block; the others flare occasionally.
    const firstJoint = weekIdx >= 5 && rand() < 0.45 ? 1 + Math.floor(rand() * 2) : rand() < 0.15 ? 1 : 0
    const flags = [firstJoint, rand() < 0.08 ? 1 : 0, rand() < 0.1 ? 1 : 0]
    const session: Session = {
      id: newId(),
      blockId: block.id,
      type,
      date,
      startedAt,
      endedAt: null as number | null,
      status: 'done',
      deload: false,
      joints: Object.fromEntries(joints.map((j, i) => [j.id, flags[i] ?? 0])),
      notes: '',
      ...meta(),
    }
    sessions.push(session)

    let clock = startedAt
    block.templates[type].forEach((slot, order) => {
      const ex = exercises.get(slot.exerciseId) as Exercise
      if (slot.optional && rand() < 0.6) return
      let exerciseId = slot.exerciseId
      let swappedFromId: string | null = null
      // Occasionally the overhead setup is taken.
      if (exerciseId === 'ex-oh-cable-ext' && rand() < 0.12) {
        exerciseId = 'ex-sa-oh-ext'
        swappedFromId = slot.exerciseId
      }
      const e = exercises.get(exerciseId) as Exercise
      const ctx = contextOf(slot.compare, type)
      const key = `${exerciseId}/${ctx}`
      const nSets = slot.setsMin + Math.floor(rand() * (slot.setsMax - slot.setsMin + 1))
      let st = state.get(key)
      if (!st) {
        st = { w: START_WEIGHTS[exerciseId] ?? 50, reps: Array.from({ length: 4 }, (_, i) => Math.max(e.repMin, e.repMin + 2 - i)) }
        state.set(key, st)
      }
      clock += 120_000 // walk to the next station / warm up
      const easyLift = exerciseId === 'ex-leg-ext' || exerciseId === 'ex-adductor'
      const sets: SetLog[] = Array.from({ length: nSets }, (_, i) => {
        clock += (i === 0 ? 40 : 75 + Math.floor(rand() * 120)) * 1000
        return {
          weight: st!.w,
          reps: Math.min(e.repMax + 1, st!.reps[i] ?? e.repMin),
          rir: rand() < 0.5 ? (easyLift ? 3 + Math.floor(rand() * 2) : Math.floor(rand() * 3)) : null,
          done: true,
          at: clock,
        }
      })
      entries.push({
        id: newId(),
        sessionId: session.id,
        exerciseId,
        slotId: slot.id,
        order,
        sessionType: type,
        date,
        startedAt,
        compare: slot.compare,
        setsMin: slot.setsMin,
        setsMax: slot.setsMax,
        optional: slot.optional,
        skipped: false,
        swappedFromId,
        swapKind: swappedFromId ? 'fallback' : null,
        sets,
        notes: '',
        ...meta(),
      })
      if (ex.warmup) return
      // Double progression for next time.
      if (sets.every((s) => (s.reps ?? 0) >= e.repMax)) {
        st.w = Math.round((st.w + e.increment) * 100) / 100
        st.reps = st.reps.map((_, i) => Math.max(e.repMin, e.repMin + 1 - i))
      } else {
        // A couple of lifts progress slowly so the stall detection has something to show.
        const p = exerciseId === 'ex-face-pull' || exerciseId === 'ex-cable-crunch' ? 0.12 : 0.8
        st.reps = st.reps.map((x) => (rand() < p ? x + 1 : x))
      }
    })

    session.endedAt = clock + 60_000
    r += 1
    day += type === 'P' ? 2 + (rand() < 0.3 ? 1 : 0) : 1
  }

  const bodyweights: BodyWeight[] = []
  for (let d = 0; d < weeks * 7; d++) {
    if (rand() < 0.55) {
      const date = addDaysISO(start, d)
      bodyweights.push({ id: `bw:${date}`, date, weight: Math.round((180 + d * 0.04 + (rand() - 0.5) * 2.4) * 10) / 10, unit: 'lb', ...meta() })
    }
  }

  // Synthetic WHOOP-style recovery for each day.
  const metrics: DailyMetric[] = []
  for (let d = 0; d < weeks * 7; d++) {
    const date = addDaysISO(start, d)
    const recovery = Math.max(5, Math.min(99, Math.round(62 + (rand() - 0.5) * 70)))
    metrics.push({
      id: `whoop:${date}`,
      date,
      source: 'whoop',
      recovery,
      hrv: Math.round(45 + recovery * 0.35 + (rand() - 0.5) * 10),
      rhr: Math.round(60 - recovery * 0.1),
      strain: Math.round((8 + rand() * 9) * 10) / 10,
      sleepPerformance: Math.round(60 + recovery * 0.35),
      sleepHours: Math.round((6 + rand() * 2.2) * 10) / 10,
      ...meta(),
    })
  }

  await db.transaction('rw', [db.sessions, db.entries, db.bodyweights, db.metrics], async () => {
    await db.sessions.bulkPut(sessions)
    await db.entries.bulkPut(entries)
    await db.bodyweights.bulkPut(bodyweights)
    await db.metrics.bulkPut(metrics)
  })
  // Let the sync status and pending counts catch up (sync itself stays off).
  notify()
}

/** Erase sample data and start fresh (no welcome card again on this device). Reload afterwards. */
export async function eraseSampleData(): Promise<void> {
  await eraseLocalData()
  await setMeta(WELCOME_DISMISSED, Date.now())
}

export const WELCOME_DISMISSED = 'welcomeDismissed'

/** Wipe every local table (sample flag and sync binding included) and re-seed the default program. */
export async function eraseLocalData(): Promise<void> {
  await db.delete()
  await db.open()
}
