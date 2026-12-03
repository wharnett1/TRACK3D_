// Imported into the generated service worker (see vite.config.ts → workbox.importScripts).
// Shows weigh-in nudges sent by the weigh-in-nudge Edge Function.
self.addEventListener('push', (event) => {
  let data = { title: 'Track3d', body: 'Time to weigh in.', url: '/#/body' }
  try {
    if (event.data) data = { ...data, ...event.data.json() }
  } catch (_) {
    /* plain-text payload */
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-64x64.png',
      tag: 'weigh-in',
      data: { url: data.url },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if ('focus' in w) {
          w.navigate(url)
          return w.focus()
        }
      }
      return self.clients.openWindow(url)
    }),
  )
})
