import { describe, expect, test } from 'bun:test'
import type { ParsedExercise, ParsedSession } from '../parser.ts'
import { parseWorkoutEmail } from '../parser.ts'

const SENT = new Date('2026-10-10T18:30:00Z')

/** Assert an element exists (hard fail if not) and return it without a non-null assertion. */
function defined<T>(value: T | undefined): T {
    expect(value).toBeDefined()
    return value as T
}

function firstExercise(result: ParsedSession): ParsedExercise {
    return defined(result.exercises[0])
}

function exerciseNamed(result: ParsedSession, name: string): ParsedExercise {
    return defined(result.exercises.find(e => e.name === name))
}

describe('parseWorkoutEmail — single numeric exercise', () => {
    test('parses one exercise line with numeric weight x reps sets', () => {
        const result = parseWorkoutEmail('Bench Press: 135x5, 135x5, 145x3', SENT)

        expect(result.exercises).toHaveLength(1)
        const bench = firstExercise(result)
        expect(bench.name).toBe('Bench Press')
        expect(bench.sets).toEqual([
            { position: 1, weight: 135, isBodyweight: false, reps: 5 },
            { position: 2, weight: 135, isBodyweight: false, reps: 5 },
            { position: 3, weight: 145, isBodyweight: false, reps: 3 },
        ])
        expect(result.warnings).toEqual([])
    })
})

describe('parseWorkoutEmail — weight tokens', () => {
    test('bw sets the bodyweight flag with null weight', () => {
        const result = parseWorkoutEmail('Pull Up: bwx8, bwx8', SENT)

        const pullUp = firstExercise(result)
        expect(pullUp.sets).toEqual([
            { position: 1, weight: null, isBodyweight: true, reps: 8 },
            { position: 2, weight: null, isBodyweight: true, reps: 8 },
        ])
        expect(result.warnings).toEqual([])
    })

    test('a bare weight means one rep (W === Wx1): planks as 60, 50, 40', () => {
        const result = parseWorkoutEmail('Plank: 60, 50, 40', SENT)

        const plank = firstExercise(result)
        expect(plank.sets).toEqual([
            { position: 1, weight: 60, isBodyweight: false, reps: 1 },
            { position: 2, weight: 50, isBodyweight: false, reps: 1 },
            { position: 3, weight: 40, isBodyweight: false, reps: 1 },
        ])
    })

    test('bare bw means bodyweight for one rep (bw === bwx1)', () => {
        const result = parseWorkoutEmail('Pistol Squat: bw, bw', SENT)

        const squat = firstExercise(result)
        expect(squat.sets).toEqual([
            { position: 1, weight: null, isBodyweight: true, reps: 1 },
            { position: 2, weight: null, isBodyweight: true, reps: 1 },
        ])
    })
})

describe('parseWorkoutEmail — date resolution', () => {
    test('uses the sent date when no date: line is present', () => {
        const result = parseWorkoutEmail('Bench Press: 135x5', SENT)
        expect(result.date).toBe('2026-10-10')
    })

    test('a leading date: line overrides the sent date', () => {
        const body = 'date: 2026-09-01\n\nBench Press: 135x5'
        const result = parseWorkoutEmail(body, SENT)
        expect(result.date).toBe('2026-09-01')
        // the date: line is not treated as an exercise
        expect(result.exercises).toHaveLength(1)
        expect(firstExercise(result).name).toBe('Bench Press')
    })

    test('an unparseable date: warns and falls back to the sent date', () => {
        const result = parseWorkoutEmail('date: not-a-date\n\nBench Press: 135x5', SENT)
        expect(result.date).toBe('2026-10-10')
        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain('not-a-date')
    })

    test('a date in the wrong shape (not YYYY-MM-DD) warns and falls back', () => {
        const result = parseWorkoutEmail('date: 10/10/2026\n\nBench Press: 135x5', SENT)
        expect(result.date).toBe('2026-10-10')
        expect(result.warnings).toHaveLength(1)
    })
})

