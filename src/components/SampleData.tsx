import { useState } from 'react'
import { useMeta, useSessions } from '../db/hooks'
import { setMeta } from '../db/db'
import { eraseSampleData, loadSampleData, SAMPLE_FLAG, WELCOME_DISMISSED } from '../dev/sampleData'
import { useSyncStatus } from '../sync/sync'
import { Button, Card } from './ui'

async function eraseAndReload() {
  await eraseSampleData()
  location.hash = '#/'
  location.reload()
}

/**
 * First visit on a device that has no sessions and isn't signed in: offer
 * sample data so the charts and insights can be explored without an account.
 */
export function WelcomeCard() {
  const sessions = useSessions()
  const sample = useMeta<number>(SAMPLE_FLAG)
  const dismissed = useMeta<number>(WELCOME_DISMISSED)
  const syncUser = useMeta<string>('syncUser')
  const sync = useSyncStatus()
  const [busy, setBusy] = useState(false)
  const signedIn = sync.state === 'idle' || sync.state === 'syncing' || sync.state === 'account-mismatch'
  if (!sessions || sample === undefined || dismissed === undefined || syncUser === undefined) return null
  if (sessions.length > 0 || sample || dismissed || syncUser || signedIn) return null
  return (
    <Card className="space-y-3 border-accent/50 bg-accent/5 p-4">
      <div>
        <div className="text-xs font-semibold uppercase tracking-wider text-accent">Welcome to Track3d</div>
        <div className="mt-1 text-sm text-ink/90">
          A lift tracker built around progressive overload. Load 8 weeks of sample training to explore the charts and insights, or start logging your own.
          Everything stays on this device unless you sign in to sync.
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              await loadSampleData(8)
            } finally {
              setBusy(false)
            }
          }}
        >
          {busy ? 'Loading…' : 'Try it with sample data'}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => setMeta(WELCOME_DISMISSED, Date.now())}>
          Start fresh
        </Button>
      </div>
    </Card>
  )
}

/** Slim banner shown above the tab bar while sample data is loaded. */
export function SampleBanner() {
  const sample = useMeta<number>(SAMPLE_FLAG)
  const [busy, setBusy] = useState(false)
  if (!sample) return null
  return (
    <div className="mx-auto flex max-w-xl items-center justify-between gap-2 border-b border-line px-4 py-1.5 text-xs">
      <span className="text-muted">
        <span className="font-semibold text-warn">Sample data</span> · not synced
      </span>
      <button
        type="button"
        disabled={busy}
        className="rounded-md px-2 py-1 font-semibold text-ink underline-offset-2 active:bg-surface-2 disabled:opacity-50"
        onClick={async () => {
          setBusy(true)
          await eraseAndReload()
        }}
      >
        Erase and start fresh
      </button>
    </div>
  )
}

/** Shown instead of the sign-in form while sample data is loaded, so it never reaches an account. */
export function SampleSyncBlock() {
  const [busy, setBusy] = useState(false)
  return (
    <Card className="space-y-3 p-4 text-sm">
      <div className="text-muted">
        Sample data is loaded on this device. Erase it before signing in or connecting sync, so it never reaches an account.
      </div>
      <Button
        variant="primary"
        className="w-full"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          await eraseAndReload()
        }}
      >
        Erase sample data
      </Button>
    </Card>
  )
}
