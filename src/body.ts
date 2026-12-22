import type { Database } from 'bun:sqlite'
import { daysBetweenIso, isIsoDate, localIsoDate, shiftIsoDate } from './date.ts'
import {
    listProfiles,
    type Profile,
    type Sex,
    saveProfile,
    saveWaistMeasurement,
    type WaistMeasurement,
} from './db.ts'
import { DEFAULT_HISTORY_LIMIT } from './weight.ts'

/**
 * The `profile` and `waist` commands: a named body profile stores the static
 * stats RFM needs (height, sex), and dated waist measurements are recorded the
 * same way weigh-ins are (ADR-0015). The RFM body-fat estimate is always
 * derived from the current profile and a waist reading; it is never stored.
 */

/** Plausible human heights in inches (3'0" to 8'0"); anything else is a typo. */
export const MIN_HEIGHT_IN = 36
export const MAX_HEIGHT_IN = 96

/** Plausible waist circumferences in inches; anything else is a typo. */
export const MIN_WAIST_IN = 15
export const MAX_WAIST_IN = 100

/** Profile used when `--name` is omitted. */
export const DEFAULT_PROFILE_NAME = 'default'

/**
 * Recording a weigh-in reminds the user to take a waist measurement once the
 * last one is at least this many days old (or none exists). The waist number is
 * what actually moves RFM; weekly-ish is often enough to see a trend.
 */
export const WAIST_REMINDER_DAYS = 6

const PROFILE_USAGE = `Usage: profile --height <75 | "6'3"> --sex male|female [--name NAME] | profile [--name NAME]`
const WAIST_USAGE =
    'Usage: waist <inches> [--date YYYY-MM-DD] [--profile NAME] | waist [--all] [--profile NAME]'

/** RFM's sex-specific intercept: men and women use a different formula. */
const RFM_BASE = { male: 64, female: 76 } as const

/** Parse a height in inches (`75`) or feet/inches (`6'3`, `6'3"`). */
export function parseHeight(raw: string): { heightIn?: number; error?: string } {
    const text = raw.trim().replace(/[′’]/g, "'").replace(/[″”]/g, '"')
    let heightIn: number

    const feetMatch = /^(\d+)'(?:\s*(\d+(?:\.\d+)?)"?)?$/.exec(text)
    if (feetMatch !== null) {
        const feet = Number(feetMatch[1])
        const inches = feetMatch[2] === undefined ? 0 : Number(feetMatch[2])
        if (inches >= 12) {
            return { error: `inches must be less than 12, got: ${raw}` }
        }
        heightIn = feet * 12 + inches
    } else if (/^\d+(\.\d+)?$/.test(text)) {
        heightIn = Number(text)
    } else {
        return {
            error: `not a height: ${raw} (use inches like 75 or feet'inches like "6'3")`,
        }
    }

    if (heightIn < MIN_HEIGHT_IN || heightIn > MAX_HEIGHT_IN) {
        return {
            error: `${raw} is outside the plausible range ${MIN_HEIGHT_IN}-${MAX_HEIGHT_IN} in (${formatHeight(
                MIN_HEIGHT_IN
            )}-${formatHeight(MAX_HEIGHT_IN)})`,
        }
    }
    return { heightIn }
}

/** Whole inches when possible, one decimal otherwise. */
function formatInches(inches: number): string {
    return Number.isInteger(inches) ? String(inches) : inches.toFixed(1)
}

/** Render a height in inches as feet/inches, e.g. `6'3"`. */
export function formatHeight(heightIn: number): string {
    let feet = Math.floor(heightIn / 12)
    let inches = Math.round((heightIn - feet * 12) * 10) / 10
    if (inches >= 12) {
        feet += 1
        inches = 0
    }
    return `${feet}'${formatInches(inches)}"`
}

function parseSex(raw: string): Sex | { error: string } {
    const normalized = raw.trim().toLowerCase()
    if (normalized === 'male' || normalized === 'female') return normalized
    return { error: `sex must be male or female, got: ${raw}` }
}

export interface ParsedProfileArgs {
    /** Only used when showing a specific named profile. */
    name?: string
    /** Absent together with `sex` means "show profile(s)". */
    heightIn?: number
    sex?: Sex
    error?: string
}

