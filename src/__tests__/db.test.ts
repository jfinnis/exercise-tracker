import { describe, expect, test } from 'bun:test'
import { initSchema, listWeighIns, openDatabase, saveSession, saveWeighIn } from '../db.ts'
import type { ParsedSession } from '../parser.ts'

interface ColumnInfo {
    name: string
    type: string
    notnull: number
    dflt_value: string | null
}

/** Column metadata for a table, keyed by column name, read via table_info. */
function columns(db: ReturnType<typeof openDatabase>, table: string): Map<string, ColumnInfo> {
    const rows = db.query(`PRAGMA table_info(${table})`).all() as ColumnInfo[]
    return new Map(rows.map(row => [row.name, row]))
}

/** The set of table names in the database. */
function tableNames(db: ReturnType<typeof openDatabase>): Set<string> {
    const rows = db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
        name: string
    }[]
    return new Set(rows.map(row => row.name))
}

function freshDb() {
    const db = openDatabase(':memory:')
    initSchema(db)
    return db
}

describe('initSchema — tables', () => {
    test('creates the tables from the spec', () => {
        const db = freshDb()
        const names = tableNames(db)
        expect(names.has('sessions')).toBe(true)
        expect(names.has('exercises')).toBe(true)
        expect(names.has('sets')).toBe(true)
        expect(names.has('jogs')).toBe(true)
        expect(names.has('weigh_ins')).toBe(true)
        expect(names.has('profiles')).toBe(true)
        expect(names.has('waist_measurements')).toBe(true)
        db.close()
    })
})

describe('initSchema — sessions columns', () => {
    test('has id, date, week, note, duration_s, source_msg with the right nullability', () => {
        const db = freshDb()
        const cols = columns(db, 'sessions')
        expect([...cols.keys()].sort()).toEqual([
            'date',
            'duration_s',
            'id',
            'note',
            'routine',
            'source_msg',
            'week',
        ])
        expect(cols.get('date')?.notnull).toBe(1)
        expect(cols.get('week')?.notnull).toBe(0)
        expect(cols.get('routine')?.notnull).toBe(0)
        expect(cols.get('note')?.notnull).toBe(0)
        expect(cols.get('duration_s')?.notnull).toBe(0)
        expect(cols.get('source_msg')?.notnull).toBe(0)
        db.close()
    })
})

describe('initSchema — exercises columns', () => {
    test('has id, name (unique), category (nullable)', () => {
        const db = freshDb()
        const cols = columns(db, 'exercises')
        expect([...cols.keys()].sort()).toEqual(['category', 'id', 'name'])
        expect(cols.get('name')?.notnull).toBe(1)
        expect(cols.get('category')?.notnull).toBe(0)
        db.close()
    })

    test('name is unique: a duplicate insert is rejected', () => {
        const db = freshDb()
        db.run("INSERT INTO exercises (name) VALUES ('Bench Press')")
        expect(() => db.run("INSERT INTO exercises (name) VALUES ('Bench Press')")).toThrow()
        db.close()
    })
})

describe('initSchema — sets columns', () => {
    test('has the set columns with weight nullable and is_bodyweight defaulting to 0', () => {
        const db = freshDb()
        const cols = columns(db, 'sets')
        expect([...cols.keys()].sort()).toEqual([
            'exercise_id',
            'id',
            'is_bodyweight',
            'position',
            'reps',
            'session_id',
            'weight',
        ])
        expect(cols.get('weight')?.notnull).toBe(0)
        expect(cols.get('reps')?.notnull).toBe(1)
        expect(cols.get('is_bodyweight')?.dflt_value).toBe('0')
        db.close()
    })
})

describe('initSchema — jogs columns', () => {
    test('has id, session_id, distance_mi, duration_s', () => {
        const db = freshDb()
        const cols = columns(db, 'jogs')
        expect([...cols.keys()].sort()).toEqual(['distance_mi', 'duration_s', 'id', 'session_id'])
        db.close()
    })
})

