import { useEffect, useRef, useState } from 'react'
import { formatDistanceToNowStrict } from 'date-fns'
import type { User } from '@supabase/supabase-js'
import { Badge, Button, Card, ConfirmSheet, Field, Page, SectionTitle, Segmented, inputCls } from '../components/ui'
import { useMeta, useMetrics, useSessions, useSettings } from '../db/hooks'
import { clearMetrics, importMetrics, updateSettings } from '../db/actions'
import { configFromEnv, getSupabase, getSupabaseConfig, saveSupabaseConfig } from '../sync/supabase'
import { adoptAccount, syncNow, useSyncStatus } from '../sync/sync'
import { currentSubscription, disablePush, enablePush, getVapidKey, pushSupported, saveVapidKey } from '../sync/push'
import { bodyweightCSV, buildBackup, importBackup, saveFile, setsCSV } from '../lib/exportData'
import { fmtShort, todayISO } from '../lib/dates'
import { parseWhoopCycles } from '../lib/whoop'
import { eraseLocalData, eraseSampleData, loadSampleData, SAMPLE_FLAG } from '../dev/sampleData'
import { SampleSyncBlock } from '../components/SampleData'
import { newId } from '../db/db'
import type { JointDef } from '../db/types'
import { MAX_JOINTS, normalizeJoints } from '../lib/settings'

export default function SettingsScreen() {
  const settings = useSettings()
  return (
    <Page title="Settings" back="/">
      <SectionTitle>Units & weeks</SectionTitle>
      <Card className="space-y-4 p-4">
        <Field label="Default unit for new exercises" hint="Each exercise can override this (lb, kg, or plate #).">
          <Segmented value={settings.defaultUnit} onChange={(v) => updateSettings({ defaultUnit: v })} options={[{ value: 'lb', label: 'lb' }, { value: 'kg', label: 'kg' }]} />
        </Field>
        <Field label="Bodyweight unit">
          <Segmented value={settings.bodyweightUnit} onChange={(v) => updateSettings({ bodyweightUnit: v })} options={[{ value: 'lb', label: 'lb' }, { value: 'kg', label: 'kg' }]} />
        </Field>
        <Field label="Week starts on" hint="Used for weekly volume, bodyweight averages and weigh-in reminders.">
          <Segmented value={settings.weekStartsOn} onChange={(v) => updateSettings({ weekStartsOn: v })} options={[{ value: 1 as const, label: 'Monday' }, { value: 0 as const, label: 'Sunday' }]} />
        </Field>
      </Card>

      <SectionTitle>Joint flags</SectionTitle>
      <JointsSection />

      <SectionTitle>Sync</SectionTitle>
      <SyncSection />

      <SectionTitle>Backup & export</SectionTitle>
      <DataSection />

      <SectionTitle>WHOOP</SectionTitle>
      <WhoopSection />

      <SectionTitle>This device</SectionTitle>
      <DeviceSection />
    </Page>
  )
}

// ---------------------------------------------------------------- joints

