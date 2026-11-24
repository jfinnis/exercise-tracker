/**
 * Offline shell for the Guided session app (ADR-0013). The phone is often on a
 * weak gym signal, and the app must open and keep working without one.
 *
 * Strategy:
 * - Navigations are network-first: a new publish must show up on the next open,
 *   and the cached shell is only the offline fallback. (Serving navigations
 *   cache-first is what made a deploy invisible on the phone.)
 * - `assets/` are content-hashed by Vite, so cache-first is safe and fast.
 * - `snapshot.json` is network-first: a fresh publish wins, the cached copy is
 *   the offline fallback, and the app surfaces its `generatedAt` either way.
 * - Anything cross-origin (the mail handoff is a navigation away) is untouched.
 *
 * Bump CACHE whenever the strategy or precache list changes; activation drops
 * every older cache.
 */
const CACHE = 'guided-session-v2'
const SHELL = ['./', './manifest.webmanifest', './icons/icon-192.png']

self.addEventListener('install', event => {
    event.waitUntil(
        caches
            .open(CACHE)
            .then(cache => cache.addAll(SHELL))
            .then(() => globalThis.skipWaiting())
    )
})

self.addEventListener('activate', event => {
    event.waitUntil(
        caches
            .keys()
            .then(keys =>
                Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))
            )
            .then(() => globalThis.clients.claim())
    )
})

async function networkFirst(request, fallbackKey) {
    const cache = await caches.open(CACHE)
    try {
        const response = await fetch(request)
        if (response.ok) cache.put(request, response.clone())
        return response
    } catch (error) {
        const cached =
            (await cache.match(request)) ??
            (fallbackKey === undefined ? undefined : await cache.match(fallbackKey))
        if (cached !== undefined) return cached
        throw error
    }
}

async function cacheFirst(request) {
    const cache = await caches.open(CACHE)
    const cached = await cache.match(request)
    if (cached !== undefined) return cached
    const response = await fetch(request)
    if (response.ok) cache.put(request, response.clone())
    return response
}

self.addEventListener('fetch', event => {
    const request = event.request
    if (request.method !== 'GET') return

    const url = new URL(request.url)
    if (url.origin !== self.location.origin) return

    if (request.mode === 'navigate') {
        event.respondWith(networkFirst(request, './'))
        return
    }
    if (url.pathname.endsWith('/snapshot.json')) {
        event.respondWith(networkFirst(request))
        return
    }
    event.respondWith(cacheFirst(request))
})

// Tapping the rest notification comes back to the app rather than opening a
// second copy of it.
self.addEventListener('notificationclick', event => {
    event.notification.close()
    event.waitUntil(
        globalThis.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
            for (const client of clients) {
                if ('focus' in client) return client.focus()
            }
            return globalThis.clients.openWindow('./')
        })
    )
})
