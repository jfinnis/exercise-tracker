import type { Database } from 'bun:sqlite'
import { DEFAULT_DB_PATH, openDatabase } from './db.ts'

const USAGE_LINE = 'Usage: bun run src/lookup.ts <exercise or jog name or fragment>'

/** Raw row shape returned from `sets` joined with `sessions` and `exercises`. */
interface SetRow {
    date: string
    name: string
    weight: number | null
    isBodyweight: number
    reps: number
}

/** Raw row shape returned from `jogs` joined with `sessions`. */
interface JogRow {
    date: string
    distanceMi: number | null
    durationS: number
}

/** One labelled entry awaiting grouping with same-date, same-name neighbours. */
interface Entry {
    date: string
    name: string
    label: string
}

/** One grouped output line: the date, the exercise name, and its labels joined by ", ". */
interface GroupedLine {
    date: string
    name: string
    labels: string[]
}

/**
 * Format one set for display. Weighted sets read like `120x10`; bodyweight (or
 * weight-less) sets read like `BWx25`.
 */
function setLabel(weight: number | null, isBodyweight: number, reps: number): string {
    if (isBodyweight || weight === null) return `BWx${reps}`
    return `${weight}x${reps}`
}

/**
 * Format one jog for display, reading like `3.1m 27:44 (6.7mph)`. Without a
 * recorded distance just the duration is shown; speed is computed only when
 * both a distance and a positive duration exist (otherwise division is moot).
 */
function jogLabel(distanceMi: number | null, durationS: number): string {
    const time = `${Math.floor(durationS / 60)}:${String(durationS % 60).padStart(2, '0')}`
    const base = distanceMi === null ? time : `${distanceMi}m ${time}`
    if (distanceMi === null || durationS === 0) return base
    const mph = distanceMi / (durationS / 3600)
    return `${base} (${mph.toFixed(1)}mph)`
}

/** Whether the tokens fuzzy-match a name: any token contains, or is contained in, the name. */
function tokenMatches(tokens: string[], name: string): boolean {
    return tokens.every(token => name.includes(token) || token.includes(name))
}

/** Format one grouped line: date, name, and labels joined by ", ". */
function groupLine(line: GroupedLine): string {
    return `${line.date}  ${line.name}  ${line.labels.join(', ')}`
}

/** Case-insensitive name ordering, matching the per-date ordering above. */
function compareNames(a: string, b: string): number {
    const aName = a.toLowerCase()
    const bName = b.toLowerCase()
    return aName < bName ? -1 : aName > bName ? 1 : 0
}

/**
 * The summary block: a blank line then one `Max:` line per matched exercise that
 * has a weighted set. Each repeats, verbatim, the grouped line of the earliest
 * date that hit the exercise's heaviest weight — the repeat only earns its place
 * when the exercise spans more than one line, otherwise it would duplicate the
 * line directly above it. Bodyweight-only exercises and jogs contribute nothing.
 */
function maxLines(
    groups: GroupedLine[],
    best: Map<string, { weight: number; date: string }>
): string[] {
    const byName = new Map<string, GroupedLine[]>()
    for (const line of groups) {
        const siblings = byName.get(line.name)
        if (siblings === undefined) byName.set(line.name, [line])
        else siblings.push(line)
    }

    const lines: string[] = []
    for (const name of [...best.keys()].sort(compareNames)) {
        const siblings = byName.get(name) ?? []
        if (siblings.length < 2) continue
        const top = best.get(name)
        if (top === undefined) continue
        const line = siblings.find(candidate => candidate.date === top.date)
        if (line === undefined) continue
        lines.push(`Max: ${groupLine(line)}`)
    }
    return lines
}

/**
 * Look up sets and jogs whose name fuzzy-matches `query`: every whitespace-
 * separated token must appear in the name, case-insensitively (so "press" finds
 * "BB Incline Press" and "DB Press"; "incline bb" also finds both), with the
 * extra rule that tokens containing the name also match — that is what lets
 * "jogs" find the virtual name "Jog". Rows are grouped into one line per session
 * date and name, ordered by date ascending. A blank line and a `Max:` repeat of
 * the heaviest-weight line per exercise follow when there is one to show. Returns
 * the formatted lines, empty when nothing matches.
 */