function JointsSection() {
  const settings = useSettings()
  const stored = settings.joints
  const storedKey = JSON.stringify(stored)
  const [draft, setDraft] = useState<JointDef[]>(stored)
  // Follow the stored list when it changes (a save here, or a sync from another device).
  const [seen, setSeen] = useState(storedKey)
  if (seen !== storedKey) {
    setSeen(storedKey)
    setDraft(stored)
  }
  const commit = (next: JointDef[]) => {
    // An emptied label keeps the joint's previous name rather than deleting it.
    const fixed = next.map((j) => (j.label.trim() ? j : { ...j, label: stored.find((s) => s.id === j.id)?.label ?? '' }))
    const clean = normalizeJoints(fixed)
    setDraft(fixed)
    if (JSON.stringify(clean) !== storedKey) void updateSettings({ joints: clean })
  }
  return (
    <Card className="space-y-3 p-4">
      <div className="text-sm text-muted">
        Rate up to {MAX_JOINTS} joints from 0–3 when you finish a session. A joint rated 2+ in 2 of your last 3 sessions triggers an early deload reminder.
        Renaming keeps a joint's history.
      </div>
      {draft.map((j, i) => (
        <div key={j.id} className="flex items-center gap-2">
          <input
            className={inputCls}
            aria-label={`Joint ${i + 1} name`}
            placeholder="e.g. Knee"
            maxLength={24}
            value={j.label}
            onChange={(e) => setDraft(draft.map((d) => (d.id === j.id ? { ...d, label: e.target.value } : d)))}
            onBlur={() => commit(draft)}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
          <Button variant="ghost" aria-label={`Remove ${j.label || 'joint'}`} onClick={() => commit(draft.filter((d) => d.id !== j.id))}>
            ✕
          </Button>
        </div>
      ))}
      {draft.length === 0 && <div className="text-sm text-muted">No joints: the joint check is skipped when you finish a session.</div>}
      {draft.length < MAX_JOINTS && (
        <Button variant="outline" className="w-full" onClick={() => setDraft([...draft, { id: newId(), label: '' }])}>
          + Add joint
        </Button>
      )}
    </Card>
  )
}

// ---------------------------------------------------------------- sync

function useAuthUser(): User | null | undefined {
  const [user, setUser] = useState<User | null | undefined>(undefined)
  useEffect(() => {
    const sb = getSupabase()
    if (!sb) return setUser(null)
    void sb.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null))
    const { data } = sb.auth.onAuthStateChange((_e, session) => setUser(session?.user ?? null))
    return () => data.subscription.unsubscribe()
  }, [])
  return user
}

