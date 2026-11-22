import type { LoadKind } from '../../src/program/exercises.ts'

/**
 * Capture-grammar set tokens (ADR-0005) shared by the session machine and the
 * email builder, plus the duration format the `duration:` line uses (ADR-0012).
 * Pure string work, no state.
 */

export interface ParsedSet {
    /** Weight in lbs, seconds for a hold, or null for bodyweight. */
    weight: number | null
    reps: number
}

/**
 * Parse one token as the capture email writes it. A hold's token is bare
 * seconds (`60`); bodyweight is `bw` or `bwxN`; weighted is `WxR` or `W` (a
 * single rep). Returns null for anything unparseable.
 */
export function parseSetToken(token: string, loadKind: LoadKind): ParsedSet | null {
    const trimmed = token.trim()
    if (trimmed === '') return null

    if (loadKind === 'hold') {
        const seconds = Number(trimmed)
        return Number.isFinite(seconds) ? { weight: seconds, reps: 1 } : null
    }

    const lower = trimmed.toLowerCase()
    if (lower === 'bw') return { weight: null, reps: 1 }
    if (lower.startsWith('bwx')) {
        const reps = Number(lower.slice(3))
        return Number.isFinite(reps) && reps > 0 ? { weight: null, reps } : null
    }

    const [weightPart = '', repsPart] = trimmed.split('x')
    const weight = Number(weightPart)
    if (!Number.isFinite(weight)) return null
    if (repsPart === undefined) return { weight, reps: 1 }
    const reps = Number(repsPart)
    if (!Number.isFinite(reps) || reps <= 0) return null
    return { weight, reps }
}

/** The inverse: one set as the capture grammar writes it. */
export function formatSetToken(set: {
    weight: number | null
    isBodyweight: boolean
    isHold: boolean
    reps: number
}): string {
    if (set.isHold) return String(set.weight ?? 0)
    if (set.isBodyweight || set.weight === null) {
        return set.reps === 1 ? 'bw' : `bwx${set.reps}`
    }
    return `${set.weight}x${set.reps}`
}

/**
 * `MM:SS`, or `H:MM:SS` past an hour. Minutes may exceed 59 in the two-part
 * form, matching what the parser accepts and a stopwatch displays (ADR-0012).
 */
export function formatDuration(seconds: number): string {
    const whole = Math.max(0, Math.floor(seconds))
    const hours = Math.floor(whole / 3600)
    const minutes = Math.floor((whole % 3600) / 60)
    const secs = whole % 60
    const pad = (value: number) => String(value).padStart(2, '0')
    if (hours > 0) return `${hours}:${pad(minutes)}:${pad(secs)}`
    return `${pad(minutes)}:${pad(secs)}`
}
