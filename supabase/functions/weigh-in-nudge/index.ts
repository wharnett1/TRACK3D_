// Supabase Edge Function: weekly weigh-in nudge via Web Push.
//
// Called hourly by pg_cron (see README). For each enabled push subscription it
// checks the user's local time; at their reminder hour, if the week is ending
// with fewer than 3 weigh-ins (and none today), it sends a push notification.
//
// Secrets (supabase secrets set ...): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY,
// VAPID_SUBJECT (e.g. mailto:you@example.com), CRON_SECRET.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import webpush from 'npm:web-push@3.6.7'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { localParts, nudgeDecision, nudgeMessage } from '../_shared/nudge.ts'

const lookback = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 8)
  return d.toISOString().slice(0, 10)
}

const env = (k: string) => {
  const v = Deno.env.get(k)
  if (!v) throw new Error(`Missing secret ${k}`)
  return v
}

Deno.serve(async (req) => {
  if (req.headers.get('Authorization') !== `Bearer ${env('CRON_SECRET')}`) return new Response('Unauthorized', { status: 401 })

  const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
  webpush.setVapidDetails(env('VAPID_SUBJECT'), env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'))
  const force = new URL(req.url).searchParams.get('force') === '1' // for testing: ignore hour/day rules

  const { data: subs, error } = await sb.from('push_subscriptions').select('*').eq('enabled', true)
  if (error) return new Response(error.message, { status: 500 })

  const now = new Date()
  const results: Record<string, string> = {}
  for (const sub of subs ?? []) {
    const local = localParts(now, sub.tz || 'UTC')
    if (!force && (local.hour !== sub.hour || sub.last_sent_on === local.date)) continue

    const { data: rows, error: qErr } = await sb
      .from('records')
      .select('data')
      .eq('user_id', sub.user_id)
      .eq('tbl', 'bodyweights')
      .eq('deleted', false)
      .gte('data->>date', lookback(local.date)) // last 8 days; the exact week filter is in nudgeDecision
    if (qErr) {
      results[sub.endpoint.slice(-12)] = `query error: ${qErr.message}`
      continue
    }
    const dates = (rows ?? []).map((r: { data: { date?: string } }) => r.data?.date).filter((d): d is string => !!d)
    const decision = nudgeDecision({ weighInDates: dates, today: local.date, weekday: local.weekday, weekStartsOn: sub.week_starts_on })
    if (!force && !decision.send) continue

    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(nudgeMessage(decision)),
        { TTL: 6 * 3600 },
      )
      await sb.from('push_subscriptions').update({ last_sent_on: local.date }).eq('endpoint', sub.endpoint)
      results[sub.endpoint.slice(-12)] = 'sent'
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode
      // Subscription expired or revoked: clean it up.
      if (status === 404 || status === 410) await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
      results[sub.endpoint.slice(-12)] = `failed (${status ?? (e as Error).message})`
    }
  }
  return Response.json({ checked: subs?.length ?? 0, results })
})
