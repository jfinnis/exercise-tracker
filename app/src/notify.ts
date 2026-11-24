/**
 * Rest notifications (Android notification shade). A PWA cannot keep a live
 * ticking notification while backgrounded — Chrome throttles timers and a
 * service worker has no clock — so these are deliberately static: "Resting 60s"
 * at the start of a rest and "Rest done" when it ends, both carrying the next
 * exercise. Reusing one `tag` replaces the previous notification instead of
 * stacking them, and `requireInteraction` keeps the current one in the shade
 * until it is replaced or dismissed.
 *
 * Everything is best-effort: no permission, no service worker, or a browser
 * without the API simply means the in-app screen and chime are the only alerts.
 */

const REST_TAG = 'guided-session-rest'
const ICON = './icons/icon-192.png'

let cachedRegistration: ServiceWorkerRegistration | null = null

function notificationsAvailable(): boolean {
    return typeof Notification !== 'undefined'
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
    if (cachedRegistration !== null) return cachedRegistration
    if (!('serviceWorker' in navigator)) return null
    try {
        cachedRegistration = (await navigator.serviceWorker.getRegistration()) ?? null
    } catch {
        cachedRegistration = null
    }
    return cachedRegistration
}

/** Ask once, from a user gesture (the Start tap). Never prompts twice. */
export async function primeNotifications(): Promise<void> {
    if (!notificationsAvailable() || Notification.permission !== 'default') return
    try {
        await Notification.requestPermission()
    } catch {
        // The prompt can be blocked by the browser; degrade silently.
    }
}

async function show(title: string, body: string): Promise<void> {
    if (!notificationsAvailable() || Notification.permission !== 'granted') return
    const options: NotificationOptions = {
        tag: REST_TAG,
        body,
        requireInteraction: true,
        silent: true,
        icon: ICON,
    }
    const serviceWorker = await registration()
    if (serviceWorker !== null) {
        try {
            await serviceWorker.showNotification(title, options)
            return
        } catch {
            // Fall back to the page-scoped notification where it exists.
        }
    }
    try {
        new Notification(title, options)
    } catch {
        // Android Chrome has no page-scoped Notification; without a service
        // worker there is simply nothing to show.
    }
}

export async function showRestNotification(seconds: number, next: string | null): Promise<void> {
    await show(`Resting ${seconds}s`, next === null ? 'Last set' : `Next: ${next}`)
}

export async function showRestDoneNotification(next: string | null): Promise<void> {
    await show('Rest done', next === null ? 'Session finished' : `Next: ${next}`)
}

/** Remove the rest notification (skipped rest, session ended, stale on boot). */
export async function clearRestNotification(): Promise<void> {
    if (!notificationsAvailable()) return
    const serviceWorker = await registration()
    if (serviceWorker === null) return
    try {
        const shown = await serviceWorker.getNotifications({ tag: REST_TAG })
        for (const notification of shown) notification.close()
    } catch {
        // Nothing to clear.
    }
}