/** Parse `profile`'s flags. Height and sex must be supplied together to set a profile. */
export function parseProfileArgs(args: string[]): ParsedProfileArgs {
    let name: string | undefined
    let heightIn: number | undefined
    let sex: Sex | undefined

    for (let i = 0; i < args.length; i++) {
        const arg = args[i] ?? ''

        if (arg === '--name') {
            const raw = args[i + 1]
            i += 1
            if (raw === undefined || raw.trim() === '') {
                return { error: `--name requires a value\n${PROFILE_USAGE}` }
            }
            name = raw.trim()
            continue
        }

        if (arg === '--height') {
            const raw = args[i + 1]
            i += 1
            if (raw === undefined) {
                return { error: `--height requires a value\n${PROFILE_USAGE}` }
            }
            const parsed = parseHeight(raw)
            if (parsed.error !== undefined) {
                return { error: `${parsed.error}\n${PROFILE_USAGE}` }
            }
            heightIn = parsed.heightIn
            continue
        }

        if (arg === '--sex') {
            const raw = args[i + 1]
            i += 1
            if (raw === undefined) {
                return { error: `--sex requires a value\n${PROFILE_USAGE}` }
            }
            const parsedSex = parseSex(raw)
            if (typeof parsedSex !== 'string') {
                return { error: `${parsedSex.error}\n${PROFILE_USAGE}` }
            }
            sex = parsedSex
            continue
        }

        if (arg.startsWith('-')) {
            return { error: `unknown option: ${arg}\n${PROFILE_USAGE}` }
        }
        return { error: `unexpected argument: ${arg}\n${PROFILE_USAGE}` }
    }

    if ((heightIn !== undefined) !== (sex !== undefined)) {
        return {
            error: `set both --height and --sex when creating or updating a profile\n${PROFILE_USAGE}`,
        }
    }
    return { name, heightIn, sex }
}

export interface ParsedWaistArgs {
    /** Absent means "show history". */
    waistIn?: number
    /** Absent means today's local date. */
    date?: string
    all: boolean
    /** Absent resolves the sole profile. */
    profile?: string
    error?: string
}

/** Parse `waist`'s arguments, mirroring `weight` (`--date`, `--all`, one value). */
export function parseWaistArgs(args: string[], today: string = localIsoDate()): ParsedWaistArgs {
    let waistIn: number | undefined
    let date: string | undefined
    let all = false
    let profile: string | undefined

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
                return { all, error: `--date requires a YYYY-MM-DD value\n${WAIST_USAGE}` }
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

        if (arg === '--profile') {
            const raw = args[i + 1]
            i += 1
            if (raw === undefined || raw.trim() === '') {
                return { all, error: `--profile requires a name\n${WAIST_USAGE}` }
            }
            profile = raw.trim()
            continue
        }

        const numeric = Number(arg)
        if (arg.trim() !== '' && Number.isFinite(numeric)) {
            if (waistIn !== undefined) {
                return { all, error: `unexpected extra waist measurement: ${arg}\n${WAIST_USAGE}` }
            }
            if (numeric < MIN_WAIST_IN || numeric > MAX_WAIST_IN) {
                return {
                    all,
                    error: `${arg} in is outside the plausible range ${MIN_WAIST_IN}-${MAX_WAIST_IN} in (typo?)`,
                }
            }
            waistIn = numeric
            continue
        }

        if (arg.startsWith('-')) {
            return { all, error: `unknown option: ${arg}\n${WAIST_USAGE}` }
        }
        return { all, error: `not a number of inches: ${arg}` }
    }

    if (waistIn === undefined && date !== undefined) {
        return {
            all,
            error: `--date only makes sense when recording a waist measurement\n${WAIST_USAGE}`,
        }
    }
    if (waistIn !== undefined && all) {
        return { all, error: `--all only applies to history\n${WAIST_USAGE}` }
    }

    return { waistIn, date, all, profile }
}

export type ResolvedProfile = { profile: Profile } | { error: string }