function SyncSection() {
  const sample = useMeta<number>(SAMPLE_FLAG)
  const [configured, setConfigured] = useState(() => !!getSupabaseConfig())
  const status = useSyncStatus()
  const user = useAuthUser()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')

  // Sample data never reaches an account: erase it before connecting or signing in.
  if (sample) return <SampleSyncBlock />

  if (!configured) {
    return (
      <Card className="space-y-3 p-4">
        <div className="text-sm text-muted">
          Everything works offline on this device. To back up and sync across devices, create a free Supabase project, run the SQL in{' '}
          <code className="text-ink">supabase/migrations</code>, then paste the project URL and publishable key here (see README).
        </div>
        <input className={inputCls} placeholder="https://xxxx.supabase.co" value={url} onChange={(e) => setUrl(e.target.value.trim())} autoCapitalize="off" />
        <input className={inputCls} placeholder="Publishable / anon key" value={key} onChange={(e) => setKey(e.target.value.trim())} autoCapitalize="off" />
        <Button
          variant="primary"
          className="w-full"
          disabled={!/^https:\/\/.+/.test(url) || key.length < 20}
          onClick={() => {
            saveSupabaseConfig({ url, key })
            setConfigured(true)
            void syncNow()
          }}
        >
          Connect
        </Button>
      </Card>
    )
  }

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true)
    setMsg(null)
    try {
      const text = await fn()
      if (text) setMsg({ tone: 'ok', text })
    } catch (e) {
      setMsg({ tone: 'err', text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }
  const sb = getSupabase()!

  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-center justify-between">
        <div className="text-sm">
          {status.state === 'idle' && <Badge tone={status.pending ? 'warn' : 'accent'}>{status.pending ? `${status.pending} pending` : 'Synced'}</Badge>}
          {status.state === 'syncing' && <Badge tone="info">Syncing…</Badge>}
          {status.state === 'offline' && <Badge>Offline — will sync when back online</Badge>}
          {status.state === 'error' && <Badge tone="danger">Sync error</Badge>}
          {status.state === 'signed-out' && <Badge tone="warn">Signed out</Badge>}
          {status.state === 'account-mismatch' && <Badge tone="danger">Paused</Badge>}
        </div>
        {status.lastSyncedAt && <span className="text-xs text-muted">Last sync {formatDistanceToNowStrict(status.lastSyncedAt)} ago</span>}
      </div>
      {status.error && <div className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{status.error}</div>}

      {user && status.state === 'account-mismatch' && (
        <div className="space-y-2 rounded-lg border border-danger/40 bg-danger/5 p-3 text-sm">
          <div className="font-semibold text-danger">This device has data from a different account</div>
          <div className="text-muted">Sync is paused so nothing gets mixed up. Choose what to do with the data on this device:</div>
          <Button
            className="w-full"
            onClick={() =>
              run(async () => {
                await adoptAccount(user.id)
                await syncNow()
                return 'Merged this device into the account.'
              })
            }
          >
            Merge it into {user.email}
          </Button>
          <Button
            variant="danger"
            className="w-full"
            onClick={() =>
              run(async () => {
                await eraseLocalData()
                location.reload()
              })
            }
          >
            Erase this device and download {user.email}
          </Button>
        </div>
      )}
      {user ? (
        <>
          <div className="text-sm">
            Signed in as <span className="font-semibold">{user.email}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="primary" disabled={busy} onClick={() => run(async () => void (await syncNow()))}>
              Sync now
            </Button>
            <Button onClick={() => run(async () => void (await sb.auth.signOut()))}>Sign out</Button>
          </div>
          <PushReminders />
        </>
      ) : (
        <>
          <input className={inputCls} type="email" autoComplete="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <input className={inputCls} type="password" autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="primary"
              disabled={busy || !email || !password}
              onClick={() =>
                run(async () => {
                  const { error } = await sb.auth.signInWithPassword({ email, password })
                  if (error) throw error
                  setPassword('')
                  return 'Signed in — syncing.'
                })
              }
            >
              Sign in
            </Button>
            <Button
              disabled={busy || !email || password.length < 6}
              onClick={() =>
                run(async () => {
                  const { data, error } = await sb.auth.signUp({ email, password })
                  if (error) throw error
                  return data.session ? 'Account created — syncing.' : 'Check your email to confirm, then sign in here.'
                })
              }
            >
              Create account
            </Button>
          </div>
        </>
      )}
      {msg && <div className={`text-sm ${msg.tone === 'ok' ? 'text-accent' : 'text-danger'}`}>{msg.text}</div>}
      {!configFromEnv() && (
        <button
          className="text-xs text-muted underline"
          onClick={async () => {
            await sb.auth.signOut().catch(() => {})
            saveSupabaseConfig(null)
            setConfigured(false)
            void syncNow()
          }}
        >
          Disconnect Supabase project
        </button>
      )}
    </Card>
  )
}

// ---------------------------------------------------------------- data

function DataSection() {
  const fileRef = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const stamp = todayISO()
  const wrap = async (fn: () => Promise<string | void>) => {
    setMsg(null)
    try {
      const t = await fn()
      if (t) setMsg({ tone: 'ok', text: t })
    } catch (e) {
      setMsg({ tone: 'err', text: (e as Error).message })
    }
  }
  return (
    <Card className="space-y-2 p-4">
      <Button className="w-full" onClick={() => wrap(async () => saveFile(`track3d-backup-${stamp}.json`, JSON.stringify(await buildBackup(), null, 1), 'application/json'))}>
        Export full backup (JSON)
      </Button>
      <div className="grid grid-cols-2 gap-2">
        <Button onClick={() => wrap(async () => saveFile(`track3d-sets-${stamp}.csv`, await setsCSV(), 'text/csv'))}>Sets (CSV)</Button>
        <Button onClick={() => wrap(async () => saveFile(`track3d-bodyweight-${stamp}.csv`, await bodyweightCSV(), 'text/csv'))}>Bodyweight (CSV)</Button>
      </div>
      <Button variant="outline" className="w-full" onClick={() => fileRef.current?.click()}>
        Import backup (JSON)…
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          void wrap(async () => {
            const r = await importBackup(await f.text())
            return `Imported: ${r.added} new, ${r.updated} updated, ${r.skipped} already up to date.`
          })
        }}
      />
      <div className="text-xs text-muted">Import merges by last edit time, so it never overwrites newer changes on this device.</div>
      {msg && <div className={`text-sm ${msg.tone === 'ok' ? 'text-accent' : 'text-danger'}`}>{msg.text}</div>}
    </Card>
  )
}

