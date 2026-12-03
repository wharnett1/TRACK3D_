import Dexie, { type EntityTable } from 'dexie'
import type {
  Block,
  BodyWeight,
  DailyMetric,
  Entry,
  Exercise,
  Session,
  Settings,
  SyncMeta,
  SyncedTable,
} from './types'
import { seedBlock, seedExercises } from './seed'

export interface MetaRow {
  key: string
  value: unknown
}

export class TrackDB extends Dexie {
  exercises!: EntityTable<Exercise, 'id'>
  blocks!: EntityTable<Block, 'id'>
  sessions!: EntityTable<Session, 'id'>
  entries!: EntityTable<Entry, 'id'>
  bodyweights!: EntityTable<BodyWeight, 'id'>
  settings!: EntityTable<Settings, 'id'>
  metrics!: EntityTable<DailyMetric, 'id'>
  /** Local-only bookkeeping (sync cursor etc.). Never synced. */
  meta!: EntityTable<MetaRow, 'key'>

  constructor(name = 'track3d') {
    super(name)
    this.version(1).stores({
      exercises: 'id, dirty',
      blocks: 'id, dirty, number',
      sessions: 'id, dirty, startedAt, status, date',
      entries: 'id, dirty, sessionId, exerciseId',
      bodyweights: 'id, dirty, date',
      settings: 'id, dirty',
      meta: 'key',
    })
    // v2: wearable daily metrics (WHOOP import).
    this.version(2).stores({ metrics: 'id, dirty, date' })
    this.on('populate', async (tx) => {
      await tx.table('exercises').bulkAdd(seedExercises())
      await tx.table('blocks').add(seedBlock())
    })
  }
}

export const db = new TrackDB()

// ---------------------------------------------------------------------------
// Write helpers. All app writes go through these so every change is stamped
// and marked dirty for the sync engine.

let lastStamp = 0
/**
 * Strictly increasing ms timestamp (a hybrid logical clock): never goes
 * backwards, even if the device clock does, and always moves past any stamp
 * seen from other devices (see observeStamp).
 */
export function stamp(): number {
  const now = Date.now()
  lastStamp = now > lastStamp ? now : lastStamp + 1
  return lastStamp
}

/** A stamp strictly newer than `prev`, so an edit always wins over the version it was made from. */
export function stampAfter(prev: number | undefined): number {
  const s = stamp()
  if (prev != null && prev >= s) {
    lastStamp = prev + 1
    return lastStamp
  }
  return s
}

/** Advance the local clock past a stamp received from another device. */
export function observeStamp(ts: number) {
  if (ts > lastStamp) lastStamp = ts
}

const listeners = new Set<() => void>()
/** Subscribe to local writes (used to schedule a sync). */
export function onLocalChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
export function notify() {
  for (const fn of listeners) fn()
}

type RowOf<T extends SyncedTable> = T extends 'exercises'
  ? Exercise
  : T extends 'blocks'
    ? Block
    : T extends 'sessions'
      ? Session
      : T extends 'entries'
        ? Entry
        : T extends 'bodyweights'
          ? BodyWeight
          : T extends 'metrics'
            ? DailyMetric
            : Settings

export type NewRow<R extends SyncMeta> = Omit<R, 'updatedAt' | 'dirty' | 'deleted'> & {
  deleted?: 0 | 1
}

export async function put<T extends SyncedTable>(table: T, row: NewRow<RowOf<T>>): Promise<RowOf<T>> {
  const t = db.table(table)
  const full = await db.transaction('rw', t, async () => {
    const cur = await t.get(row.id)
    const next = { ...row, deleted: row.deleted ?? 0, updatedAt: stampAfter(cur?.updatedAt), dirty: 1 } as RowOf<T>
    await t.put(next)
    return next
  })
  notify()
  return full
}

export async function bulkPut<T extends SyncedTable>(table: T, rows: NewRow<RowOf<T>>[]): Promise<void> {
  if (!rows.length) return
  const t = db.table(table)
  await db.transaction('rw', t, async () => {
    const existing = await t.bulkGet(rows.map((r) => r.id))
    await t.bulkPut(rows.map((row, i) => ({ ...row, deleted: row.deleted ?? 0, updatedAt: stampAfter(existing[i]?.updatedAt), dirty: 1 })))
  })
  notify()
}

export async function patch<T extends SyncedTable>(
  table: T,
  id: string,
  changes: Partial<Omit<RowOf<T>, 'id' | 'updatedAt' | 'dirty'>>,
): Promise<void> {
  const t = db.table(table)
  await db.transaction('rw', t, async () => {
    const cur = await t.get(id)
    await t.update(id, { ...changes, updatedAt: stampAfter(cur?.updatedAt), dirty: 1 })
  })
  notify()
}

/** Run several writes atomically (e.g. a session and its entries). */
export async function atomically<T>(tables: SyncedTable[], fn: () => Promise<T>): Promise<T> {
  return db.transaction('rw', tables.map((t) => db.table(t)), fn)
}

/** Soft delete: keeps a tombstone so the deletion syncs to other devices. */
export async function softDelete(table: SyncedTable, id: string): Promise<void> {
  await patch(table, id, { deleted: 1 } as never)
}

export async function softDeleteMany(table: SyncedTable, ids: string[]): Promise<void> {
  if (!ids.length) return
  await db.transaction('rw', db.table(table), async () => {
    for (const id of ids) {
      const cur = await db.table(table).get(id)
      await db.table(table).update(id, { deleted: 1, updatedAt: stampAfter(cur?.updatedAt), dirty: 1 })
    }
  })
  notify()
}

export const alive = <R extends { deleted: 0 | 1 }>(r: R | undefined | null): r is R => !!r && r.deleted !== 1

export const newId = () => crypto.randomUUID()

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined
}
export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value })
}