/** Find the named profile, or the sole profile when no name is given. */
export function resolveProfile(db: Database, name?: string): ResolvedProfile {
    const profiles = listProfiles(db)
    if (name !== undefined) {
        const match = profiles.find(profile => profile.name.toLowerCase() === name.toLowerCase())
        if (match === undefined) return { error: `no profile named "${name}"` }
        return { profile: match }
    }
    if (profiles.length === 0) {
        return {
            error: `no body profile yet — create one with: bun run profile --height "6'3" --sex male`,
        }
    }
    if (profiles.length > 1) {
        return { error: 'multiple profiles exist — choose one with --profile NAME' }
    }
    return { profile: profiles[0] as Profile }
}

/** Save a named profile (defaulting the name), updating it on repeat. */
export function recordProfile(
    db: Database,
    name: string | undefined,
    heightIn: number,
    sex: Sex
): Profile {
    return saveProfile(db, name ?? DEFAULT_PROFILE_NAME, heightIn, sex)
}

/** RFM body-fat estimate from height and waist (same units for both). */
export function rfmPercent(profile: Pick<Profile, 'heightIn' | 'sex'>, waistIn: number): number {
    return RFM_BASE[profile.sex] - 20 * (profile.heightIn / waistIn)
}

export function formatRfm(percent: number): string {
    return `${percent.toFixed(1)}%`
}

/** One line describing a stored profile, e.g. `default: 6'3" (75 in), male`. */
export function formatProfile(profile: Profile): string {
    return `${profile.name}: ${formatHeight(profile.heightIn)} (${formatInches(
        profile.heightIn
    )} in), ${profile.sex}`
}

export interface RecordedWaist {
    profile: Profile
    entry: WaistMeasurement
    previous: WaistMeasurement | null
    monthAgo: WaistMeasurement | null
}

/** Persist a waist reading and find its previous and four-weeks-ago references. */
export function recordWaist(
    db: Database,
    profile: Profile,
    date: string,
    waistIn: number
): RecordedWaist {
    const id = saveWaistMeasurement(db, profile.id, date, waistIn)
    return {
        profile,
        entry: { id, profileId: profile.id, date, waistIn },
        previous: previousWaist(db, profile.id, date, id),
        monthAgo: monthAgoWaist(db, profile.id, date, id),
    }
}

function previousWaist(
    db: Database,
    profileId: number,
    date: string,
    id: number
): WaistMeasurement | null {
    return db
        .query(
            `SELECT id, profile_id AS profileId, date, waist_in AS waistIn
             FROM waist_measurements
             WHERE profile_id = ?1 AND (date < ?2 OR (date = ?2 AND id < ?3))
             ORDER BY date DESC, id DESC LIMIT 1`
        )
        .get(profileId, date, id) as WaistMeasurement | null
}

function monthAgoWaist(
    db: Database,
    profileId: number,
    date: string,
    excludeId: number
): WaistMeasurement | null {
    return db
        .query(
            `SELECT id, profile_id AS profileId, date, waist_in AS waistIn
             FROM waist_measurements
             WHERE profile_id = ?1 AND date <= ?2 AND id <> ?3
             ORDER BY date DESC, id DESC LIMIT 1`
        )
        .get(profileId, shiftIsoDate(date, -28), excludeId) as WaistMeasurement | null
}

function formatWaist(waistIn: number): string {
    return waistIn.toFixed(1)
}

/** Signed change between two waist values, e.g. `-1.0 in`; `no change` when equal. */
function change(from: number, to: number): string {
    const diff = Math.round((to - from) * 10) / 10
    if (diff === 0) return 'no change'
    return `${diff > 0 ? '+' : '-'}${Math.abs(diff).toFixed(1)} in`
}

