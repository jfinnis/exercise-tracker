import { Database } from 'bun:sqlite'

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
