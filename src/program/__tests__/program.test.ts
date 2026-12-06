import { describe, expect, test } from 'bun:test'
import { type Period, PROGRAM, periodForWeek, ROUTINE_ROTATION, routineByName } from '../program.ts'

/** Every group across every Routine for one Period. */
function groupsFor(period: Period) {
    return PROGRAM.flatMap(routine => routine.periodGroups[period])
}

describe('rep ranges per Period (ADR-0014)', () => {
    test('Period A prescribes 3 sets of 13–15 with 60s/90s rests', () => {
        for (const group of groupsFor('A')) {
            expect(group.sets).toBe(3)
            expect(group.repsMin).toBe(13)
            expect(group.reps).toBe(15)
            expect(group.restBetweenExercises).toBe(60)
            expect(group.restBetweenRounds).toBe(90)
        }
    })

    test('Period B prescribes 4 sets of 10–12, back-to-back in the pair', () => {
        for (const group of groupsFor('B')) {
            expect(group.sets).toBe(4)
            expect(group.repsMin).toBe(10)
            expect(group.reps).toBe(12)
            expect(group.restBetweenExercises).toBe(0)
            expect(group.restBetweenRounds).toBe(60)
        }
    })

    test('Period C prescribes 5 sets of 8–10 in merged 4-exercise blocks', () => {
        for (const group of groupsFor('C')) {
            expect(group.sets).toBe(5)
            expect(group.repsMin).toBe(8)
            expect(group.reps).toBe(10)
            expect(group.restBetweenExercises).toBe(0)
            expect(group.restBetweenRounds).toBe(60)
        }
    })

    test('reps is the top of the range everywhere', () => {
        for (const period of ['A', 'B', 'C'] as const) {
            for (const group of groupsFor(period)) {
                expect(group.repsMin).toBeLessThan(group.reps)
            }
        }
    })
})

describe('Program shape', () => {
    test('has exactly the six Routines in rotation order', () => {
        expect(PROGRAM.map(routine => routine.name)).toEqual([...ROUTINE_ROTATION])
    })

    test('every group names at least two exercises and prescribes a positive volume', () => {
        for (const routine of PROGRAM) {
            for (const period of ['A', 'B', 'C'] as const) {
                const groups = routine.periodGroups[period]
                expect(groups.length).toBeGreaterThan(0)
                for (const group of groups) {
                    expect(group.exercises.length).toBeGreaterThanOrEqual(2)
                    expect(group.sets).toBeGreaterThan(0)
                }
            }
        }
    })

    test('Period C merges the typed pairs into two blocks of four', () => {
        const legsA = PROGRAM.find(routine => routine.name === 'Legs A')
        if (legsA === undefined) throw new Error('Legs A missing from the Program')
        expect(legsA.periodGroups.C.map(group => group.exercises.length)).toEqual([4, 4])
        expect(legsA.periodGroups.A.map(group => group.exercises.length)).toEqual([2, 2, 2, 2])
    })
})

describe('periodForWeek', () => {
    test('maps weeks to Periods and rejects the break-in', () => {
        expect(periodForWeek(1)).toBe('A')
        expect(periodForWeek(2)).toBe('A')
        expect(periodForWeek(3)).toBe('B')
        expect(periodForWeek(4)).toBe('B')
        expect(periodForWeek(5)).toBe('C')
        expect(periodForWeek(6)).toBe('C')
        expect(periodForWeek(7)).toBeNull()
        expect(periodForWeek(0)).toBeNull()
    })
})

describe('routineByName', () => {
    test('canonicalizes case and whitespace, rejects unknown names', () => {
        expect(routineByName('  arms a ')).toBe('Arms A')
        expect(routineByName('LEGS B')).toBe('Legs B')
        expect(routineByName('Arm Day')).toBeNull()
    })
})