// ---------------------------------------------------------------- device

function DeviceSection() {
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const [confirm, setConfirm] = useState<'erase' | 'sample' | null>(null)
  const sessions = useSessions()
  const sample = useMeta<number>(SAMPLE_FLAG)
  const syncUser = useMeta<string>('syncUser')
  const user = useAuthUser()
  // Sample data would sync into the account, so it can't be loaded on a signed-in device.
  const sampleBlocked = !!user || !!syncUser
  const standalone = typeof window !== 'undefined' && (matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true)
  useEffect(() => {
    void navigator.storage?.persisted?.().then(setPersisted)
  }, [])
  return (
    <Card className="space-y-3 p-4 text-sm">
      {!standalone && (
        <div className="rounded-lg bg-surface-2 px-3 py-2 text-muted">
          <span className="font-semibold text-ink">Install:</span> on iPhone, tap Share → Add to Home Screen. Installed, it opens full-screen, works offline, and iOS keeps its data.
        </div>
      )}
      <div className="flex items-center justify-between">
        <span className="text-muted">Storage</span>
        <span>{persisted == null ? '—' : persisted ? 'Persistent' : 'Best-effort'}</span>
      </div>
      {persisted === false && (
        <Button size="sm" className="w-full" onClick={async () => setPersisted((await navigator.storage?.persist?.()) ?? false)}>
          Request persistent storage
        </Button>
      )}
      <div className="grid grid-cols-2 gap-2">
        {sample ? (
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              await eraseSampleData()
              location.reload()
            }}
          >
            Erase sample data
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled={sampleBlocked} onClick={() => setConfirm('sample')}>
            Load sample data
          </Button>
        )}
        <Button size="sm" variant="danger" onClick={() => setConfirm('erase')}>
          Erase this device
        </Button>
      </div>
      {sampleBlocked && !sample && <div className="text-xs text-muted">Sample data can't be loaded on a device that syncs to an account.</div>}
      <ConfirmSheet
        open={confirm === 'sample'}
        onClose={() => setConfirm(null)}
        title="Load 8 weeks of sample data?"
        message={
          sessions?.length
            ? `You already have ${sessions.length} sessions. Sample sessions would be mixed into your real history — only do this on a test device, then use “Erase this device”.`
            : 'Adds 8 weeks of example sessions and weigh-ins so you can explore charts and analytics. Erase this device afterwards to start fresh.'
        }
        actions={[{ label: 'Load sample data', variant: sessions?.length ? 'danger' : 'primary', onClick: () => loadSampleData(8) }]}
      />
      <ConfirmSheet
        open={confirm === 'erase'}
        onClose={() => setConfirm(null)}
        title="Erase all data on this device?"
        message="Deletes every session, exercise edit and weigh-in stored on this device and restores the default program. Export a backup first. If you're signed in to sync, data on the server is kept and will download again."
        actions={[
          {
            label: 'Erase this device',
            variant: 'danger',
            onClick: async () => {
              await eraseLocalData()
              location.reload()
            },
          },
        ]}
      />
    </Card>
  )
}

// ---------------------------------------------------------------- WHOOP

