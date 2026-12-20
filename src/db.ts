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
    // Another CLI process (an ingest, a second weigh-in) may briefly hold the
    // write lock; wait instead of failing immediately with SQLITE_BUSY.
    db.run('PRAGMA busy_timeout = 5000')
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
            routine    TEXT,
            note       TEXT,
            duration_s INTEGER,
            source_msg TEXT
        )
    `)

    // A session's source_msg (the email Message-ID) is unique: committing the same
    // email twice is rejected, making ingest --commit idempotent (ticket 08).
    // SQLite allows multiple NULLs in a UNIQUE index, so null-id sessions (e.g. the
    // historical backfill used synthetic ids, but any null stays unconstrained) are fine.
    db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_source_msg ON sessions (source_msg)')

    // ADR-0008: sessions can carry a typed routine label. Pre-existing databases
    // were created before the column existed, so add it (additive, no other
    // migration); initSchema stays idempotent.
    const sessionColumns = db.query('PRAGMA table_info(sessions)').all() as { name: string }[]
    if (!sessionColumns.map(column => column.name).includes('routine')) {
        db.run('ALTER TABLE sessions ADD COLUMN routine TEXT')
    }

    // ADR-0012: sessions can carry an elapsed duration, typed as MM:SS/H:MM:SS
    // on the capture email and stored as whole seconds. Pre-existing databases
    // need the column too; no backfill, so historical rows stay NULL.
    if (!sessionColumns.map(column => column.name).includes('duration_s')) {
        db.run('ALTER TABLE sessions ADD COLUMN duration_s INTEGER')
    }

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

    // Body weight lives outside the session/set model (ADR-0011): it is a
    // measurement taken at home, not a gym visit, and it is a single scalar
    // rather than a weight x reps set. Several weigh-ins may share a date.
    db.run(`
        CREATE TABLE IF NOT EXISTS weigh_ins (
            id        INTEGER PRIMARY KEY,
            date      TEXT NOT NULL,
            weight_lb REAL NOT NULL
        )
    `)

    // Body profile and waist measurements (ADR-0015): height + sex are static
    // per profile and feed the derived RFM body-fat estimate; waist readings
    // are dated rows like weigh-ins. A named profiles table leaves room for
    // more than one person without changing the measurement shape.
    db.run(`
        CREATE TABLE IF NOT EXISTS profiles (
            id        INTEGER PRIMARY KEY,
            name      TEXT NOT NULL COLLATE NOCASE UNIQUE,
            height_in REAL NOT NULL,
            sex       TEXT NOT NULL CHECK (sex IN ('male', 'female'))
        )
    `)

    db.run(`
        CREATE TABLE IF NOT EXISTS waist_measurements (
            id         INTEGER PRIMARY KEY,
            profile_id INTEGER NOT NULL REFERENCES profiles(id),
            date       TEXT NOT NULL,
            waist_in   REAL NOT NULL
        )
    `)
}

/** One dated body-weight measurement, in pounds (ADR-0011). */
export interface WeighIn {
    id: number
    date: string
    weightLb: number
}

/** Persist one weigh-in and return its id. */
export function saveWeighIn(db: Database, date: string, weightLb: number): number {
    const result = db
        .query('INSERT INTO weigh_ins (date, weight_lb) VALUES (?1, ?2)')
        .run(date, weightLb)
    return Number(result.lastInsertRowid)
}

/** Every weigh-in, chronological; same-date entries keep their insertion order. */
export function listWeighIns(db: Database): WeighIn[] {
    return db
        .query('SELECT id, date, weight_lb AS weightLb FROM weigh_ins ORDER BY date ASC, id ASC')
        .all() as WeighIn[]
}

export type Sex = 'male' | 'female'

/** Static personal stats used to derive body composition. */
export interface Profile {
    id: number
    name: string
    heightIn: number
    sex: Sex
}

/** One dated waist-circumference measurement, in inches. */
export interface WaistMeasurement {
    id: number
    profileId: number
    date: string
    waistIn: number
}

/** Insert or update a named profile, returning the stored row. */
export function saveProfile(db: Database, name: string, heightIn: number, sex: Sex): Profile {
    db.query(
        `INSERT INTO profiles (name, height_in, sex) VALUES (?1, ?2, ?3)
         ON CONFLICT(name) DO UPDATE SET height_in = excluded.height_in, sex = excluded.sex`
    ).run(name, heightIn, sex)
    return db
        .query(
            'SELECT id, name, height_in AS heightIn, sex FROM profiles WHERE name = ?1 COLLATE NOCASE'
        )
        .get(name) as Profile
}

/** Every profile, by creation order. */
export function listProfiles(db: Database): Profile[] {
    return db
        .query('SELECT id, name, height_in AS heightIn, sex FROM profiles ORDER BY id ASC')
        .all() as Profile[]
}

/** Persist one waist measurement and return its id. */
export function saveWaistMeasurement(
    db: Database,
    profileId: number,
    date: string,
    waistIn: number
): number {
    const result = db
        .query('INSERT INTO waist_measurements (profile_id, date, waist_in) VALUES (?1, ?2, ?3)')
        .run(profileId, date, waistIn)
    return Number(result.lastInsertRowid)
}

/** One profile's waist measurements, chronological; same-date rows keep insertion order. */
export function listWaistMeasurements(db: Database, profileId: number): WaistMeasurement[] {
    return db
        .query(
            `SELECT id, profile_id AS profileId, date, waist_in AS waistIn
             FROM waist_measurements
             WHERE profile_id = ?1
             ORDER BY date ASC, id ASC`
        )
        .all(profileId) as WaistMeasurement[]
}

/**
 * Whether a session with this source message-id has already been committed. Used
 * to make `ingest --commit` idempotent (ticket 08). A null id is never considered
 * already-present (null emails cannot be deduped and are always committed as new).
 */
export function sessionExistsForMessage(db: Database, sourceMsg: string | null): boolean {
    if (sourceMsg === null) return false
    const row = db
        .query('SELECT 1 FROM sessions WHERE source_msg = ?1 LIMIT 1')
        .get(sourceMsg) as unknown
    return row !== null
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
            .query(
                'INSERT INTO sessions (date, week, routine, note, duration_s, source_msg) VALUES (?1, ?2, ?3, ?4, ?5, ?6)'
            )
            .run(
                session.date,
                session.week,
                session.routine,
                session.note,
                session.durationS,
                sourceMsg
            )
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
