import { describe, expect, test } from 'bun:test'
import { initSchema, openDatabase, saveSession } from './db.ts'
import { lookupSets } from './lookup.ts'
import type { ParsedSession, ParsedSet } from './parser.ts'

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

function session(date: string, exercises: ParsedSession['exercises']): ParsedSession {
    return { date, week: null, note: null, exercises, jogs: [], warnings: [] }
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
})