function WhoopSection() {
  const metrics = useMetrics()
  const fileRef = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const [confirm, setConfirm] = useState(false)
  const rows = [...(metrics?.values() ?? [])].filter((m) => m.source === 'whoop').sort((a, b) => (a.date < b.date ? -1 : 1))
  return (
    <Card className="space-y-3 p-4 text-sm">
      <div className="text-muted">
        Import your WHOOP history to see recovery next to sessions and how it relates to progress and joint flags. In the WHOOP app: <span className="text-ink">Profile → Data export</span>, then pick <code className="text-ink">physiological_cycles.csv</code> from the emailed zip.
      </div>
      {rows.length > 0 && (
        <div className="rounded-lg bg-surface-2 px-3 py-2">
          {rows.length} days imported · {fmtShort(rows[0].date)} – {fmtShort(rows.at(-1)!.date)}
        </div>
      )}
      <Button className="w-full" onClick={() => fileRef.current?.click()}>
        Import physiological_cycles.csv…
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          setMsg(null)
          try {
            const parsed = parseWhoopCycles(await f.text())
            const r = await importMetrics(parsed)
            setMsg({ tone: 'ok', text: `Imported ${parsed.length} days (${r.added} new, ${r.updated} updated).` })
          } catch (err) {
            setMsg({ tone: 'err', text: (err as Error).message })
          }
        }}
      />
      {rows.length > 0 && (
        <button className="text-xs text-muted underline" onClick={() => setConfirm(true)}>
          Remove WHOOP data
        </button>
      )}
      {msg && <div className={msg.tone === 'ok' ? 'text-accent' : 'text-danger'}>{msg.text}</div>}
      <ConfirmSheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Remove imported WHOOP data?"
        message="Removes the recovery, HRV, strain and sleep rows from this app (your WHOOP account is untouched). You can import again any time."
        actions={[{ label: 'Remove WHOOP data', variant: 'danger', onClick: () => clearMetrics('whoop') }]}
      />
    </Card>
  )
}

// ---------------------------------------------------------------- push reminders

function PushReminders() {
  const settings = useSettings()
  const [on, setOn] = useState<boolean | null>(null)
  const [hour, setHour] = useState(18)
  const [vapid, setVapid] = useState(getVapidKey() ?? '')
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  useEffect(() => {
    void currentSubscription().then((s) => setOn(!!s))
  }, [])
  const supported = pushSupported()
  return (
    <div className="space-y-2 border-t border-line pt-3">
      <div className="font-semibold">Weigh-in reminders</div>
      <div className="text-xs text-muted">
        A push notification near the end of the week when you have fewer than 3 weigh-ins. Needs the weigh-in-nudge function deployed (README). On iPhone, the app must be on your Home Screen (iOS 16.4+).
      </div>
      {!supported ? (
        <div className="text-xs text-warn">Push isn't available in this browser{/iPhone|iPad/.test(navigator.userAgent) ? ' — open the Home Screen app instead of Safari' : ''}.</div>
      ) : on ? (
        <Button
          className="w-full"
          onClick={async () => {
            await disablePush()
            setOn(false)
            setMsg({ tone: 'ok', text: 'Reminders turned off on this device.' })
          }}
        >
          Turn off reminders
        </Button>
      ) : (
        <>
          {!import.meta.env.VITE_VAPID_PUBLIC_KEY && (
            <input className={inputCls} placeholder="VAPID public key" value={vapid} onChange={(e) => setVapid(e.target.value.trim())} autoCapitalize="off" />
          )}
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted">Remind at</span>
            <select value={hour} onChange={(e) => setHour(Number(e.target.value))} className="h-10 rounded-lg border border-line bg-bg px-2">
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {h === 0 ? '12 am' : h < 12 ? `${h} am` : h === 12 ? '12 pm' : `${h - 12} pm`}
                </option>
              ))}
            </select>
            <Button
              variant="primary"
              className="flex-1"
              disabled={!vapid}
              onClick={async () => {
                setMsg(null)
                try {
                  if (!import.meta.env.VITE_VAPID_PUBLIC_KEY) saveVapidKey(vapid)
                  await enablePush({ hour, weekStartsOn: settings.weekStartsOn })
                  setOn(true)
                  setMsg({ tone: 'ok', text: 'Reminders on for this device.' })
                } catch (e) {
                  setMsg({ tone: 'err', text: (e as Error).message })
                }
              }}
            >
              Turn on
            </Button>
          </div>
        </>
      )}
      {msg && <div className={`text-sm ${msg.tone === 'ok' ? 'text-accent' : 'text-danger'}`}>{msg.text}</div>}
    </div>
  )
}
