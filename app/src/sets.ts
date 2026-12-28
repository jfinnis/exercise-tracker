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

export interface ParsedJog {
    distanceMi: number
    durationS: number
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

/**
 * Jog duration as `M:SS` / `MM:SS`, never `H:MM:SS`: the `Jog:` capture grammar
 * (ADR-0005) accepts arbitrary total minutes (`65:30`) rather than a three-part
 * clock.
 */
export function formatJogDuration(seconds: number): string {
    const whole = Math.max(0, Math.floor(seconds))
    const minutes = Math.floor(whole / 60)
    const secs = whole % 60
    return `${minutes}:${String(secs).padStart(2, '0')}`
}

/** One Jog as the capture grammar writes it: `3.1m in 27:44` (or `25:00` if no distance). */
export function formatJogToken(jog: { distanceMi: number | null; durationS: number }): string {
    const time = formatJogDuration(jog.durationS)
    return jog.distanceMi === null ? time : `${jog.distanceMi}m in ${time}`
}

/** Parse a `3.1m in 27:44` jog token (used when editing a completed Jog). */
export function parseJogToken(token: string): ParsedJog | null {
    const match = token.trim().match(/^([\d.]+)\s*m\s+in\s+(\d+):(\d{2})$/i)
    if (match === null) return null
    const [, distRaw = '', minsRaw = '', secsRaw = ''] = match
    return parseJogInputs(distRaw, minsRaw, secsRaw)
}

/**
 * Validate the treadmill Distance + Time (`min` : `sec`) fields. Both distance
 * and time are required; leaving seconds blank defaults to `:00` so a flat
 * `25:00` run only needs `25` in minutes.
 */
export function parseJogInputs(
    distanceRaw: string,
    minutesRaw: string,
    secondsRaw: string
): ParsedJog | null {
    const distTrimmed = distanceRaw.trim()
    if (!/^(?:\d+\.?\d*|\.\d+)$/.test(distTrimmed)) return null
    const distanceMi = Number(distTrimmed)
    if (!Number.isFinite(distanceMi) || distanceMi <= 0) return null

    const minsTrimmed = minutesRaw.trim()
    const secsTrimmed = secondsRaw.trim()
    if (minsTrimmed === '' && secsTrimmed === '') return null
    if (minsTrimmed !== '' && !/^\d+$/.test(minsTrimmed)) return null
    if (secsTrimmed !== '' && !/^\d+$/.test(secsTrimmed)) return null

    const mins = minsTrimmed === '' ? 0 : Number(minsTrimmed)
    const secs = secsTrimmed === '' ? 0 : Number(secsTrimmed)
    if (!Number.isFinite(mins) || !Number.isFinite(secs) || secs >= 60) return null

    const durationS = mins * 60 + secs
    if (durationS <= 0) return null
    return { distanceMi, durationS }
}

/** Live speed and per-mile pace (`6.7 mph · 8:57 /mi`) for sanity-checking treadmill entry. */
export function formatJogPace(distanceMi: number | null, durationS: number): string | null {
    if (distanceMi === null || distanceMi <= 0 || durationS <= 0) return null
    const mph = (distanceMi / (durationS / 3600)).toFixed(1)
    const secPerMile = Math.round(durationS / distanceMi)
    return `${mph} mph · ${formatJogDuration(secPerMile)} /mi`
}

/** "Last jog" summary line (`3.1m in 27:44 (6.7 mph)`). */
export function formatLastJog(jog: { distanceMi: number | null; durationS: number }): string {
    const base = formatJogToken(jog)
    if (jog.distanceMi === null || jog.distanceMi <= 0 || jog.durationS <= 0) return base
    const mph = (jog.distanceMi / (jog.durationS / 3600)).toFixed(1)
    return `${base} (${mph} mph)`
}