describe('initSchema — weigh_ins columns', () => {
    test('has id, date, weight_lb, both data columns required', () => {
        const db = freshDb()
        const cols = columns(db, 'weigh_ins')
        expect([...cols.keys()].sort()).toEqual(['date', 'id', 'weight_lb'])
        expect(cols.get('date')?.notnull).toBe(1)
        expect(cols.get('weight_lb')?.notnull).toBe(1)
        db.close()
    })
})

describe('initSchema — profile and waist columns', () => {
    test('profiles holds a unique name, height_in, and sex', () => {
        const db = freshDb()
        const cols = columns(db, 'profiles')
        expect([...cols.keys()].sort()).toEqual(['height_in', 'id', 'name', 'sex'])
        expect(cols.get('name')?.notnull).toBe(1)
        expect(cols.get('height_in')?.notnull).toBe(1)
        expect(cols.get('sex')?.notnull).toBe(1)
        db.close()
    })

    test('waist_measurements holds profile_id, date, and waist_in', () => {
        const db = freshDb()
        const cols = columns(db, 'waist_measurements')
        expect([...cols.keys()].sort()).toEqual(['date', 'id', 'profile_id', 'waist_in'])
        expect(cols.get('profile_id')?.notnull).toBe(1)
        expect(cols.get('date')?.notnull).toBe(1)
        expect(cols.get('waist_in')?.notnull).toBe(1)
        db.close()
    })
})

describe('initSchema — idempotency', () => {
    test('running init twice does not error and preserves data', () => {
        const db = freshDb()
        db.run("INSERT INTO exercises (name) VALUES ('Squat')")
        expect(() => initSchema(db)).not.toThrow()
        const rows = db.query('SELECT name FROM exercises').all() as { name: string }[]
        expect(rows.map(r => r.name)).toEqual(['Squat'])
        db.close()
    })
})

describe('openDatabase — foreign keys', () => {
    test('foreign keys are enforced: a set with a missing session is rejected', () => {
        const db = freshDb()
        db.run("INSERT INTO exercises (name) VALUES ('Bench Press')")
        expect(() =>
            db.run(
                'INSERT INTO sets (session_id, exercise_id, position, reps) VALUES (999, 1, 1, 5)'
            )
        ).toThrow()
        db.close()
    })

    test('a set referencing an existing session and exercise is accepted', () => {
        const db = freshDb()
        db.run("INSERT INTO sessions (date) VALUES ('2026-10-10')")
        db.run("INSERT INTO exercises (name) VALUES ('Bench Press')")
        expect(() =>
            db.run(
                'INSERT INTO sets (session_id, exercise_id, position, weight, reps) VALUES (1, 1, 1, 135, 5)'
            )
        ).not.toThrow()
        db.close()
    })

    test('the foreign_keys pragma is on', () => {
        const db = freshDb()
        const row = db.query('PRAGMA foreign_keys').get() as { foreign_keys: number }
        expect(row.foreign_keys).toBe(1)
        db.close()
    })

    test('waits briefly for another writer instead of failing on SQLITE_BUSY', () => {
        const db = freshDb()
        const row = db.query('PRAGMA busy_timeout').get() as { timeout: number }
        expect(row.timeout).toBe(5000)
        db.close()
    })
})

