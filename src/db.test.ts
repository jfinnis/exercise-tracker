import { describe, expect, test } from 'bun:test'
import { initSchema, openDatabase } from './db.ts'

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
    test('creates the four tables from the spec', () => {
        const db = freshDb()
        const names = tableNames(db)
        expect(names.has('sessions')).toBe(true)
        expect(names.has('exercises')).toBe(true)
        expect(names.has('sets')).toBe(true)
        expect(names.has('jogs')).toBe(true)
        db.close()
    })
})

describe('initSchema — sessions columns', () => {
    test('has id, date, week, note, source_msg with the right nullability', () => {
        const db = freshDb()
        const cols = columns(db, 'sessions')
        expect([...cols.keys()].sort()).toEqual(['date', 'id', 'note', 'source_msg', 'week'])
        expect(cols.get('date')?.notnull).toBe(1)
        expect(cols.get('week')?.notnull).toBe(0)
        expect(cols.get('note')?.notnull).toBe(0)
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
})
