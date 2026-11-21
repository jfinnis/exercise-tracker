import type { Snapshot } from '../../src/snapshot.ts'
import './styles.css'

/**
 * The app shell (ticket 03). It owns exactly one thing right now: proving the
 * published Snapshot reaches the phone and is fresh. The set-by-set walkthrough
 * (tickets 04–06) mounts here next, behind the same `loadSnapshot` boundary.
 */

/** Relative so the same build works at a Pages root or a subpath. */
const SNAPSHOT_URL = './snapshot.json'

/** A snapshot older than this is surfaced as stale before the user starts. */
const STALE_AFTER_MS = 24 * 60 * 60 * 1000

type LoadResult = { ok: true; snapshot: Snapshot } | { ok: false; error: string }

async function loadSnapshot(): Promise<LoadResult> {
    try {
        // `no-store` because a fresh snapshot is the whole point of `next --app`.
        const response = await fetch(SNAPSHOT_URL, { cache: 'no-store' })
        if (!response.ok) {
            return { ok: false, error: `snapshot.json returned HTTP ${response.status}` }
        }
        return { ok: true, snapshot: (await response.json()) as Snapshot }
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        return { ok: false, error: detail }
    }
}

function isStale(generatedAt: string, now: Date): boolean {
    const generated = Date.parse(generatedAt)
    if (Number.isNaN(generated)) return true
    return now.getTime() - generated > STALE_AFTER_MS
}

function formatGeneratedAt(generatedAt: string): string {
    const parsed = new Date(generatedAt)
    if (Number.isNaN(parsed.getTime())) return generatedAt
    return parsed.toLocaleString(undefined, {
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
    })
}

function escapeHtml(value: string): string {
    return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function renderError(app: HTMLElement, message: string): void {
    app.innerHTML = `
        <header class="shell-header">
            <span class="shell-title">Guided Session</span>
            <span class="shell-time">no snapshot</span>
        </header>
        <section class="card error">
            <span class="card-label">Snapshot unavailable</span>
            <p class="meta">${escapeHtml(message)}</p>
        </section>
        <p class="shell-note">
            Run <code>bun run src/cli.ts next --app</code> at the laptop, then reload.
            The app reads <code>snapshot.json</code> published alongside it.
        </p>
        <button class="button" type="button" id="retry">Retry</button>
    `
    app.querySelector('#retry')?.addEventListener('click', () => {
        void boot(app)
    })
}

function renderStart(app: HTMLElement, snapshot: Snapshot): void {
    const { derived, generatedAt } = snapshot
    const stale = isStale(generatedAt, new Date())
    const anchored = Object.keys(snapshot.anchors).length
    const prescribed = snapshot.program.find(routine => routine.name === derived.routine)
    const groups = prescribed?.periodGroups[derived.period] ?? []
    const volume = [
        ...new Set(groups.map(group => `${group.sets}×${group.repsMin}–${group.reps}`)),
    ].join(' + ')
    const blockCount = groups.length
    const exerciseCount = groups.reduce((sum, group) => sum + group.exercises.length, 0)

    app.innerHTML = `
        <header class="shell-header">
            <span class="shell-title">Guided Session</span>
            <span class="shell-time">${stale ? 'stale' : 'fresh'}</span>
        </header>

        <section class="card">
            <span class="card-label">Next workout</span>
            <h1 class="routine-name">${escapeHtml(derived.routine)}</h1>
            <span class="meta">Week ${derived.week} · Period ${derived.period} · ${escapeHtml(volume)}</span>
            <span class="meta">${blockCount} block${blockCount === 1 ? '' : 's'} · ${exerciseCount} exercises · ${derived.origin === 'forced' ? 'forced' : 'derived'}</span>
        </section>

        <section class="card">
            <span class="card-label">Snapshot</span>
            <span class="meta ${stale ? 'stale' : ''}">
                ${stale ? 'Stale — run next --app' : 'Generated'} ${escapeHtml(formatGeneratedAt(generatedAt))}
            </span>
            <span class="meta">${anchored}/${snapshot.catalog.length} exercises anchored</span>
        </section>

        <p class="shell-note">
            App shell ready. The set-by-set walkthrough, rest countdown and email
            handoff arrive in the next slices; until then the capture draft from
            <code>next --draft</code> is the way to record a session.
        </p>
        <button class="button" type="button" id="reload">Reload snapshot</button>
    `
    app.querySelector('#reload')?.addEventListener('click', () => {
        void boot(app)
    })
}

async function registerServiceWorker(): Promise<void> {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    try {
        await navigator.serviceWorker.register('./sw.js', { scope: './' })
    } catch (error) {
        // Offline support is a convenience; a failed registration must not stop
        // the session from being recorded.
        console.warn('service worker registration failed', error)
    }
}

async function boot(app: HTMLElement): Promise<void> {
    const result = await loadSnapshot()
    if (!result.ok) {
        renderError(app, result.error)
        return
    }
    renderStart(app, result.snapshot)
}

const app = document.querySelector<HTMLElement>('#app')
if (app === null) {
    throw new Error('missing #app root')
}
void boot(app)
void registerServiceWorker()
