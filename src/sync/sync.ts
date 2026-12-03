// Offline-first sync. IndexedDB (Dexie) is the source of truth; this module
// pushes dirty rows and pulls remote changes whenever the app is online.
//
// Protocol (single generic `records` table on the server):
// - push: upsert rows; the server keeps a row only if its updated_at is newer
//   (last-write-wins per row). Deletes are tombstones (deleted = true).
// - pull: fetch rows with rev > cursor. `rev` is a server-assigned sequence,
//   so device clock skew can never make us miss a change.

import { useSyncExternalStore } from 'react'
import { db, getMeta, observeStamp, onLocalChange, setMeta } from '../db/db'
import { SYNCED_TABLES, type SyncedTable } from '../db/types'
import { getSupabase, supabaseBackend } from './supabase'

export interface RemoteRow {
  tbl: string
  id: string
  data: Record<string, unknown>
  updated_at: number
  deleted: boolean
}
export interface PulledRow extends RemoteRow {
  rev: number
}

export interface SyncBackend {
  userId(): Promise<string | null>
  push(rows: RemoteRow[]): Promise<void>
  pull(afterRev: number, limit: number): Promise<PulledRow[]>
}

const PUSH_CHUNK = 200
const PULL_PAGE = 500

export async function pushChanges(backend: SyncBackend): Promise<number> {
  let pushed = 0
  for (const t of SYNCED_TABLES) {
    const table = db.table(t)
    const dirty = await table.where('dirty').equals(1).toArray()
    for (let i = 0; i < dirty.length; i += PUSH_CHUNK) {
      const chunk = dirty.slice(i, i + PUSH_CHUNK)
      await backend.push(
        chunk.map((r) => {
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { dirty: _d, ...data } = r
          return { tbl: t, id: r.id, data, updated_at: r.updatedAt, deleted: r.deleted === 1 }
        }),
      )
      // Clear the flag only if the row wasn't edited again while we were pushing.
      await db.transaction('rw', table, async () => {
        for (const r of chunk) {
          const cur = await table.get(r.id)
          if (cur && cur.updatedAt === r.updatedAt) await table.update(r.id, { dirty: 0 })
        }
      })
      pushed += chunk.length
    }
  }
  return pushed
}

/** Merge remote rows: remote wins unless the local row has a newer unpushed edit. */
export async function applyRemote(rows: RemoteRow[]): Promise<void> {
  const byTable = new Map<SyncedTable, RemoteRow[]>()
  for (const r of rows) {
    if (!SYNCED_TABLES.includes(r.tbl as SyncedTable)) continue
    const list = byTable.get(r.tbl as SyncedTable) ?? []
    list.push(r)
    byTable.set(r.tbl as SyncedTable, list)
  }
  for (const [t, list] of byTable) {
    const table = db.table(t)
    await db.transaction('rw', table, async () => {
      for (const r of list) {
        observeStamp(r.updated_at)
        const local = await table.get(r.id)
        if (local && local.dirty === 1 && local.updatedAt > r.updated_at) continue
        await table.put({ ...r.data, id: r.id, updatedAt: r.updated_at, deleted: r.deleted ? 1 : 0, dirty: 0 })
      }
    })
  }
}

const TABLES_KEY = SYNCED_TABLES.join(',')

/**
 * Bind this device's data to an account before syncing.
 * - First sign-in: everything local is uploaded (all rows marked dirty).
 * - Same account: nothing to do.
 * - Different account: refuse (the caller asks the user to merge or erase).
 * Also restarts the pull from scratch when the set of synced tables changed, so
 * rows an older app version skipped are fetched after an update.
 */
export async function prepareAccount(userId: string): Promise<'ok' | 'mismatch'> {
  const stored = await getMeta<string>('syncUser')
  if (stored && stored !== userId) return 'mismatch'
  if (!stored) await adoptAccount(userId)
  if ((await getMeta<string>('syncTables')) !== TABLES_KEY) {
    await setMeta('syncTables', TABLES_KEY)
    await setMeta('syncCursor', 0)
  }
  return 'ok'
}

