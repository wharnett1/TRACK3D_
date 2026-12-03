import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App'
import { startSyncLoop } from './sync/sync'
import { migrateCompareAny } from './db/actions'
import { installViewportFix } from './lib/viewport'

registerSW({ immediate: true })
installViewportFix()

// Ask the browser not to evict local data (important on iOS).
navigator.storage?.persist?.().catch(() => {})

// Data upgrades run before the first sync so their changes are pushed with it.
void migrateCompareAny()
  .catch((e) => console.error('migration failed', e))
  .finally(startSyncLoop)

if (import.meta.env.DEV) {
  void import('./dev/sampleData').then((m) => Object.assign(window, { track3d: m }))
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
