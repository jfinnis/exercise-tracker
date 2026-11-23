import type { SessionState } from './session.ts'

/**
 * Local persistence for the Guided session (ADR-0013). A gym session is only
 * safe once the email is sent, so the in-flight session survives a reload, a
 * killed tab, or a failed mail handoff and is discarded only on an explicit
 * action.
 *
 * Versioned: a record written by an older shape is ignored rather than
 * half-understood, and every storage call is best-effort — a browser that
 * refuses localStorage (private mode, quota, disabled storage) still runs the
 * session, it just cannot resume it.
 */

const VERSION = 1
export const SESSION_KEY = 'guided-session.session'
export const ADDRESS_KEY = 'guided-session.address'

/** The subset of `Storage` used here, so tests can pass a Map-backed fake. */
export interface KeyValueStore {
    getItem(key: string): string | null
    setItem(key: string, value: string): void
    removeItem(key: string): void
}

export interface StoredSession {
    version: number
    /** ISO instant of the last save. */
    savedAt: string
    /** The mail handoff was opened but the session was not marked sent. */
    awaitingSend: boolean
    state: SessionState
}

/** A store that silently drops everything, for when localStorage is unavailable. */
export function memoryStore(): KeyValueStore {
    const data = new Map<string, string>()
    return {
        getItem: key => data.get(key) ?? null,
        setItem: (key, value) => void data.set(key, value),
        removeItem: key => void data.delete(key),
    }
}

/** localStorage when it is usable, otherwise an in-memory stand-in. */
export function browserStore(): KeyValueStore {
    try {
        const probe = '__guided_session_probe__'
        globalThis.localStorage.setItem(probe, '1')
        globalThis.localStorage.removeItem(probe)
        return globalThis.localStorage
    } catch {
        return memoryStore()
    }
}

export function loadSession(store: KeyValueStore): StoredSession | null {
    let raw: string | null
    try {
        raw = store.getItem(SESSION_KEY)
    } catch {
        return null
    }
    if (raw === null) return null
    try {
        const parsed = JSON.parse(raw) as Partial<StoredSession>
        if (parsed.version !== VERSION) return null
        const state = parsed.state
        if (state === undefined || !Array.isArray(state.queue)) return null
        return {
            version: VERSION,
            savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
            awaitingSend: parsed.awaitingSend === true,
            state,
        }
    } catch {
        return null
    }
}

/** Save the current session; returns false when storage refused it. */
export function saveSession(
    store: KeyValueStore,
    state: SessionState,
    awaitingSend: boolean,
    savedAt: string
): boolean {
    const record: StoredSession = { version: VERSION, savedAt, awaitingSend, state }
    try {
        store.setItem(SESSION_KEY, JSON.stringify(record))
        return true
    } catch {
        return false
    }
}

export function clearSession(store: KeyValueStore): void {
    try {
        store.removeItem(SESSION_KEY)
    } catch {
        // Nothing to do: the record will be overwritten or ignored.
    }
}

export function loadAddress(store: KeyValueStore): string {
    try {
        return (store.getItem(ADDRESS_KEY) ?? '').trim()
    } catch {
        return ''
    }
}

export function saveAddress(store: KeyValueStore, address: string): boolean {
    const trimmed = address.trim()
    if (!trimmed.includes('@')) return false
    try {
        store.setItem(ADDRESS_KEY, trimmed)
        return true
    } catch {
        return false
    }
}