/** Make this device's data belong to `userId`: upload all of it and pull everything. */
export async function adoptAccount(userId: string): Promise<void> {
  for (const t of SYNCED_TABLES) await db.table(t).toCollection().modify({ dirty: 1 })
  await setMeta('syncUser', userId)
  await setMeta('syncCursor', 0)
  await setMeta('syncTables', TABLES_KEY)
}

export async function pullChanges(backend: SyncBackend, userId: string): Promise<number> {
  void userId
  let cursor = (await getMeta<number>('syncCursor')) ?? 0
  let pulled = 0
  for (;;) {
    const rows = await backend.pull(cursor, PULL_PAGE)
    if (!rows.length) break
    await applyRemote(rows)
    cursor = rows[rows.length - 1].rev
    await setMeta('syncCursor', cursor)
    pulled += rows.length
    if (rows.length < PULL_PAGE) break
  }
  return pulled
}

export async function pendingCount(): Promise<number> {
  let n = 0
  for (const t of SYNCED_TABLES) n += await db.table(t).where('dirty').equals(1).count()
  return n
}

// ---------------------------------------------------------------- status & loop

export type SyncState = 'disabled' | 'signed-out' | 'account-mismatch' | 'sample-data' | 'offline' | 'idle' | 'syncing' | 'error'
export interface SyncStatus {
  state: SyncState
  pending: number
  lastSyncedAt: number | null
  error: string | null
}

let status: SyncStatus = { state: 'disabled', pending: 0, lastSyncedAt: null, error: null }
const subs = new Set<() => void>()
function setStatus(p: Partial<SyncStatus>) {
  status = { ...status, ...p }
  for (const fn of subs) fn()
}
export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn)
      return () => subs.delete(fn)
    },
    () => status,
  )
}

let running = false
let again = false

export const getSyncStatus = () => status

export async function syncNow(): Promise<void> {
  // Sample data must never reach Supabase: no push or pull until it's erased.
  if (await getMeta<number>('sampleData')) return setStatus({ state: 'sample-data', error: null })
  const pending = await pendingCount().catch(() => status.pending)
  setStatus({ pending })
  const sb = getSupabase()
  if (!sb) return setStatus({ state: 'disabled', error: null })
  if (!navigator.onLine) return setStatus({ state: 'offline', error: null })
  if (running) {
    again = true
    return
  }
  running = true
  try {
    const backend = supabaseBackend(sb)
    const userId = await backend.userId()
    if (!userId) {
      setStatus({ state: 'signed-out', error: null })
      return
    }
    if ((await prepareAccount(userId)) === 'mismatch') {
      setStatus({ state: 'account-mismatch', error: null })
      return
    }
    setStatus({ state: 'syncing', error: null })
    await pushChanges(backend)
    await pullChanges(backend, userId)
    const now = Date.now()
    await setMeta('lastSyncedAt', now)
    setStatus({ state: 'idle', lastSyncedAt: now, pending: await pendingCount() })
  } catch (e) {
    const msg = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String(e.message) : String(e)
    setStatus({ state: navigator.onLine ? 'error' : 'offline', error: msg, pending: await pendingCount() })
  } finally {
    running = false
    if (again) {
      again = false
      void syncNow()
    }
  }
}

let timer: ReturnType<typeof setTimeout> | undefined
export function scheduleSync(delay = 1500) {
  clearTimeout(timer)
  timer = setTimeout(() => void syncNow(), delay)
}

let started = false
export function startSyncLoop() {
  if (started) return
  started = true
  void getMeta<number>('lastSyncedAt').then((t) => t && setStatus({ lastSyncedAt: t }))
  onLocalChange(() => {
    void pendingCount().then((pending) => setStatus({ pending }))
    scheduleSync()
  })
  window.addEventListener('online', () => scheduleSync(300))
  window.addEventListener('offline', () => setStatus({ state: getSupabase() ? 'offline' : 'disabled' }))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleSync(300)
  })
  setInterval(() => {
    if (document.visibilityState === 'visible') void syncNow()
  }, 60_000)
  getSupabase()?.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') scheduleSync(100)
  })
  scheduleSync(800)
}