describe('parseWorkoutEmail — week', () => {
    test('week defaults to null when no week: line', () => {
        const result = parseWorkoutEmail('Bench Press: 135x5', SENT)
        expect(result.week).toBeNull()
        expect(result.warnings).toEqual([])
    })

    test('a leading week: line is parsed as an integer', () => {
        const result = parseWorkoutEmail('week: 3\n\nBench Press: 135x5', SENT)
        expect(result.week).toBe(3)
        expect(result.warnings).toEqual([])
        expect(result.exercises).toHaveLength(1)
    })

    test('a week outside 1-6 is stored but soft-warns (ADR-0007)', () => {
        const result = parseWorkoutEmail('week: 9\n\nBench Press: 135x5', SENT)
        expect(result.week).toBe(9)
        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain('9')
    })

    test('a non-numeric week warns and stores null (not NaN)', () => {
        const result = parseWorkoutEmail('week: abc\n\nBench Press: 135x5', SENT)
        expect(result.week).toBeNull()
        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain('abc')
    })

    test('a non-integer week warns and stores null', () => {
        const result = parseWorkoutEmail('week: 3.5\n\nBench Press: 135x5', SENT)
        expect(result.week).toBeNull()
        expect(result.warnings).toHaveLength(1)
    })
})

describe('parseWorkoutEmail — jog', () => {
    test('parses a jog line into distance (miles) and duration (seconds)', () => {
        const result = parseWorkoutEmail('Jog: 3.1m in 28:00', SENT)

        expect(result.jogs).toEqual([{ distanceMi: 3.1, durationS: 28 * 60 }])
        // a jog is not an exercise
        expect(result.exercises).toEqual([])
        expect(result.warnings).toEqual([])
    })

    test('parses a duration-only jog (MM:SS) with null distance', () => {
        const result = parseWorkoutEmail('Jog: 25:00', SENT)

        expect(result.jogs).toEqual([{ distanceMi: null, durationS: 25 * 60 }])
        expect(result.warnings).toEqual([])
    })

    test('a minutes-shorthand jog (not a supported form) warns and is not recorded', () => {
        // Only `Nm in MM:SS` and bare `MM:SS` are supported; `25min` / `18m` are not.
        const result = parseWorkoutEmail('Jog: 25min', SENT)

        expect(result.jogs).toEqual([])
        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain('jog')
    })

    test('a jog alongside lifting lands in jogs, lifts in exercises', () => {
        const body = 'Bench Press: 135x5\nJog: 2m in 15:30'
        const result = parseWorkoutEmail(body, SENT)

        expect(result.exercises).toHaveLength(1)
        expect(result.jogs).toEqual([{ distanceMi: 2, durationS: 15 * 60 + 30 }])
    })
})

describe('parseWorkoutEmail — malformed input', () => {
    test('an unparseable set token warns instead of crashing', () => {
        const result = parseWorkoutEmail('Bench Press: 135x5, junk, 145x3', SENT)

        // the good sets still parse
        const bench = firstExercise(result)
        expect(bench.sets).toEqual([
            { position: 1, weight: 135, isBodyweight: false, reps: 5 },
            { position: 2, weight: 145, isBodyweight: false, reps: 3 },
        ])
        // and the bad token is reported
        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain('junk')
    })

    test('a line with no colon warns and is skipped', () => {
        const result = parseWorkoutEmail('this is just a note with no colon', SENT)
        expect(result.exercises).toEqual([])
        expect(result.warnings).toHaveLength(1)
    })

    test('an empty token (trailing comma) warns rather than parsing as weight 0', () => {
        const result = parseWorkoutEmail('Bench Press: 135x5,', SENT)
        expect(firstExercise(result).sets).toEqual([
            { position: 1, weight: 135, isBodyweight: false, reps: 5 },
        ])
        expect(result.warnings).toHaveLength(1)
    })

    test('a missing weight (x5) warns rather than parsing as weight 0', () => {
        const result = parseWorkoutEmail('Bench Press: x5', SENT)
        expect(result.exercises).toEqual([])
        expect(result.warnings).toHaveLength(1)
    })
})

