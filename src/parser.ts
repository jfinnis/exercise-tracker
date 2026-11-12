import { isIsoDate } from './date.ts'
import { routineByName } from './program/program.ts'

export interface ParsedSet {
    position: number
    weight: number | null
    isBodyweight: boolean
    reps: number
}

export interface ParsedExercise {
    name: string
    sets: ParsedSet[]
}

export interface ParsedJog {
    distanceMi: number | null
    durationS: number
}

export interface ParsedSession {
    date: string
    week: number | null
    routine: string | null
    note: string | null
    durationS: number | null
    exercises: ParsedExercise[]
    jogs: ParsedJog[]
    warnings: string[]
}

export function parseWorkoutEmail(body: string, sentDate: Date): ParsedSession {
    const warnings: string[] = []
    const exercises: ParsedExercise[] = []
    const jogs: ParsedJog[] = []

    let date = isoDate(sentDate)
    let week: number | null = null
    let routine: string | null = null
    let note: string | null = null
    let durationS: number | null = null

    for (const rawLine of body.split('\n')) {
        const line = rawLine.trim()
        if (line === '') continue

        const colon = line.indexOf(':')
        if (colon === -1) {
            warnings.push(`could not parse line (no "name: ..." structure): "${line}"`)
            continue
        }
        const name = line.slice(0, colon).trim()
        const rest = line.slice(colon + 1).trim()

        if (name.toLowerCase() === 'date') {
            if (isIsoDate(rest)) {
                date = rest
            } else {
                warnings.push(`could not parse date "${rest}"; using the email's sent date instead`)
            }
            continue
        }

        if (name.toLowerCase() === 'week') {
            const parsedWeek = Number(rest)
            if (!Number.isInteger(parsedWeek)) {
                warnings.push(`could not parse week "${rest}"; ignoring it`)
            } else {
                week = parsedWeek
                if (week < 1 || week > 6) {
                    warnings.push(`week ${week} is outside the expected range 1-6`)
                }
            }
            continue
        }

        if (name.toLowerCase() === 'routine') {
            if (rest === '') {
                warnings.push('empty routine line; ignoring it')
                continue
            }
            const canonical = routineByName(rest)
            if (canonical === null) {
                // Typed capture (ADR-0008): keep what the email said, softly warn
                // that it is not a Program routine — same pattern as a week
                // outside 1-6 (ADR-0007). Never guess at a mapping.
                warnings.push(
                    `routine "${rest}" is not one of the Program's routines (Arms A, Arms B, Legs A, Arms C, Arms D, Legs B)`
                )
                routine = rest
            } else {
                routine = canonical
            }
            continue
        }

        if (name.toLowerCase() === 'note') {
            if (rest === '') {
                warnings.push('empty note line; ignoring it')
                continue
            }
            note = rest
            continue
        }

        if (name.toLowerCase() === 'duration') {
            const parsed = parseClockDuration(rest)
            if (parsed === null) {
                warnings.push(`could not parse duration "${rest}"; expected MM:SS or H:MM:SS`)
            } else if (parsed <= 0) {
                warnings.push('duration must be greater than zero; ignoring it')
            } else {
                durationS = parsed
            }
            continue
        }

        if (name.toLowerCase() === 'jog') {
            const full = rest.match(/^([\d.]+)\s*m\s+in\s+(\d+):(\d{2})$/i)
            if (full) {
                const [, dist, mins, secs] = full
                jogs.push({
                    distanceMi: Number(dist),
                    durationS: Number(mins) * 60 + Number(secs),
                })
                continue
            }
            const mmss = rest.match(/^(\d+):(\d{2})$/)
            if (mmss) {
                const [, mins, secs] = mmss
                jogs.push({
                    distanceMi: null,
                    durationS: Number(mins) * 60 + Number(secs),
                })
                continue
            }
            warnings.push(`could not parse jog line: "${line}"`)
            continue
        }

        const sets: ParsedSet[] = []
        let position = 0
        for (const token of rest.split(',')) {
            const trimmed = token.trim()
            const parsed = parseSet(trimmed, position + 1)
            if (parsed === null) {
                warnings.push(`could not parse set "${trimmed}" in "${name}"`)
                continue
            }
            position += 1
            sets.push(parsed)
        }

        // Skip an exercise that produced no valid sets (e.g. the whole line was junk).
        if (sets.length > 0) exercises.push({ name, sets })
    }

    return {
        date,
        week,
        routine,
        note,
        durationS,
        exercises,
        jogs,
        warnings,
    }
}

function isoDate(d: Date): string {
    return d.toISOString().slice(0, 10)
}

/**
 * Parse an elapsed duration typed as `MM:SS` or `H:MM:SS` into seconds.
 * Returns null when the shape is wrong or its minute/second fields overflow.
 */
function parseClockDuration(text: string): number | null {
    const hms = text.match(/^(\d+):(\d{2}):(\d{2})$/)
    if (hms) {
        const [, hours, mins, secs] = hms
        if (Number(mins) >= 60 || Number(secs) >= 60) return null
        return Number(hours) * 3600 + Number(mins) * 60 + Number(secs)
    }

    const mmss = text.match(/^(\d+):(\d{2})$/)
    if (mmss) {
        const [, mins, secs] = mmss
        if (Number(secs) >= 60) return null
        return Number(mins) * 60 + Number(secs)
    }

    return null
}

/**
 * Parse one set token (`W`, `WxR`, `bw`, or `bwxR`) at the given 1-based position.
 * Returns null when the token can't be understood, so the caller can warn and skip.
 */
function parseSet(token: string, position: number): ParsedSet | null {
    const [weightStr = '', repsStr] = token.split('x')
    const weightTrimmed = weightStr.trim()
    const isBodyweight = weightTrimmed.toLowerCase() === 'bw'

    // Reps: a bare token (no `x`) means a single rep. An explicit but empty `x` part is invalid.
    let reps: number
    if (repsStr === undefined) {
        reps = 1
    } else if (repsStr.trim() === '') {
        return null
    } else {
        reps = Number(repsStr)
    }

    let weight: number | null
    if (isBodyweight) {
        weight = null
    } else if (weightTrimmed === '') {
        return null
    } else {
        weight = Number(weightTrimmed)
    }

    if (Number.isNaN(reps) || (weight !== null && Number.isNaN(weight))) return null

    return { position, weight, isBodyweight, reps }
}
