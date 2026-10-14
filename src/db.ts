import { Database } from 'bun:sqlite'
import type { ParsedSession } from './parser.ts'

/** Default on-disk database path; honours the `*.db` gitignore convention. */
export const DEFAULT_DB_PATH = 'workouts.db'

/**
 * Open a SQLite database at `path` via `bun:sqlite` with foreign keys enforced.
 * Pass `:memory:` for an ephemeral database (used in tests).
 */
export function openDatabase(path: string = DEFAULT_DB_PATH): Database {
    const db = new Database(path)
    db.run('PRAGMA foreign_keys = ON')
    return db
}

/**
 * Create the `sessions`, `exercises`, `sets` and `jogs` tables if they are not
 * already present. Safe to run repeatedly against a fresh or existing database.
 */
export function initSchema(db: Database): void {
    db.run(`
        CREATE TABLE IF NOT EXISTS sessions (
            id         INTEGER PRIMARY KEY,
            date       TEXT NOT NULL,
            week       INTEGER,
            note       TEXT,
            source_msg TEXT
        )
    `)

    db.run(`
        CREATE TABLE IF NOT EXISTS exercises (
            id       INTEGER PRIMARY KEY,
            name     TEXT NOT NULL UNIQUE,
            category TEXT
        )
    `)

    db.run(`
        CREATE TABLE IF NOT EXISTS sets (
            id            INTEGER PRIMARY KEY,
            session_id    INTEGER NOT NULL REFERENCES sessions(id),
            exercise_id   INTEGER NOT NULL REFERENCES exercises(id),
            position      INTEGER NOT NULL,
            weight        REAL,
            is_bodyweight INTEGER NOT NULL DEFAULT 0,
            reps          INTEGER NOT NULL
        )
    `)

    db.run(`
        CREATE TABLE IF NOT EXISTS jogs (
            id          INTEGER PRIMARY KEY,
            session_id  INTEGER NOT NULL REFERENCES sessions(id),
            distance_mi REAL,
            duration_s  INTEGER
        )
    `)
}

/**
 * Persist one parsed session and its sets/jogs. Exercises are upserted by
 * exact-match name ignoring case (ADR-0006); the first-seen capitalisation is
 * kept as canonical. Returns the new session id.
 */
export function saveSession(
    db: Database,
    session: ParsedSession,
    sourceMsg: string | null
): number {
    const write = db.transaction(() => {
        const sessionResult = db
            .query('INSERT INTO sessions (date, week, note, source_msg) VALUES (?1, ?2, ?3, ?4)')
            .run(session.date, session.week, session.note, sourceMsg)
        const sessionId = Number(sessionResult.lastInsertRowid)

        for (const exercise of session.exercises) {
            const existing = db
                .query('SELECT id FROM exercises WHERE name = ?1 COLLATE NOCASE')
                .get(exercise.name) as { id: number } | null
            let exerciseId: number
            if (existing) {
                exerciseId = existing.id
            } else {
                const exerciseResult = db
                    .query('INSERT INTO exercises (name) VALUES (?1)')
                    .run(exercise.name)
                exerciseId = Number(exerciseResult.lastInsertRowid)
            }

            for (const set of exercise.sets) {
                db.query(
                    'INSERT INTO sets (session_id, exercise_id, position, weight, is_bodyweight, reps) VALUES (?1, ?2, ?3, ?4, ?5, ?6)'
                ).run(
                    sessionId,
                    exerciseId,
                    set.position,
                    set.weight,
                    set.isBodyweight ? 1 : 0,
                    set.reps
                )
            }
        }

        for (const jog of session.jogs) {
            db.query(
                'INSERT INTO jogs (session_id, distance_mi, duration_s) VALUES (?1, ?2, ?3)'
            ).run(sessionId, jog.distanceMi, jog.durationS)
        }

        return sessionId
    })

    return write()
}