describe('parseWorkoutEmail — tolerance and whitespace', () => {
    test('blank lines between exercises are ignored', () => {
        const body = 'Bench Press: 135x5\n\n\nSquat: 225x5\n'
        const result = parseWorkoutEmail(body, SENT)
        expect(result.exercises.map(e => e.name)).toEqual(['Bench Press', 'Squat'])
        expect(result.warnings).toEqual([])
    })

    test('extra whitespace around names, tokens, and the x is tolerated', () => {
        const result = parseWorkoutEmail('  Bench Press :  135 x 5 ,  145x3  ', SENT)
        const bench = firstExercise(result)
        expect(bench.name).toBe('Bench Press')
        expect(bench.sets).toEqual([
            { position: 1, weight: 135, isBodyweight: false, reps: 5 },
            { position: 2, weight: 145, isBodyweight: false, reps: 3 },
        ])
        expect(result.warnings).toEqual([])
    })

    test('header keys and bw are case-insensitive', () => {
        const body = 'DATE: 2026-09-01\nWEEK: 2\n\nPull Up: BWx8'
        const result = parseWorkoutEmail(body, SENT)
        expect(result.date).toBe('2026-09-01')
        expect(result.week).toBe(2)
        expect(firstExercise(result).sets[0]).toEqual({
            position: 1,
            weight: null,
            isBodyweight: true,
            reps: 8,
        })
    })
})

describe('parseWorkoutEmail — note', () => {
    test('a note: line is stored as the session note', () => {
        const result = parseWorkoutEmail('note: time constrained\nBench Press: 135x5', SENT)

        expect(result.note).toBe('time constrained')
        expect(result.warnings).toEqual([])
        expect(firstExercise(result).name).toBe('Bench Press')
    })

    test('no note line stores null without a warning', () => {
        const result = parseWorkoutEmail('Bench Press: 135x5', SENT)

        expect(result.note).toBeNull()
        expect(result.warnings).toEqual([])
    })

    test('an empty note line warns and stores null', () => {
        const result = parseWorkoutEmail('note:\nBench Press: 135x5', SENT)

        expect(result.note).toBeNull()
        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain('empty note')
    })

    test('the note header is case-insensitive and lives alongside other headers', () => {
        const body = [
            'date: 2026-10-10',
            'week: 3',
            'routine: arms b',
            'NOTE: short on time',
            '',
            'Bench Press: 135x5',
        ].join('\n')

        const result = parseWorkoutEmail(body, SENT)

        expect(result.note).toBe('short on time')
        expect(result.date).toBe('2026-10-10')
        expect(result.week).toBe(3)
        expect(result.routine).toBe('Arms B')
        expect(result.warnings).toEqual([])
    })
})

describe('parseWorkoutEmail — duration', () => {
    test('a duration: line in MM:SS is stored as whole seconds', () => {
        const result = parseWorkoutEmail('duration: 52:30\nBench Press: 135x5', SENT)

        expect(result.durationS).toBe(52 * 60 + 30)
        expect(result.warnings).toEqual([])
        expect(firstExercise(result).name).toBe('Bench Press')
    })

    test('an H:MM:SS duration supports workouts over an hour', () => {
        const result = parseWorkoutEmail('duration: 1:15:00\nBench Press: 135x5', SENT)

        expect(result.durationS).toBe(3600 + 15 * 60)
        expect(result.warnings).toEqual([])
    })

    test('minutes above 59 are allowed in the MM:SS form', () => {
        const result = parseWorkoutEmail('duration: 75:00\nBench Press: 135x5', SENT)

        expect(result.durationS).toBe(75 * 60)
        expect(result.warnings).toEqual([])
    })

    test('no duration line stores null without a warning', () => {
        const result = parseWorkoutEmail('Bench Press: 135x5', SENT)

        expect(result.durationS).toBeNull()
        expect(result.warnings).toEqual([])
    })

    test('a bare number is rejected because its unit is ambiguous', () => {
        const result = parseWorkoutEmail('duration: 52\nBench Press: 135x5', SENT)

        expect(result.durationS).toBeNull()
        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain('duration')
    })

    test('out-of-range seconds warn and store null', () => {
        const result = parseWorkoutEmail('duration: 52:99\nBench Press: 135x5', SENT)

        expect(result.durationS).toBeNull()
        expect(result.warnings).toHaveLength(1)
    })

    test('out-of-range minutes in H:MM:SS warn and store null', () => {
        const result = parseWorkoutEmail('duration: 1:75:00\nBench Press: 135x5', SENT)

        expect(result.durationS).toBeNull()
        expect(result.warnings).toHaveLength(1)
    })

    test('a zero duration warns and stores null', () => {
        const result = parseWorkoutEmail('duration: 0:00\nBench Press: 135x5', SENT)

        expect(result.durationS).toBeNull()
        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain('greater than zero')
    })

    test('the duration header is case-insensitive and lives alongside other headers', () => {
        const body = [
            'date: 2026-10-10',
            'week: 3',
            'routine: arms b',
            'DURATION: 48:05',
            'note: time constrained',
            '',
            'Bench Press: 135x5',
        ].join('\n')

        const result = parseWorkoutEmail(body, SENT)

        expect(result.durationS).toBe(48 * 60 + 5)
        expect(result.date).toBe('2026-10-10')
        expect(result.week).toBe(3)
        expect(result.routine).toBe('Arms B')
        expect(result.note).toBe('time constrained')
        expect(result.warnings).toEqual([])
    })
})

