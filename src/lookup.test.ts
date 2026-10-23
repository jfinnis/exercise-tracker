import { describe, expect, test } from 'bun:test'
import { initSchema, openDatabase, saveSession } from './db.ts'
import { lookupSets } from './lookup.ts'
import type { ParsedJog, ParsedSession, ParsedSet } from './parser.ts'

function freshDb() {
    const db = openDatabase(':memory:')
    initSchema(db)
    return db
}

function set(
    position: number,
    weight: number | null,
    reps: number,
    isBodyweight = false
): ParsedSet {
    return { position, weight, isBodyweight, reps }
}

function session(
    date: string,
    exercises: ParsedSession['exercises'],
    jogs: ParsedJog[] = []
): ParsedSession {
    return { date, week: null, routine: null, note: null, exercises, jogs, warnings: [] }
}

function seeded() {
    const db = freshDb()
    saveSession(
        db,
        session('2026-10-21', [
            {
                name: 'BB Incline Press',
                sets: [set(1, 120, 10), set(2, 120, 10), set(3, 130, 8), set(4, 140, 8)],
            },
        ]),
        null
    )
    saveSession(
        db,
        session('2026-10-22', [
            { name: 'DB Press', sets: [set(1, 50, 12), set(2, 50, 12)] },
            { name: 'Pushup', sets: [set(1, null, 25, true)] },
        ]),
        null
    )
    saveSession(
        db,
        session('2026-10-28', [{ name: 'BB Incline Press', sets: [set(1, 122.5, 8)] }]),
        null
    )
    return db
}

function jogged() {
    const db = freshDb()
    saveSession(
        db,
        session(
            '2026-10-15',
            [{ name: 'Overhead Press', sets: [set(1, 100, 8)] }],
            [{ distanceMi: 3.1, durationS: 1664 }]
        ),
        null
    )
    saveSession(
        db,
        session(
            '2026-10-20',
            [{ name: 'Row', sets: [set(1, 60, 12)] }],
            [
                { distanceMi: 1.5, durationS: 750 },
                { distanceMi: 2, durationS: 1000 },
            ]
        ),
        null
    )
    return db
}

describe('lookupSets', () => {
    test('groups by date and exercise, ordered by date ascending', () => {
        const db = seeded()
        expect(lookupSets(db, 'press')).toEqual([
            '2026-10-21  BB Incline Press  120x10, 120x10, 130x8, 140x8',
            '2026-10-22  DB Press  50x12, 50x12',
            '2026-10-28  BB Incline Press  122.5x8',
        ])
        db.close()
    })

    test('matches case-insensitively regardless of token order', () => {
        const db = seeded()
        expect(lookupSets(db, 'incline BB')).toEqual([
            '2026-10-21  BB Incline Press  120x10, 120x10, 130x8, 140x8',
            '2026-10-28  BB Incline Press  122.5x8',
        ])
        db.close()
    })

    test('formats bodyweight sets as BWxreps', () => {
        const db = seeded()
        expect(lookupSets(db, 'pushup')).toEqual(['2026-10-22  Pushup  BWx25'])
        db.close()
    })

    test('returns no lines when nothing matches', () => {
        const db = seeded()
        expect(lookupSets(db, 'squat')).toEqual([])
        db.close()
    })

    test('matches jogs and formats distance, duration, and speed', () => {
        const db = jogged()
        expect(lookupSets(db, 'jog')).toEqual([
            '2026-10-15  Jog  3.1m 27:44 (6.7mph)',
            '2026-10-20  Jog  1.5m 12:30 (7.2mph), 2m 16:40 (7.2mph)',
        ])
        db.close()
    })

    test('the plural jogs matches too', () => {
        const db = jogged()
        expect(lookupSets(db, 'jogs')).toEqual([
            '2026-10-15  Jog  3.1m 27:44 (6.7mph)',
            '2026-10-20  Jog  1.5m 12:30 (7.2mph), 2m 16:40 (7.2mph)',
        ])
        db.close()
    })

    test('exercise queries exclude jogs', () => {
        const db = jogged()
        expect(lookupSets(db, 'press')).toEqual(['2026-10-15  Overhead Press  100x8'])
        db.close()
    })

    test('only shows speed when a jog has both distance and positive duration', () => {
        const db = freshDb()
        saveSession(
            db,
            session(
                '2026-10-25',
                [],
                [
                    { distanceMi: null, durationS: 1500 },
                    { distanceMi: 2, durationS: 0 },
                    { distanceMi: 2, durationS: 1800 },
                ]
            ),
            null
        )
        expect(lookupSets(db, 'jog')).toEqual([
            '2026-10-25  Jog  25:00, 2m 0:00, 2m 30:00 (4.0mph)',
        ])
        db.close()
    })

    test('jogs interleave with exercises, alphabetical within a date', () => {
        const db = jogged()
        expect(lookupSets(db, 'o')).toEqual([
            '2026-10-15  Jog  3.1m 27:44 (6.7mph)',
            '2026-10-15  Overhead Press  100x8',
            '2026-10-20  Jog  1.5m 12:30 (7.2mph), 2m 16:40 (7.2mph)',
            '2026-10-20  Row  60x12',
        ])
        db.close()
    })
})