/** Confirmation for a recorded waist measurement, with RFM and comparison points. */
export function formatRecordedWaist(result: RecordedWaist): string {
    const { profile, entry } = result
    const lines = [
        `Recorded ${formatWaist(entry.waistIn)} in waist for ${entry.date}.`,
        `RFM body fat: ${formatRfm(rfmPercent(profile, entry.waistIn))} (${
            profile.sex
        }, ${formatHeight(profile.heightIn)}).`,
    ]

    if (result.previous === null) {
        lines.push('Previous: none (first waist measurement).')
        return lines.join('\n')
    }

    lines.push(
        `Previous: ${formatWaist(result.previous.waistIn)} in on ${
            result.previous.date
        }  (${change(result.previous.waistIn, entry.waistIn)})`
    )

    if (result.monthAgo !== null && result.monthAgo.id !== result.previous.id) {
        lines.push(
            `4 weeks ago: ${formatWaist(result.monthAgo.waistIn)} in on ${
                result.monthAgo.date
            }  (${change(result.monthAgo.waistIn, entry.waistIn)})`
        )
    }

    return lines.join('\n')
}

/**
 * Render waist history with derived RFM per row, newest last. Trimming and
 * the hidden-prior delta work the same way as `weight`'s history.
 */
export function formatWaistHistory(
    entries: WaistMeasurement[],
    profile: Profile,
    limit: number | null = DEFAULT_HISTORY_LIMIT
): string {
    if (entries.length === 0) {
        return [
            'No waist measurements recorded yet.',
            'Record one with: bun run waist <inches>',
        ].join('\n')
    }

    const start = limit === null ? 0 : Math.max(0, entries.length - limit)
    const shown = entries.slice(start)
    const lines = shown.map((entry, offset) => {
        const index = start + offset
        const prior = index === 0 ? null : (entries[index - 1] ?? null)
        const base = `${entry.date}  ${formatWaist(entry.waistIn)} in  RFM ${formatRfm(
            rfmPercent(profile, entry.waistIn)
        )}`
        return prior === null ? base : `${base}  (${change(prior.waistIn, entry.waistIn)})`
    })

    lines.push('')
    if (start > 0) {
        lines.push(
            `Showing the last ${shown.length} of ${entries.length} waist measurements (--all shows everything).`
        )
    }

    const first = entries[0]
    const last = entries.at(-1)
    if (first !== undefined && last !== undefined) {
        if (entries.length === 1) {
            lines.push('1 waist measurement recorded.')
        } else {
            const overall = change(first.waistIn, last.waistIn)
            const summary = overall === 'no change' ? 'no overall change' : `overall ${overall}`
            lines.push(`${entries.length} waist measurements · ${summary} since ${first.date}`)
        }
    }

    return lines.join('\n')
}

/** Every profile in the database, or a hint when none exists. */
export function formatProfiles(profiles: Profile[]): string {
    if (profiles.length === 0) {
        return [
            'No body profiles stored yet.',
            `Create one with: bun run profile --height "6'3" --sex male`,
        ].join('\n')
    }
    return profiles.map(formatProfile).join('\n')
}

/** The most recent waist measurement across every profile, newest first. */
export function latestWaistMeasurement(db: Database): WaistMeasurement | null {
    return db
        .query(
            `SELECT id, profile_id AS profileId, date, waist_in AS waistIn
             FROM waist_measurements
             ORDER BY date DESC, id DESC LIMIT 1`
        )
        .get() as WaistMeasurement | null
}

export interface WaistDue {
    last: WaistMeasurement | null
    /** Whole days since the last measurement; null when there is none. */
    daysSince: number | null
}

/**
 * Whether a waist measurement is due as of `today`: none on record yet, or the
 * last one is `WAIST_REMINDER_DAYS` or more days old. Null when not due.
 */
export function waistReminder(db: Database, today: string): WaistDue | null {
    const last = latestWaistMeasurement(db)
    if (last === null) return { last: null, daysSince: null }
    const daysSince = daysBetweenIso(last.date, today)
    return daysSince >= WAIST_REMINDER_DAYS ? { last, daysSince } : null
}

/** One line to put at the bottom of a recorded weigh-in when a measuring is due. */
export function formatWaistReminder(due: WaistDue): string {
    if (due.last === null) {
        return 'Waist measurement due: none on record yet. Record one with: bun run waist <inches>'
    }
    const days = due.daysSince ?? 0
    return `Waist measurement due: last one ${due.last.date} (${days} ${
        days === 1 ? 'day' : 'days'
    } ago). Record one with: bun run waist <inches>`
}