describe('parseWorkoutEmail — full realistic email', () => {
    test('parses a complete multi-line session end to end', () => {
        const body = [
            'date: 2026-10-10',
            'week: 3',
            'duration: 52:30',
            '',
            'Bench Press: 135x5, 135x5, 145x3',
            'BB Incline Press: 120x15, 130x12, 140x10',
            'Leg Press: 220x15, 220x15, 235x13, 235x13, 235x13',
            'Plank: 60, 50, 40',
            'Pull Up: bwx8, bwx8',
            '',
            'Jog: 3.1m in 28:00',
        ].join('\n')

        const result = parseWorkoutEmail(body, SENT)

        expect(result.date).toBe('2026-10-10')
        expect(result.week).toBe(3)
        expect(result.durationS).toBe(52 * 60 + 30)
        expect(result.warnings).toEqual([])
        expect(result.exercises.map(e => e.name)).toEqual([
            'Bench Press',
            'BB Incline Press',
            'Leg Press',
            'Plank',
            'Pull Up',
        ])
        expect(exerciseNamed(result, 'Leg Press').sets).toHaveLength(5)
        expect(exerciseNamed(result, 'Plank').sets).toEqual([
            { position: 1, weight: 60, isBodyweight: false, reps: 1 },
            { position: 2, weight: 50, isBodyweight: false, reps: 1 },
            { position: 3, weight: 40, isBodyweight: false, reps: 1 },
        ])
        expect(result.jogs).toEqual([{ distanceMi: 3.1, durationS: 1680 }])
    })
})

describe('parseWorkoutEmail — routine label (ADR-0008)', () => {
    test('a canonical routine name, any case, is stored canonicalized', () => {
        const result = parseWorkoutEmail('routine: legs a\nBench Press: 135x5', SENT)

        expect(result.routine).toBe('Legs A')
        expect(result.warnings).toEqual([])
        expect(firstExercise(result).name).toBe('Bench Press')
    })

    test('unknown routine names are stored as typed with a soft warning (never guessed)', () => {
        const result = parseWorkoutEmail('routine: arms a1\nBench Press: 135x5', SENT)

        expect(result.routine).toBe('arms a1')
        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain('arms a1')
        expect(result.warnings[0]).toContain('Arms A')
    })

    test('no routine line stores null without a warning', () => {
        const result = parseWorkoutEmail('Bench Press: 135x5', SENT)

        expect(result.routine).toBeNull()
        expect(result.warnings).toEqual([])
    })

    test('an empty routine line warns and stores null', () => {
        const result = parseWorkoutEmail('routine:\nBench Press: 135x5', SENT)

        expect(result.routine).toBeNull()
        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain('empty routine')
    })

    test('a routine label lives alongside date/week headers and exercises', () => {
        const body = [
            'date: 2026-10-19',
            'week: 4',
            'routine: arms a',
            '',
            'DB Row 1A: 95x12, 95x12, 95x12, 95x12',
            'BB Incline Press: 120x12, 120x12, 120x12, 120x12',
        ].join('\n')

        const result = parseWorkoutEmail(body, SENT)

        expect(result.date).toBe('2026-10-19')
        expect(result.week).toBe(4)
        expect(result.routine).toBe('Arms A')
        expect(result.warnings).toEqual([])
        expect(result.exercises).toHaveLength(2)
    })
})
