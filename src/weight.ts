import type { Database } from 'bun:sqlite'
import { isIsoDate, localIsoDate, shiftIsoDate } from './date.ts'
import { saveWeighIn, type WeighIn } from './db.ts'

/**
 * The `weight` command (ADR-0011): body weight is a dated scalar recorded
 * directly at the laptop, not a Session and not a Set. Today is the local
 * calendar date; `--date` backfills a forgotten weigh-in explicitly. Several
 * weigh-ins on one date are separate rows, never merged.
 */

/** Plausible human weights in pounds; anything outside this is treated as a typo. */
export const MIN_WEIGHT_LB = 50
export const MAX_WEIGHT_LB = 1000

/** History shows this many weigh-ins unless `--all` is passed. */
export const DEFAULT_HISTORY_LIMIT = 12

const COMMAND_USAGE = 'Usage: weight <lbs> [--date YYYY-MM-DD] | weight [--all]'

export interface ParsedWeightArgs {
    /** Absent means "show history" rather than record a weigh-in. */
    weightLb?: number
    /** Absent means today's local date. */
    date?: string
    all: boolean
    error?: string
}

/**
 * Parse `weight`'s arguments. A lone number records; no number shows history.
 * `--date` must be a strict, non-future `YYYY-MM-DD` (no natural-language
 * guessing — the same explicit-date rule as a capture email's `date:` line).
 */
export function parseWeightArgs(args: string[], today: string = localIsoDate()): ParsedWeightArgs {
    let weightLb: number | undefined
    let date: string | undefined
    let all = false

    for (let i = 0; i < args.length; i++) {
        const arg = args[i] ?? ''

        if (arg === '--all') {
            all = true
            continue
        }

        if (arg === '--date') {
            const raw = args[i + 1]
            i += 1
            if (raw === undefined) {
                return { all, error: `--date requires a YYYY-MM-DD value\n${COMMAND_USAGE}` }
            }
            if (!isIsoDate(raw)) {
                return {
                    all,
                    error: `--date must be a real date in YYYY-MM-DD form, got: ${raw}`,
                }
            }
            if (raw > today) {
                return { all, error: `--date cannot be in the future (today is ${today})` }
            }
            date = raw
            continue
        }

        const numeric = Number(arg)
        if (arg.trim() !== '' && Number.isFinite(numeric)) {
            if (weightLb !== undefined) {
                return { all, error: `unexpected extra weight: ${arg}\n${COMMAND_USAGE}` }
            }
            if (numeric < MIN_WEIGHT_LB || numeric > MAX_WEIGHT_LB) {
                return {
                    all,
                    error: `${arg} lb is outside the plausible range ${MIN_WEIGHT_LB}-${MAX_WEIGHT_LB} lb (typo?)`,
                }
            }
            weightLb = numeric
            continue
        }

        if (arg.startsWith('-')) {
            return { all, error: `unknown option: ${arg}\n${COMMAND_USAGE}` }
        }
        return { all, error: `not a number of pounds: ${arg}` }
    }

    if (weightLb === undefined && date !== undefined) {
        return { all, error: `--date only makes sense when recording a weight\n${COMMAND_USAGE}` }
    }
    if (weightLb !== undefined && all) {
        return { all, error: `--all only applies to history\n${COMMAND_USAGE}` }
    }

    return { weightLb, date, all }
}

/** The outcome of recording one weigh-in, with the context the CLI prints. */
export interface RecordedWeight {
    entry: WeighIn
    /** The chronologically previous weigh-in (same-date rows ordered by insertion). */
    previous: WeighIn | null
    /** The latest weigh-in at or before four weeks before this one. */
    monthAgo: WeighIn | null
}

/** Persist a weigh-in and find its previous and four-weeks-ago reference points. */
export function recordWeight(db: Database, date: string, weightLb: number): RecordedWeight {
    const id = saveWeighIn(db, date, weightLb)
    return {
        entry: { id, date, weightLb },
        previous: previousWeighIn(db, date, id),
        monthAgo: monthAgoWeighIn(db, date, id),
    }
}

