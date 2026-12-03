import { z } from 'zod'
import { db, notify } from '../db/db'
import { SYNCED_TABLES, type Entry, type Exercise, type Session, type SyncedTable } from '../db/types'
import { resolveSettings } from './settings'

const BACKUP_VERSION = 1

const rowSchema = z.object({ id: z.string(), updatedAt: z.number(), deleted: z.union([z.literal(0), z.literal(1)]).optional() }).loose()

// Minimal per-table shape checks so a damaged backup can't import rows that crash screens.
const TABLE_SHAPES: Record<string, z.ZodType> = {
  exercises: z.object({ name: z.string(), primary: z.array(z.string()), secondary: z.array(z.string()), repMin: z.number(), repMax: z.number(), increment: z.number() }).loose(),
  blocks: z.object({ number: z.number(), startDate: z.string(), templates: z.object({ A1: z.array(z.any()), A2: z.array(z.any()), P: z.array(z.any()) }).loose() }).loose(),
  sessions: z.object({ type: z.enum(['A1', 'A2', 'P']), date: z.string(), startedAt: z.number(), status: z.string(), joints: z.record(z.string(), z.any()) }).loose(),
  entries: z.object({ sessionId: z.string(), exerciseId: z.string(), date: z.string(), startedAt: z.number(), sets: z.array(z.object({ done: z.boolean() }).loose()) }).loose(),
  bodyweights: z.object({ date: z.string(), weight: z.number() }).loose(),
  metrics: z.object({ date: z.string(), source: z.string() }).loose(),
  settings: z.object({}).loose(),
}
const backupSchema = z.object({
  app: z.literal('track3d'),
  version: z.number(),
  exportedAt: z.string(),
  tables: z.record(z.string(), z.array(rowSchema)),
})
export type Backup = z.infer<typeof backupSchema>

export async function buildBackup(): Promise<Backup> {
  const tables: Record<string, unknown[]> = {}
  for (const t of SYNCED_TABLES) {
    const rows = await db.table(t).toArray()
    tables[t] = rows.filter((r) => r.deleted !== 1).map(({ dirty: _d, ...r }) => r)
  }
  return { app: 'track3d', version: BACKUP_VERSION, exportedAt: new Date().toISOString(), tables: tables as Backup['tables'] }
}

/** Merge a backup into local data: a row is taken when it's new or newer than the local copy. */
export async function importBackup(json: string): Promise<{ added: number; updated: number; skipped: number }> {
  const parsed = backupSchema.parse(JSON.parse(json))
  let added = 0
  let updated = 0
  let skipped = 0
  for (const t of SYNCED_TABLES) {
    const rows = parsed.tables[t] ?? []
    const table = db.table(t as SyncedTable)
    await db.transaction('rw', table, async () => {
      for (const r of rows) {
        if (r.deleted !== 1 && TABLE_SHAPES[t] && !TABLE_SHAPES[t].safeParse(r).success) {
          skipped++
          continue
        }
        const local = await table.get(r.id)
        if (local && local.updatedAt >= r.updatedAt) {
          skipped++
          continue
        }
        await table.put({ ...r, deleted: r.deleted ?? 0, dirty: 1 })
        if (local) updated++
        else added++
      }
    })
  }
  notify() // schedule a sync for the imported rows
  return { added, updated, skipped }
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const toCSV = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n'

export async function setsCSV(): Promise<string> {
  const [sessions, entries, exercises, blocks, settingsRow] = await Promise.all([
    db.sessions.toArray(),
    db.entries.toArray(),
    db.exercises.toArray(),
    db.blocks.toArray(),
    db.settings.get('settings'),
  ])
  const joints = resolveSettings(settingsRow).joints
  const jointCol = (label: string) => `joint_${label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')}`
  const sMap = new Map<string, Session>(sessions.filter((s) => !s.deleted).map((s) => [s.id, s]))
  const exMap = new Map<string, Exercise>(exercises.map((e) => [e.id, e]))
  const bMap = new Map(blocks.map((b) => [b.id, b.number]))
  const header = ['date', 'session_type', 'block', 'deload', 'order', 'exercise', 'set', 'weight', 'unit', 'reps', 'rir', 'swapped_from', 'warmup', ...joints.map((j) => jointCol(j.label)), 'session_id']
  const out: unknown[][] = [header]
  const live = entries.filter((e: Entry) => !e.deleted && !e.skipped && sMap.has(e.sessionId)).sort((a, b) => a.startedAt - b.startedAt || a.order - b.order)
  for (const e of live) {
    const s = sMap.get(e.sessionId)!
    const ex = exMap.get(e.exerciseId)
    e.sets.forEach((set, i) => {
      if (!set.done) return
      out.push([
        e.date,
        e.sessionType,
        bMap.get(s.blockId) ?? '',
        s.deload ? 1 : 0,
        e.order + 1,
        ex?.name ?? e.exerciseId,
        i + 1,
        set.weight,
        ex?.unit ?? '',
        set.reps,
        set.rir,
        e.swappedFromId ? (exMap.get(e.swappedFromId)?.name ?? e.swappedFromId) : '',
        ex?.warmup ? 1 : 0,
        ...joints.map((j) => s.joints[j.id] ?? ''),
        s.id,
      ])
    })
  }
  return toCSV(out)
}

export async function bodyweightCSV(): Promise<string> {
  const rows = (await db.bodyweights.orderBy('date').toArray()).filter((b) => !b.deleted)
  return toCSV([['date', 'weight', 'unit'], ...rows.map((b) => [b.date, b.weight, b.unit])])
}

/** Save a file: share sheet on phones (iOS standalone apps can't download), anchor download elsewhere. */
export async function saveFile(name: string, content: string, type: string): Promise<void> {
  const file = new File([content], name, { type })
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
  if (nav.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
    try {
      await nav.share({ files: [file], title: name })
      return
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
    }
  }
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