describe('initSchema — source_msg uniqueness', () => {
    test('rejects a second session with the same non-null source_msg', () => {
        const db = freshDb()
        db.query('INSERT INTO sessions (date, source_msg) VALUES (?1, ?2)').run(
            '2026-10-10',
            '<a@m>'
        )
        expect(() =>
            db
                .query('INSERT INTO sessions (date, source_msg) VALUES (?1, ?2)')
                .run('2026-10-11', '<a@m>')
        ).toThrow()
        db.close()
    })

    test('allows multiple sessions with a null source_msg', () => {
        const db = freshDb()
        db.query('INSERT INTO sessions (date, source_msg) VALUES (?1, NULL)').run('2026-10-10')
        db.query('INSERT INTO sessions (date, source_msg) VALUES (?1, NULL)').run('2026-10-11')
        const count = db.query('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }
        expect(count.n).toBe(2)
        db.close()
    })
})

function parsedSession(overrides: Partial<ParsedSession> = {}): ParsedSession {
    return {
        date: '2024-09-06',
        week: 1,
        routine: null,
        note: null,
        durationS: null,
        exercises: [],
        jogs: [],
        warnings: [],
        ...overrides,
    }
}

describe('initSchema — routine column migration (ADR-0008)', () => {
    test('a pre-routine schema database gains the nullable column on init, data intact', () => {
        const db = openDatabase(':memory:')
        db.run(`
            CREATE TABLE sessions (
                id         INTEGER PRIMARY KEY,
                date       TEXT NOT NULL,
                week       INTEGER,
                note       TEXT,
                source_msg TEXT
            )
        `)
        db.run("INSERT INTO sessions (date) VALUES ('2026-10-19')")

        expect(() => initSchema(db)).not.toThrow()
        expect(columns(db, 'sessions').has('routine')).toBe(true)
        expect(columns(db, 'sessions').has('duration_s')).toBe(true)
        const row = db.query('SELECT routine FROM sessions WHERE date = ?1').get('2026-10-19') as {
            routine: string | null
        }
        expect(row.routine).toBeNull()
        // and it is idempotent
        expect(() => initSchema(db)).not.toThrow()
        db.close()
    })
})

describe('initSchema — duration column migration (ADR-0012)', () => {
    test('a pre-duration schema database gains the nullable column on init, data intact', () => {
        const db = openDatabase(':memory:')
        // The schema as it existed just before duration: routine present, duration_s absent.
        db.run(`
            CREATE TABLE sessions (
                id         INTEGER PRIMARY KEY,
                date       TEXT NOT NULL,
                week       INTEGER,
                routine    TEXT,
                note       TEXT,
                source_msg TEXT
            )
        `)
        db.run("INSERT INTO sessions (date) VALUES ('2026-11-12')")

        expect(() => initSchema(db)).not.toThrow()
        expect(columns(db, 'sessions').has('duration_s')).toBe(true)
        const row = db
            .query('SELECT duration_s FROM sessions WHERE date = ?1')
            .get('2026-11-12') as {
            duration_s: number | null
        }
        expect(row.duration_s).toBeNull()
        // and it is idempotent
        expect(() => initSchema(db)).not.toThrow()
        db.close()
    })
})

describe('saveSession', () => {
    test('writes a session with exercises, sets, and source message-id', () => {
        const db = freshDb()
        const id = saveSession(
            db,
            parsedSession({
                exercises: [
                    {
                        name: 'Ballet Squat',
                        sets: [
                            { position: 1, weight: 30, isBodyweight: false, reps: 20 },
                            { position: 2, weight: 30, isBodyweight: false, reps: 20 },
                        ],
                    },
                ],
            }),
            '<msg-1@mail>'
        )

        const sessions = db
            .query(
                'SELECT date, week, routine, note, duration_s, source_msg FROM sessions WHERE id = ?1'
            )
            .all(id) as {
            date: string
            week: number | null
            routine: string | null
            note: string | null
            duration_s: number | null
            source_msg: string | null
        }[]
        expect(sessions).toEqual([
            {
                date: '2024-09-06',
                week: 1,
                routine: null,
                note: null,
                duration_s: null,
                source_msg: '<msg-1@mail>',
            },
        ])
        const sets = db
            .query(
                'SELECT position, weight, is_bodyweight, reps FROM sets WHERE session_id = ?1 ORDER BY position'
            )
            .all(id) as {
            position: number
            weight: number | null
            is_bodyweight: number
            reps: number
        }[]
        expect(sets).toEqual([
            { position: 1, weight: 30, is_bodyweight: 0, reps: 20 },
            { position: 2, weight: 30, is_bodyweight: 0, reps: 20 },
        ])
        db.close()
    })

    test('persists the session duration in whole seconds', () => {
        const db = freshDb()
        const id = saveSession(db, parsedSession({ durationS: 52 * 60 + 30 }), null)

        const row = db.query('SELECT duration_s FROM sessions WHERE id = ?1').get(id) as {
            duration_s: number | null
        }
        expect(row.duration_s).toBe(3150)
        db.close()
    })

    test('upserts exercises case-insensitively, keeping the first-seen name', () => {
        const db = freshDb()
        saveSession(
            db,
            parsedSession({
                exercises: [
                    {
                        name: 'DB Curl',
                        sets: [{ position: 1, weight: 15, isBodyweight: false, reps: 15 }],
                    },
                ],
            }),
            null
        )
        saveSession(
            db,
            parsedSession({
                date: '2024-09-05',
                exercises: [
                    {
                        name: 'db curl',
                        sets: [{ position: 1, weight: 20, isBodyweight: false, reps: 20 }],
                    },
                ],
            }),
            null
        )

        const exercises = db.query('SELECT name FROM exercises').all() as { name: string }[]
        expect(exercises).toEqual([{ name: 'DB Curl' }])
        const setCount = db.query('SELECT COUNT(*) AS n FROM sets').get() as { n: number }
        expect(setCount.n).toBe(2)
        db.close()
    })

    test('stores bodyweight sets with null weight and the flag set', () => {
        const db = freshDb()
        const id = saveSession(
            db,
            parsedSession({
                exercises: [
                    {
                        name: 'Leg Raises',
                        sets: [{ position: 1, weight: null, isBodyweight: true, reps: 25 }],
                    },
                ],
            }),
            null
        )

        const rows = db
            .query('SELECT weight, is_bodyweight, reps FROM sets WHERE session_id = ?1')
            .all(id) as {
            weight: number | null
            is_bodyweight: number
            reps: number
        }[]
        expect(rows).toEqual([{ weight: null, is_bodyweight: 1, reps: 25 }])
        db.close()
    })

    test('writes jogs, allowing a null distance for duration-only jogs', () => {
        const db = freshDb()
        const id = saveSession(
            db,
            parsedSession({ jogs: [{ distanceMi: null, durationS: 1500 }] }),
            null
        )

        const rows = db
            .query('SELECT distance_mi, duration_s FROM jogs WHERE session_id = ?1')
            .all(id) as {
            distance_mi: number | null
            duration_s: number
        }[]
        expect(rows).toEqual([{ distance_mi: null, duration_s: 1500 }])
        db.close()
    })
})

describe('weigh-ins', () => {
    test('saveWeighIn stores a dated weight and returns its id', () => {
        const db = freshDb()
        const id = saveWeighIn(db, '2026-10-27', 245.5)

        const row = db.query('SELECT date, weight_lb FROM weigh_ins WHERE id = ?1').get(id) as {
            date: string
            weight_lb: number
        }
        expect(row).toEqual({ date: '2026-10-27', weight_lb: 245.5 })
        db.close()
    })

    test('listWeighIns is chronological, keeping same-date insertion order', () => {
        const db = freshDb()
        saveWeighIn(db, '2026-10-20', 247.4)
        saveWeighIn(db, '2026-10-27', 245.0)
        saveWeighIn(db, '2026-10-27', 245.4)
        saveWeighIn(db, '2026-09-29', 243.7)

        expect(listWeighIns(db).map(row => [row.date, row.weightLb])).toEqual([
            ['2026-09-29', 243.7],
            ['2026-10-20', 247.4],
            ['2026-10-27', 245.0],
            ['2026-10-27', 245.4],
        ])
        db.close()
    })
})
