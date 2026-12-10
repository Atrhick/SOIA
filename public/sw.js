// Service worker for the home-screen app and notifications.
// It caches nothing on purpose: every page holds private, changing data, so the
// app always loads fresh from the network exactly as it does in the browser.
//
// One narrow exception (event plans, SPEC P3-7): the Check-in desk must open offline.
// - Navigations under /desk/: network first; a good answer is kept in DESK_CACHE; with no network the kept
//   copy is served (query ignored); with neither, a short "open it once with a connection" page.
//   The desk page holds no guest data (that comes only from the JSON API, kept in IndexedDB by the page).
// - GET /_next/static/* asked for by a page under /desk/: cache first (hashed files, nothing private).
// - /api/* is never cached. Every other request is left alone, exactly as before.
const DESK_CACHE = 'nt-desk-v1'
const DESK_PREFIX = 'nt-desk-'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  const names = await caches.keys()
  await Promise.all(names.filter((n) => n.startsWith(DESK_PREFIX) && n !== DESK_CACHE).map((n) => caches.delete(n)))
  await self.clients.claim()
})()))

const OFFLINE_PAGE = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Check-in desk</title></head>' +
  '<body style="font-family:system-ui,sans-serif;padding:24px;color:#111827;line-height:1.5"><h1 style="font-size:20px">Check-in desk</h1>' +
  "<p>You're offline and this phone hasn't opened the check-in desk before. Open it once with a connection.</p></body></html>"

function isDeskPath(pathname) {
  return pathname === '/desk' || pathname.startsWith('/desk/')
}

async function deskNavigation(request) {
  const cache = await caches.open(DESK_CACHE)
  try {
    const res = await fetch(request)
    // Keep only a real desk page (not a redirect to sign-in, not a 404).
    if (res.ok && res.type === 'basic' && !res.redirected && isDeskPath(new URL(res.url).pathname)) {
      await cache.put(new URL(request.url).pathname, res.clone())
    }
    return res
  } catch {
    const kept = await cache.match(new URL(request.url).pathname, { ignoreSearch: true })
    if (kept) return kept
    return new Response(OFFLINE_PAGE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  }
}

async function deskStatic(request) {
  const cache = await caches.open(DESK_CACHE)
  const kept = await cache.match(request)
  if (kept) return kept
  const res = await fetch(request)
  if (res.ok && res.type === 'basic') await cache.put(request, res.clone())
  return res
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    if (isDeskPath(url.pathname)) event.respondWith(deskNavigation(request))
    return
  }

  if (url.pathname.startsWith('/_next/static/') && event.clientId) {
    event.respondWith((async () => {
      const client = await self.clients.get(event.clientId)
      if (client && isDeskPath(new URL(client.url).pathname)) return deskStatic(request)
      return fetch(request)
    })())
  }
})

// The desk page asks to keep itself and the script files it loaded before the worker controlled it.
self.addEventListener('message', (event) => {
  const data = event.data || {}
  if (data.type !== 'desk-precache') return
  const source = event.source && event.source.url ? new URL(event.source.url) : null
  if (!source || source.origin !== self.location.origin || !isDeskPath(source.pathname)) return
  event.waitUntil((async () => {
    const cache = await caches.open(DESK_CACHE)
    const urls = Array.isArray(data.urls) ? data.urls.slice(0, 300) : []
    for (const u of urls) {
      try {
        const url = new URL(u, self.location.origin)
        if (url.origin !== self.location.origin || !url.pathname.startsWith('/_next/static/')) continue
        if (await cache.match(url.href)) continue
        const res = await fetch(url.href)
        if (res.ok && res.type === 'basic') await cache.put(url.href, res)
      } catch { /* try the next one */ }
    }
    if (typeof data.page === 'string' && isDeskPath(data.page)) {
      try {
        const res = await fetch(data.page, { credentials: 'same-origin' })
        if (res.ok && !res.redirected && isDeskPath(new URL(res.url).pathname)) await cache.put(data.page, res)
      } catch { /* offline */ }
    }
  })())
})

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = { body: event.data ? event.data.text() : '' } }
  const title = data.title || 'NowTransformed'
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: '/brand/app-icon-192.png',
    badge: '/brand/notification-badge.png',
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
    data: { url: data.url || '/' },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin)
  if (target.origin !== self.location.origin) return
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const w of wins) {
      if (new URL(w.url).origin === target.origin && 'focus' in w) {
        await w.focus()
        if ('navigate' in w) return w.navigate(target.href)
        return
      }
    }
    return self.clients.openWindow(target.href)
  })())
})
