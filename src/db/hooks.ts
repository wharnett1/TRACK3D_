import { useLiveQuery } from 'dexie-react-hooks'
import { alive, db } from './db'
import type { Block, BodyWeight, DailyMetric, Entry, Exercise, Session } from './types'
import { currentBlock } from '../lib/training'
import { resolveSettings, type ResolvedSettings } from '../lib/settings'

/** Settings with defaults applied (see lib/settings.ts). */
export function useSettings(): ResolvedSettings {
  return resolveSettings(useLiveQuery(() => db.settings.get('settings'), []))
}

export function useBlocks(): Block[] | undefined {
  return useLiveQuery(async () => (await db.blocks.toArray()).filter(alive).sort((a, b) => a.number - b.number), [])
}

export function useCurrentBlock(): Block | undefined {
  const blocks = useBlocks()
  return blocks ? currentBlock(blocks) : undefined
}

export function useExercises(): Map<string, Exercise> | undefined {
  // Includes deleted rows' absence only; archived exercises are kept so history renders.
  return useLiveQuery(async () => new Map((await db.exercises.toArray()).filter(alive).map((e) => [e.id, e])), [])
}

export function useSessions(): Session[] | undefined {
  return useLiveQuery(
    async () => (await db.sessions.orderBy('startedAt').reverse().toArray()).filter(alive),
    [],
  )
}

export function useActiveSession(): Session | null | undefined {
  return useLiveQuery(async () => {
    const active = (await db.sessions.where('status').equals('active').toArray()).filter(alive)
    return active.sort((a, b) => b.startedAt - a.startedAt)[0] ?? null
  }, [])
}

export function useSession(id: string | undefined): Session | null | undefined {
  return useLiveQuery(async () => (id ? ((await db.sessions.get(id)) ?? null) : null), [id])
}

export function useSessionEntries(sessionId: string | undefined): Entry[] | undefined {
  return useLiveQuery(
    async () =>
      sessionId
        ? (await db.entries.where('sessionId').equals(sessionId).toArray()).filter(alive).sort((a, b) => a.order - b.order)
        : [],
    [sessionId],
  )
}

/** All live entries for the given exercises (for previous-performance lookups and charts). */
export function useEntriesFor(exerciseIds: string[]): Entry[] | undefined {
  const key = [...new Set(exerciseIds)].sort().join('|')
  return useLiveQuery(
    async () => (key ? (await db.entries.where('exerciseId').anyOf(key.split('|')).toArray()).filter(alive) : []),
    [key],
  )
}

export function useAllEntries(): Entry[] | undefined {
  return useLiveQuery(async () => (await db.entries.toArray()).filter(alive), [])
}

export function useBodyweights(): BodyWeight[] | undefined {
  return useLiveQuery(async () => (await db.bodyweights.orderBy('date').toArray()).filter(alive), [])
}

/** Wearable metrics keyed by date. */
export function useMetrics(): Map<string, DailyMetric> | undefined {
  return useLiveQuery(async () => new Map((await db.metrics.toArray()).filter(alive).map((m) => [m.date, m])), [])
}

/** A device-local (never synced) meta value: undefined while loading, null when unset. */
export function useMeta<T>(key: string): T | null | undefined {
  return useLiveQuery(async () => ((await db.meta.get(key))?.value as T | undefined) ?? null, [key])
}