function previousWeighIn(db: Database, date: string, id: number): WeighIn | null {
    return db
        .query(
            `SELECT id, date, weight_lb AS weightLb FROM weigh_ins
             WHERE date < ?1 OR (date = ?1 AND id < ?2)
             ORDER BY date DESC, id DESC LIMIT 1`
        )
        .get(date, id) as WeighIn | null
}

function monthAgoWeighIn(db: Database, date: string, excludeId: number): WeighIn | null {
    return db
        .query(
            `SELECT id, date, weight_lb AS weightLb FROM weigh_ins
             WHERE date <= ?1 AND id <> ?2
             ORDER BY date DESC, id DESC LIMIT 1`
        )
        .get(shiftIsoDate(date, -28), excludeId) as WeighIn | null
}

/** One decimal place, the precision a body scale gives. */
export function formatWeight(weightLb: number): string {
    return weightLb.toFixed(1)
}

/** Signed change between two weights, e.g. `-2.4 lb`; `no change` when equal. */
function change(from: number, to: number): string {
    const diff = Math.round((to - from) * 10) / 10
    if (diff === 0) return 'no change'
    return `${diff > 0 ? '+' : '-'}${Math.abs(diff).toFixed(1)} lb`
}

function entryLine(entry: WeighIn, delta: string | null): string {
    const base = `${entry.date}  ${formatWeight(entry.weightLb)} lb`
    return delta === null ? base : `${base}  (${delta})`
}

/** Confirmation for a recorded weigh-in, with comparison points. */
export function formatRecorded(result: RecordedWeight): string {
    const lines = [`Recorded ${formatWeight(result.entry.weightLb)} lb for ${result.entry.date}.`]

    if (result.previous === null) {
        lines.push('Previous: none (first weigh-in).')
        return lines.join('\n')
    }

    lines.push(
        `Previous: ${formatWeight(result.previous.weightLb)} lb on ${result.previous.date}  (${change(
            result.previous.weightLb,
            result.entry.weightLb
        )})`
    )

    // When the only weigh-in within four weeks is the previous one, the two
    // comparison lines would say the same thing.
    if (result.monthAgo !== null && result.monthAgo.id !== result.previous.id) {
        lines.push(
            `4 weeks ago: ${formatWeight(result.monthAgo.weightLb)} lb on ${result.monthAgo.date}  (${change(
                result.monthAgo.weightLb,
                result.entry.weightLb
            )})`
        )
    }

    return lines.join('\n')
}

/**
 * Render weigh-in history, newest last. `limit` null means everything; when it
 * trims, the first visible line still carries its delta from the just-hidden
 * weigh-in, and a footer says how much was hidden.
 */
export function formatHistory(
    entries: WeighIn[],
    limit: number | null = DEFAULT_HISTORY_LIMIT
): string {
    if (entries.length === 0) {
        return ['No weigh-ins recorded yet.', 'Record one with: bun run weight <lbs>'].join('\n')
    }

    const start = limit === null ? 0 : Math.max(0, entries.length - limit)
    const shown = entries.slice(start)
    const lines = shown.map((entry, offset) => {
        const index = start + offset
        const prior = index === 0 ? null : (entries[index - 1] ?? null)
        return entryLine(entry, prior === null ? null : change(prior.weightLb, entry.weightLb))
    })

    lines.push('')
    if (start > 0) {
        lines.push(
            `Showing the last ${shown.length} of ${entries.length} weigh-ins (--all shows everything).`
        )
    }

    const first = entries[0]
    const last = entries.at(-1)
    if (first !== undefined && last !== undefined) {
        if (entries.length === 1) {
            lines.push('1 weigh-in recorded.')
        } else {
            const overall = change(first.weightLb, last.weightLb)
            const summary = overall === 'no change' ? 'no overall change' : `overall ${overall}`
            lines.push(`${entries.length} weigh-ins · ${summary} since ${first.date}`)
        }
    }

    return lines.join('\n')
}
