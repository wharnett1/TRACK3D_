// Runs the real Supabase migration against Postgres (PGlite, in-process WASM)
// with a minimal stand-in for Supabase's auth schema, then exercises the sync
// contract: last-write-wins upserts, tombstones, rev ordering and RLS.
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'

const MIGRATION = readFileSync(new URL('./migrations/0001_records.sql', import.meta.url), 'utf8')
const PUSH_MIGRATION = readFileSync(new URL('./migrations/0002_push.sql', import.meta.url), 'utf8')
const U1 = '11111111-1111-1111-1111-111111111111'
const U2 = '22222222-2222-2222-2222-222222222222'

let db: PGlite

async function as<T>(user: string, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${user}', false);`)
  try {
    return await fn()
  } finally {
    await db.exec(`reset role;`)
  }
}

const push = (rows: unknown[]) => db.query<{ push_records: number }>('select public.push_records($1::jsonb)', [JSON.stringify(rows)])
const pull = (after: number) =>
  db.query<{ tbl: string; id: string; data: Record<string, unknown>; updated_at: string; deleted: boolean; rev: string }>(
    'select tbl, id, data, updated_at, deleted, rev from public.records where rev > $1 order by rev',
    [after],
  )

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
    grant usage on schema public to authenticated, anon;
    insert into auth.users values ('${U1}'), ('${U2}');
  `)
  await db.exec(MIGRATION)
  await db.exec(PUSH_MIGRATION)
})

describe('records migration', () => {
  it('upserts with last-write-wins and assigns increasing revs', async () => {
    await as(U1, async () => {
      await push([{ tbl: 'exercises', id: 'ex-1', data: { name: 'A' }, updated_at: 100, deleted: false }])
      await push([{ tbl: 'exercises', id: 'ex-1', data: { name: 'older' }, updated_at: 50, deleted: false }]) // ignored
      await push([{ tbl: 'exercises', id: 'ex-1', data: { name: 'B' }, updated_at: 200, deleted: false }])
      await push([{ tbl: 'bodyweights', id: 'bw:2026-11-01', data: { weight: 180 }, updated_at: 10, deleted: false }])
      const { rows } = await pull(0)
      expect(rows).toHaveLength(2)
      const ex = rows.find((r) => r.id === 'ex-1')!
      expect(ex.data.name).toBe('B')
      expect(Number(ex.updated_at)).toBe(200)
      // The later write got the higher rev.
      expect(Number(rows.at(-1)!.rev)).toBeGreaterThan(Number(rows[0].rev))
      const cursor = Number(rows.at(-1)!.rev)
      expect((await pull(cursor)).rows).toHaveLength(0)
    })
  })

  it('syncs tombstones', async () => {
    await as(U1, async () => {
      await push([{ tbl: 'exercises', id: 'ex-1', data: { name: 'B' }, updated_at: 300, deleted: true }])
      const ex = (await pull(0)).rows.find((r) => r.id === 'ex-1')!
      expect(ex.deleted).toBe(true)
    })
  })

  it('isolates users with RLS (same ids, separate rows)', async () => {
    await as(U2, async () => {
      expect((await pull(0)).rows).toHaveLength(0)
      await push([{ tbl: 'exercises', id: 'ex-1', data: { name: 'U2 row' }, updated_at: 1, deleted: false }])
      const rows = (await pull(0)).rows
      expect(rows).toHaveLength(1)
      expect(rows[0].data.name).toBe('U2 row')
    })
    await as(U1, async () => {
      const ex = (await pull(0)).rows.find((r) => r.id === 'ex-1')!
      expect(ex.data.name).toBe('B')
    })
  })

  it('rejects unauthenticated pushes', async () => {
    await db.exec(`set role anon; select set_config('request.jwt.claim.sub', '', false);`)
    await expect(push([{ tbl: 'x', id: 'y', data: {}, updated_at: 1, deleted: false }])).rejects.toThrow()
    await db.exec('reset role;')
  })
})

describe('push_subscriptions migration', () => {
  it('lets users manage only their own subscriptions', async () => {
    await as(U1, () => db.query(`insert into public.push_subscriptions (endpoint, p256dh, auth, tz) values ('https://push/u1', 'k', 'a', 'America/New_York')`))
    await as(U2, async () => {
      expect((await db.query('select * from public.push_subscriptions')).rows).toHaveLength(0)
      await expect(db.query(`insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values ('https://push/x', '${U1}', 'k', 'a')`)).rejects.toThrow()
    })
    await as(U1, async () => {
      const { rows } = await db.query<{ hour: number; week_starts_on: number }>('select hour, week_starts_on from public.push_subscriptions')
      expect(rows).toEqual([{ hour: 18, week_starts_on: 1 }])
    })
  })
})