export function lookupSets(db: Database, query: string): string[] {
    const tokens = query
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .filter(token => token !== '')
    if (tokens.length === 0) return []

    const entries: Entry[] = []
    const bestByExercise = new Map<string, { weight: number; date: string }>()

    const exercises = db.query('SELECT id, name FROM exercises').all() as {
        id: number
        name: string
    }[]
    const matches = exercises.filter(row => tokenMatches(tokens, row.name.toLowerCase()))

    if (matches.length > 0) {
        // st.id is insertion order, which preserves the order sets were logged even
        // when the same exercise appears twice in one session.
        const rows = db
            .query(
                `SELECT s.date, e.name, st.weight, st.is_bodyweight AS isBodyweight, st.reps
                 FROM sets st
                 JOIN exercises e ON e.id = st.exercise_id
                 JOIN sessions s ON s.id = st.session_id
                 WHERE st.exercise_id IN (${matches.map(() => '?').join(', ')})
                 ORDER BY s.date ASC, e.name COLLATE NOCASE ASC, st.id ASC`
            )
            .all(...matches.map(match => match.id)) as SetRow[]

        for (const row of rows) {
            entries.push({
                date: row.date,
                name: row.name,
                label: setLabel(row.weight, row.isBodyweight, row.reps),
            })

            // Rows arrive date-ascending, so a strict `>` keeps the earliest date
            // that reached an exercise's heaviest weight.
            if (!row.isBodyweight && row.weight !== null) {
                const best = bestByExercise.get(row.name)
                if (best === undefined || row.weight > best.weight) {
                    bestByExercise.set(row.name, { weight: row.weight, date: row.date })
                }
            }
        }
    }

    // Jogs live in their own table rather than in exercises, so they participate
    // under the virtual name "Jog" — matching "jog" or "jogs" but not "press".
    if (tokens.every(token => tokenMatches([token], 'jog'))) {
        const jogs = db
            .query(
                `SELECT s.date, j.distance_mi AS distanceMi, j.duration_s AS durationS
                 FROM jogs j
                 JOIN sessions s ON s.id = j.session_id
                 ORDER BY s.date ASC, j.id ASC`
            )
            .all() as JogRow[]

        for (const jog of jogs) {
            entries.push({
                date: jog.date,
                name: 'Jog',
                label: jogLabel(jog.distanceMi, jog.durationS),
            })
        }
    }

    // Same-date, same-name entries must keep their logged order: returning 0
    // relies on sort stability to preserve st.id/j.id insertion order.
    entries.sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? -1 : 1
        return compareNames(a.name, b.name)
    })

    const groups: GroupedLine[] = []
    for (const entry of entries) {
        const previous = groups.at(-1)
        if (previous && previous.date === entry.date && previous.name === entry.name) {
            previous.labels.push(entry.label)
        } else {
            groups.push({ date: entry.date, name: entry.name, labels: [entry.label] })
        }
    }

    const lines = groups.map(groupLine)
    const summary = maxLines(groups, bestByExercise)
    return summary.length === 0 ? lines : [...lines, '', ...summary]
}

/** Print one formatted line per matching group; exit 1 when nothing matches. */
function main(argv: string[]): 0 | 1 {
    const query = argv.join(' ').trim()
    if (query === '') {
        process.stderr.write(`${USAGE_LINE}\n`)
        return 1
    }

    const db = openDatabase(DEFAULT_DB_PATH)
    try {
        const lines = lookupSets(db, query)
        if (lines.length === 0) {
            process.stderr.write(`No exercises or jogs matching "${query}" in ${DEFAULT_DB_PATH}\n`)
            return 1
        }
        for (const line of lines) process.stdout.write(`${line}\n`)
        return 0
    } finally {
        db.close()
    }
}

if (import.meta.main) {
    process.exit(main(process.argv.slice(2)))
}
