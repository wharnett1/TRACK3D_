// Web Push opt-in for the weekly weigh-in nudge. Requires Supabase sync (the
// subscription is stored server-side) and a VAPID public key.

import { getSupabase } from './supabase'

const LS_KEY = 'track3d.vapidPublicKey'

export function getVapidKey(): string | null {
  const env = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined
  if (env) return env
  try {
    return localStorage.getItem(LS_KEY)
  } catch {
    return null
  }
}
export function saveVapidKey(k: string | null) {
  if (k) localStorage.setItem(LS_KEY, k)
  else localStorage.removeItem(LS_KEY)
}

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration()
  return (await reg?.pushManager.getSubscription()) ?? null
}

/** Must be called from a tap (iOS requires a user gesture for the permission prompt). */
export async function enablePush(opts: { hour: number; weekStartsOn: 0 | 1 }): Promise<void> {
  const sb = getSupabase()
  if (!sb) throw new Error('Connect Supabase sync first.')
  const vapid = getVapidKey()
  if (!vapid) throw new Error('Add the VAPID public key first.')
  if (!pushSupported()) throw new Error('This browser does not support push. On iPhone, add the app to your Home Screen first (iOS 16.4+).')
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error('Notifications were not allowed.')
  const reg = await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(vapid) }))
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } }
  const { error } = await sb.from('push_subscriptions').upsert({
    endpoint: json.endpoint,
    p256dh: json.keys.p256dh,
    auth: json.keys.auth,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    week_starts_on: opts.weekStartsOn,
    hour: opts.hour,
    enabled: true,
  })
  if (error) throw error
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription()
  if (!sub) return
  await getSupabase()?.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
  await sub.unsubscribe()
}
