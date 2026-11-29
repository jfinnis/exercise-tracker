import type { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { runNext } from '../cli.ts'
import { initSchema, openDatabase } from '../db.ts'
import type { NextResult } from '../next.ts'
import { formatNext, nextWorkout } from '../next.ts'

function freshDb(): Database {
    const db = openDatabase(':memory:')
    initSchema(db)
    return db
}

/** Insert a sessions row directly: `next` reads only date/week/routine. */
function seed(
    db: Database,
    date: string,
    { week = null, routine = null }: { week?: number | null; routine?: string | null } = {}
): void {
    db.query('INSERT INTO sessions (date, week, routine) VALUES (?1, ?2, ?3)').run(
        date,
        week,
        routine
    )
}

/** Narrow to the 'next' result or fail the test loudly. */
function asNext(result: NextResult): Extract<NextResult, { kind: 'next' }> {
    if (result.kind !== 'next') {
        throw new Error(`expected kind 'next', got ${JSON.stringify(result, null, 2)}`)
    }
    return result
}

/** Route stdout into an array so hint assertions don't pollute the test output. */
function captureStdout(): { out: () => string; restore: () => void } {
    const out: string[] = []
    const stdoutWrite = process.stdout.write.bind(process.stdout)
    process.stdout.write = ((chunk: Uint8Array | string) => {
        out.push(chunk.toString())
        return true
    }) as typeof process.stdout.write
    return {
        out: () => out.join(''),
        restore() {
            process.stdout.write = stdoutWrite
        },
    }
}

describe('nextWorkout — the validation anchor', () => {
    test('history through 2026-10-20 derives Week 4 · Period B · next: Legs A', () => {
        const db = freshDb()
        seed(db, '2026-10-19', { week: 4, routine: 'Arms A' })
        seed(db, '2026-10-20', { week: 4, routine: 'Arms B' })
        // 2026-10-21 is a jog-only session: routine NULL, invisible to next.
        seed(db, '2026-10-21')

        const result = asNext(nextWorkout(db))
        expect(result.routine).toBe('Legs A')
        expect(result.week).toBe(4)
        expect(result.period).toBe('B')
        expect(result.origin).toBe('derived')
        expect(result.from).toEqual({ date: '2026-10-20', routine: 'Arms B', week: 4 })

        const text = formatNext(result)
        expect(text).toContain('Week 4 · Period B · next: Legs A')
        expect(text).toContain('assumed from last: 2026-10-20 Arms B (week 4)')
        expect(text.split('\n')).toContain('Legs A')
        expect(text).toContain('4x12')
        expect(text).toContain('no rest between exercises, rest 60s between rounds')
        db.close()
    })

    test('a labeled session stored with a lowercase routine still matches the rotation', () => {
        const db = freshDb()
        seed(db, '2026-10-20', { week: 4, routine: 'legs b' })

        const result = asNext(nextWorkout(db))
        expect(result.routine).toBe('Arms A')
        expect(result.week).toBe(5)
        expect(result.period).toBe('C')
        db.close()
    })

    test('a stored routine outside the Program asks for a manual row fix (no guess)', () => {
        const db = freshDb()
        seed(db, '2026-10-20', { week: 4, routine: 'arms a1' })

        const result = nextWorkout(db)
        expect(result.kind).toBe('stored-unknown')
        const text = formatNext(result)
        expect(text).toContain('arms a1')
        expect(text).toContain('UPDATE sessions')
        db.close()
    })
})

describe('nextWorkout — week resolution', () => {
    test('the labeled session has no week: the nearest 1-6 week label supplies the Period', () => {
        const db = freshDb()
        seed(db, '2026-10-01', { week: 3 })
        seed(db, '2026-10-03', { routine: 'Arms C' })

        const result = asNext(nextWorkout(db))
        expect(result.routine).toBe('Arms D')
        expect(result.week).toBe(3)
        expect(result.period).toBe('B')
        expect(result.from).toEqual({ date: '2026-10-03', routine: 'Arms C', week: null })
        db.close()
    })

    test('no week label 1-6 anywhere: ask for --week, successor still named', () => {
        const db = freshDb()
        seed(db, '2026-10-20', { routine: 'Arms B' })

        const result = nextWorkout(db)
        expect(result.kind).toBe('ask-week')
        if (result.kind !== 'ask-week') throw new Error('expected ask-week')
        expect(result.successor).toBe('Legs A')
        expect(result.lastDate).toBe('2026-10-20')
        expect(formatNext(result)).toContain('--week')
        db.close()
    })

    test('a week label out of 1-6 (the 2024 break-in taper) never resolves a Period', () => {
        const db = freshDb()
        seed(db, '2024-11-01', { week: 11 })
        seed(db, '2026-10-20', { routine: 'Arms B' })

        expect(nextWorkout(db).kind).toBe('ask-week')
        db.close()
    })

    test('an out-of-range week on the labeled session itself is ignored', () => {
        const db = freshDb()
        seed(db, '2026-10-20', { week: 9, routine: 'Arms B' })

        expect(nextWorkout(db).kind).toBe('ask-week')
        db.close()
    })
})

describe('nextWorkout — rotation wraps', () => {
    test('Legs B wraps to the following week, Arms A', () => {
        const db = freshDb()
        seed(db, '2026-10-18', { week: 4, routine: 'Legs B' })

        const result = asNext(nextWorkout(db))
        expect(result.routine).toBe('Arms A')
        expect(result.week).toBe(5)
        expect(result.period).toBe('C')
        db.close()
    })

    test('week 6 wraps back to week 1 (Period A again)', () => {
        const db = freshDb()
        seed(db, '2025-12-01', { week: 6, routine: 'Legs B' })

        const result = asNext(nextWorkout(db))
        expect(result.routine).toBe('Arms A')
        expect(result.week).toBe(1)
        expect(result.period).toBe('A')
        db.close()
    })
})

describe('nextWorkout — overrides', () => {
    test('a fresh database with only --week starts the Program at Arms A', () => {
        const db = freshDb()
        seed(db, '2026-10-21') // jog-only

        const result = asNext(nextWorkout(db, { week: 2 }))
        expect(result.routine).toBe('Arms A')
        expect(result.week).toBe(2)
        expect(result.period).toBe('A')
        expect(result.origin).toBe('forced')
        db.close()
    })

    test('--week pins the Period while the successor comes from history', () => {
        const db = freshDb()
        seed(db, '2026-10-18', { week: 2, routine: 'Legs B' })

        const result = asNext(nextWorkout(db, { week: 5 }))
        expect(result.routine).toBe('Arms A')
        expect(result.week).toBe(5)
        expect(result.period).toBe('C')
        expect(result.from).toEqual({ date: '2026-10-18', routine: 'Legs B', week: 2 })
        db.close()
    })

    test('--routine prints one routine outright (peek), Period from --week', () => {
        const db = freshDb()
        seed(db, '2026-10-20', { week: 4, routine: 'Arms B' })

        const result = asNext(nextWorkout(db, { routine: 'Legs A', week: 5 }))
        expect(result.routine).toBe('Legs A')
        expect(result.week).toBe(5)
        expect(result.period).toBe('C')
        expect(result.origin).toBe('forced')

        const text = formatNext(result)
        expect(text.split('\n')).toContain('Legs A')
        expect(text).toContain('5x10')
        expect(text).toContain('Block 1 — 4 exercises — 5x10')
        expect(text).toContain('Block 2 — 4 exercises — 5x10')
        db.close()
    })
})

describe('nextWorkout — overview fallback', () => {
    test('no labeled sessions at all: describe the Program instead of guessing', () => {
        const db = freshDb()
        seed(db, '2026-10-21') // jog-only
        seed(db, '2026-10-15') // jog+abs

        const text = formatNext(nextWorkout(db))
        expect(text).toContain('No labeled routine sessions')
        expect(text).toContain('Arms A → Arms B → Legs A → Arms C → Arms D → Legs B')
        expect(text).toContain('routine: <name>')
        db.close()
    })

    test('formatting of a Period C prescription shows merged quads and back-to-back rest', () => {
        const db = freshDb()
        seed(db, '2026-10-18', { week: 4, routine: 'Legs B' })

        // Quads: exercises 1-4 in one block, 5-8 in the second, from the typed pair order.
        const text = formatNext(asNext(nextWorkout(db)))
        expect(text).toContain(
            'Block 1 — 4 exercises — 5x10 — no rest between exercises, rest 60s between rounds'
        )
        expect(text).toContain('Block 2 — 4 exercises — 5x10')
        db.close()
    })
})

describe('runNext — draft hint', () => {
    test('prints the --draft hint when a next workout is derivable', () => {
        const db = freshDb()
        seed(db, '2026-10-20', { week: 4, routine: 'Arms B' })
        const captured = captureStdout()
        try {
            expect(runNext(db, [])).toBe(0)
            expect(captured.out()).toContain('Run `bun next --draft`')
        } finally {
            captured.restore()
            db.close()
        }
    })

    test('omits the --draft hint when the result is not draftable', () => {
        const db = freshDb()
        // No labeled sessions: the overview cannot be drafted.
        const captured = captureStdout()
        try {
            expect(runNext(db, [])).toBe(0)
            expect(captured.out()).not.toContain('--draft')
        } finally {
            captured.restore()
            db.close()
        }
    })
})

describe('runNext — flag validation (cli seam)', () => {
    test('--routine without --week exits 1', () => {
        const db = freshDb()
        expect(runNext(db, ['--routine', 'legs a'])).toBe(1)
        db.close()
    })

    test('--routine outside the Program exits 1', () => {
        const db = freshDb()
        expect(runNext(db, ['--routine', 'arms a1', '--week', '3'])).toBe(1)
        db.close()
    })

    test('--week outside 1-6 exits 1', () => {
        const db = freshDb()
        expect(runNext(db, ['--week', '9'])).toBe(1)
        db.close()
    })

    test('unknown options exit 1', () => {
        const db = freshDb()
        expect(runNext(db, ['--bogus'])).toBe(1)
        db.close()
    })

    test('the sync path rejects --draft (cli routes it to the async draft path)', () => {
        const db = freshDb()
        expect(runNext(db, ['--draft'])).toBe(1)
        db.close()
    })
})
