import type { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { initSchema, openDatabase } from '../db.ts'
import {
    buildSnapshot,
    formatAnchorSet,
    type SnapshotPlan,
    serializeSnapshot,
} from '../snapshot.ts'

function freshDb(): Database {
    const db = openDatabase(':memory:')
    initSchema(db)
    return db
}

function seedSession(
    db: Database,
    date: string,
    { week = null, routine = null }: { week?: number | null; routine?: string | null } = {}
): number {
    return Number(
        db
            .query('INSERT INTO sessions (date, week, routine) VALUES (?1, ?2, ?3)')
            .run(date, week, routine).lastInsertRowid
    )
}

function exerciseId(db: Database, name: string): number {
    const existing = db.query('SELECT id FROM exercises WHERE name = ?1').get(name) as {
        id: number
    } | null
    if (existing !== null) return existing.id
    return Number(db.query('INSERT INTO exercises (name) VALUES (?1)').run(name).lastInsertRowid)
}

function seedSet(
    db: Database,
    sessionId: number,
    name: string,
    set: { weight: number | null; reps: number; bodyweight?: boolean },
    position: number
): void {
    db.query(
        'INSERT INTO sets (session_id, exercise_id, position, weight, is_bodyweight, reps) VALUES (?1, ?2, ?3, ?4, ?5, ?6)'
    ).run(
        sessionId,
        exerciseId(db, name),
        position,
        set.weight,
        set.bodyweight === true ? 1 : 0,
        set.reps
    )
}

const plan: SnapshotPlan = {
    kind: 'next',
    routine: 'Arms C',
    week: 6,
    period: 'C',
    origin: 'derived',
    from: { date: '2026-11-18', routine: 'Arms D', week: 6 },
}

/** Two Arms C sessions (the older one must lose), plus a Legs A session. */
function seededDb(): Database {
    const db = freshDb()

    const older = seedSession(db, '2026-11-10', { week: 6, routine: 'Arms C' })
    seedSet(db, older, 'DB Row 2A', { weight: 50, reps: 10 }, 1)
    seedSet(db, older, 'DB Row 2A', { weight: 45, reps: 9 }, 2)
    seedSet(db, older, 'Pushup', { weight: null, reps: 10, bodyweight: true }, 3)
    seedSet(db, older, 'Plank', { weight: 60, reps: 1 }, 4)
    seedSet(db, older, 'Calf Press', { weight: 235, reps: 40 }, 5)

    const newer = seedSession(db, '2026-11-12', { week: 6, routine: 'Arms C' })
    seedSet(db, newer, 'DB Row 2A', { weight: 55, reps: 10 }, 1)
    seedSet(db, newer, 'Calf Press', { weight: 220, reps: 35 }, 2)

    const legs = seedSession(db, '2026-11-14', { week: 6, routine: 'Legs A' })
    seedSet(db, legs, 'Leg Press', { weight: 235, reps: 10 }, 1)
    seedSet(db, legs, 'Leg Press', { weight: null, reps: 10 }, 2)

    // Weighted exercise with an unusable row and nothing else.
    const mystery = seedSession(db, '2026-11-13', { week: 6, routine: 'Legs A' })
    seedSet(db, mystery, 'Mystery Machine', { weight: null, reps: 10 }, 1)

    return db
}

describe('buildSnapshot', () => {
    test('carries the derived position, including how it was derived', () => {
        const snapshot = buildSnapshot(seededDb(), plan, '2026-11-19T09:00:00.000Z')
        expect(snapshot.generatedAt).toBe('2026-11-19T09:00:00.000Z')
        expect(snapshot.derived).toEqual({
            routine: 'Arms C',
            week: 6,
            period: 'C',
            origin: 'derived',
            from: { date: '2026-11-18', routine: 'Arms D', week: 6 },
        })
    })

    test('carries the whole Program, rep ranges included', () => {
        const snapshot = buildSnapshot(seededDb(), plan, '2026-11-19T09:00:00.000Z')
        expect(snapshot.program).toHaveLength(6)
        const armsC = snapshot.program.find(routine => routine.name === 'Arms C')
        expect(armsC?.periodGroups.C[0]?.repsMin).toBe(8)
        expect(armsC?.periodGroups.C[0]?.reps).toBe(10)
        expect(armsC?.periodGroups.A[0]?.repsMin).toBe(13)
    })

    test('catalogues every exercise with its load kind and increment', () => {
        const snapshot = buildSnapshot(seededDb(), plan, '2026-11-19T09:00:00.000Z')
        const byName = new Map(snapshot.catalog.map(entry => [entry.name, entry]))
        expect(byName.get('Pushup')).toEqual({
            name: 'Pushup',
            loadKind: 'bodyweight',
            equipment: { bands: [{ step: 5 }] },
        })
        expect(byName.get('Plank')).toEqual({
            name: 'Plank',
            loadKind: 'hold',
            equipment: { bands: [{ step: 5 }] },
        })
        expect(byName.get('Leg Press')).toEqual({
            name: 'Leg Press',
            loadKind: 'weighted',
            equipment: { min: 25, max: 295, bands: [{ step: 15 }] },
        })
        expect(byName.get('DB Row 2A')?.equipment).toEqual({ bands: [{ step: 5 }] })
    })

    test('anchors from the most recent Session containing the exercise, not the routine', () => {
        const snapshot = buildSnapshot(seededDb(), plan, '2026-11-19T09:00:00.000Z')
        expect(snapshot.anchors['db row 2a']).toEqual({
            date: '2026-11-12',
            routine: 'Arms C',
            sets: ['55x10'],
        })
        // Leg Press lives in Legs A, a different Routine than the derived one.
        expect(snapshot.anchors['leg press']).toEqual({
            date: '2026-11-14',
            routine: 'Legs A',
            sets: ['235x10'],
        })
    })

    test('writes bodyweight and hold tokens in capture grammar', () => {
        const snapshot = buildSnapshot(seededDb(), plan, '2026-11-19T09:00:00.000Z')
        expect(snapshot.anchors.pushup?.sets).toEqual(['bwx10'])
        expect(snapshot.anchors.plank?.sets).toEqual(['60'])
        expect(snapshot.anchors['calf press']?.sets).toEqual(['220x35'])
    })

    test('omits exercises with no usable sets instead of inventing anchors', () => {
        const snapshot = buildSnapshot(seededDb(), plan, '2026-11-19T09:00:00.000Z')
        expect(snapshot.anchors['mystery machine']).toBeUndefined()
        expect(snapshot.catalog.some(entry => entry.name === 'Mystery Machine')).toBe(true)
    })

    test('includes the most recent jog when present, and null when none exist', () => {
        const db = seededDb()
        expect(buildSnapshot(db, plan, '2026-11-19T09:00:00.000Z').lastJog).toBeNull()

        const olderJog = seedSession(db, '2026-11-11')
        db.query('INSERT INTO jogs (session_id, distance_mi, duration_s) VALUES (?1, ?2, ?3)').run(
            olderJog,
            2.5,
            1320
        )
        const newerJog = seedSession(db, '2026-11-17')
        db.query('INSERT INTO jogs (session_id, distance_mi, duration_s) VALUES (?1, ?2, ?3)').run(
            newerJog,
            3.1,
            1664
        )

        expect(buildSnapshot(db, plan, '2026-11-19T09:00:00.000Z').lastJog).toEqual({
            date: '2026-11-17',
            distanceMi: 3.1,
            durationS: 1664,
        })
    })

    test('serializes to stable, trailing-newline JSON', () => {
        const snapshot = buildSnapshot(seededDb(), plan, '2026-11-19T09:00:00.000Z')
        const text = serializeSnapshot(snapshot)
        expect(text.endsWith('\n')).toBe(true)
        expect(JSON.parse(text)).toEqual(snapshot)
    })
})

describe('formatAnchorSet', () => {
    test('hold: bare seconds, even with a single rep', () => {
        expect(formatAnchorSet({ weight: 60, isBodyweight: 0, reps: 1 }, 'hold')).toBe('60')
        expect(formatAnchorSet({ weight: null, isBodyweight: 0, reps: 1 }, 'hold')).toBeNull()
    })

    test('bodyweight: bw with a rep count, bw alone for one rep', () => {
        expect(formatAnchorSet({ weight: null, isBodyweight: 1, reps: 10 }, 'bodyweight')).toBe(
            'bwx10'
        )
        expect(formatAnchorSet({ weight: null, isBodyweight: 1, reps: 1 }, 'bodyweight')).toBe('bw')
    })

    test('weighted: weight x reps, and a bodyweight row inside a weighted exercise', () => {
        expect(formatAnchorSet({ weight: 135.5, isBodyweight: 0, reps: 8 }, 'weighted')).toBe(
            '135.5x8'
        )
        expect(formatAnchorSet({ weight: null, isBodyweight: 1, reps: 6 }, 'weighted')).toBe('bwx6')
        expect(formatAnchorSet({ weight: null, isBodyweight: 0, reps: 6 }, 'weighted')).toBeNull()
    })
})
