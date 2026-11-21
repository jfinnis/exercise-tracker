/**
 * Offline shell for the Guided session app (ADR-0013). The phone is often on a
 * weak gym signal, and the app must open and keep working without one.
 *
 * Rules:
 * - `snapshot.json` is network-first: a fresh publish wins, the cached copy is
 *   the offline fallback (a stale snapshot beats a blank screen, and the app
 *   surfaces its `generatedAt`).
 * - Navigations and hashed build assets are cache-first, filled on first use.
 * - Anything cross-origin (the mail handoff is a navigation away) is untouched.
 *
 * Bump CACHE when this file changes in a way that must invalidate old shells.
 */
const CACHE = 'guided-session-v1'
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

async function networkFirst(request) {
    const cache = await caches.open(CACHE)
    try {
        const response = await fetch(request)
        if (response.ok) cache.put(request, response.clone())
        return response
    } catch (error) {
        const cached = await cache.match(request)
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

    if (url.pathname.endsWith('/snapshot.json')) {
        event.respondWith(networkFirst(request))
        return
    }
    event.respondWith(cacheFirst(request))
})
