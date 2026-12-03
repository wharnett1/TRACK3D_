import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { PulledRow, RemoteRow, SyncBackend } from './sync'

// Config comes from build-time env vars, or can be entered in Settings and is
// then kept in localStorage (so a deployed build needs no rebuild).
const LS_KEY = 'track3d.supabase'

export interface SupabaseConfig {
  url: string
  key: string
}

export function getSupabaseConfig(): SupabaseConfig | null {
  const env = import.meta.env
  const url = env.VITE_SUPABASE_URL as string | undefined
  const key = (env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_ANON_KEY) as string | undefined
  if (url && key) return { url, key }
  try {
    const raw = localStorage.getItem(LS_KEY)
    if (raw) {
      const c = JSON.parse(raw) as SupabaseConfig
      if (c.url && c.key) return c
    }
  } catch {
    /* storage unavailable */
  }
  return null
}

export const configFromEnv = () => !!import.meta.env.VITE_SUPABASE_URL

export function saveSupabaseConfig(c: SupabaseConfig | null) {
  if (c) localStorage.setItem(LS_KEY, JSON.stringify(c))
  else localStorage.removeItem(LS_KEY)
  client = undefined
}

let client: SupabaseClient | null | undefined
export function getSupabase(): SupabaseClient | null {
  if (client !== undefined) return client
  const c = getSupabaseConfig()
  client = c ? createClient(c.url, c.key, { auth: { persistSession: true, autoRefreshToken: true } }) : null
  return client
}

export function supabaseBackend(sb: SupabaseClient): SyncBackend {
  return {
    async userId() {
      const { data } = await sb.auth.getSession()
      return data.session?.user.id ?? null
    },
    async push(rows: RemoteRow[]) {
      const { error } = await sb.rpc('push_records', { payload: rows })
      if (error) throw error
    },
    async pull(afterRev: number, limit: number) {
      const { data, error } = await sb
        .from('records')
        .select('tbl,id,data,updated_at,deleted,rev')
        .gt('rev', afterRev)
        .order('rev', { ascending: true })
        .limit(limit)
      if (error) throw error
      return (data ?? []).map((r) => ({ ...r, updated_at: Number(r.updated_at), rev: Number(r.rev) })) as PulledRow[]
    },
  }
}
