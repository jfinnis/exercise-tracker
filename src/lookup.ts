import type { Database } from 'bun:sqlite'
import { DEFAULT_DB_PATH, openDatabase } from './db.ts'

const USAGE_LINE = 'Usage: bun run src/lookup.ts <exercise name or fragment>'

/** Raw row shape returned from `sets` joined with `sessions` and `exercises`. */
interface SetRow {
    date: string
    name: string
    weight: number | null
    isBodyweight: number
    reps: number
}

/** One grouped output line: the date, the exercise name, and its sets joined by ", ". */
interface GroupedLine {
    date: string
    name: string
    sets: string[]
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
 * Look up sets for exercises whose name fuzzy-matches `query`: every whitespace-
 * separated token must appear in the exercise name, case-insensitively (so
 * "press" finds "BB Incline Press" and "DB Press"; "incline bb" also finds
 * "BB Incline Press"). Rows are grouped into one line per session date and
 * exercise, ordered by date ascending. Returns the formatted lines, empty when
 * nothing matches.
 */
export function lookupSets(db: Database, query: string): string[] {
    const tokens = query
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .filter(token => token !== '')
    if (tokens.length === 0) return []

    const exercises = db.query('SELECT id, name FROM exercises').all() as {
        id: number
        name: string
    }[]
    const matches = exercises.filter(row => {
        const lower = row.name.toLowerCase()
        return tokens.every(token => lower.includes(token))
    })
    if (matches.length === 0) return []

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

    const lines: GroupedLine[] = []
    for (const row of rows) {
        const previous = lines.at(-1)
        if (previous && previous.date === row.date && previous.name === row.name) {
            previous.sets.push(setLabel(row.weight, row.isBodyweight, row.reps))
        } else {
            lines.push({
                date: row.date,
                name: row.name,
                sets: [setLabel(row.weight, row.isBodyweight, row.reps)],
            })
        }
    }

    return lines.map(line => `${line.date}  ${line.name}  ${line.sets.join(', ')}`)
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
            process.stderr.write(`No exercises matching "${query}" in ${DEFAULT_DB_PATH}\n`)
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
