import { describe, expect, test } from 'bun:test'
import {
    type Period,
    PROGRAM,
    periodForWeek,
    ROUTINE_ROTATION,
    type RoutineName,
    routineByName,
} from '../program.ts'

/** Every group across every Routine for one Period. */
function groupsFor(period: Period) {
    return PROGRAM.flatMap(routine => routine.periodGroups[period])
}

/** Every superset group (2+ exercises) across every Routine for one Period. */
function supersetGroupsFor(period: Period) {
    return groupsFor(period).filter(group => group.exercises.length >= 2)
}

describe('rep ranges per Period (ADR-0014)', () => {
    test('Period A prescribes 3 sets of 13–15 with 60s/90s rests', () => {
        for (const group of supersetGroupsFor('A')) {
            expect(group.sets).toBe(3)
            expect(group.repsMin).toBe(13)
            expect(group.reps).toBe(15)
            expect(group.restBetweenExercises).toBe(60)
            expect(group.restBetweenRounds).toBe(90)
        }
    })

    test('Period B prescribes 4 sets of 10–12, back-to-back in the pair', () => {
        for (const group of supersetGroupsFor('B')) {
            expect(group.sets).toBe(4)
            expect(group.repsMin).toBe(10)
            expect(group.reps).toBe(12)
            expect(group.restBetweenExercises).toBe(0)
            expect(group.restBetweenRounds).toBe(60)
        }
    })

    test('Period C prescribes 5 sets of 8–10 in merged back-to-back blocks', () => {
        for (const group of supersetGroupsFor('C')) {
            expect(group.sets).toBe(5)
            expect(group.repsMin).toBe(8)
            expect(group.reps).toBe(10)
            expect(group.restBetweenExercises).toBe(0)
            expect(group.restBetweenRounds).toBe(60)
        }
    })

    test('solo ab blocks follow the Period sets and rest like every other group', () => {
        const expectedSets = { A: 3, B: 4, C: 5 } as const
        const expectedRest = { A: 90, B: 60, C: 60 } as const
        for (const period of ['A', 'B', 'C'] as const) {
            const solos = groupsFor(period).filter(group => group.exercises.length === 1)
            expect(solos.map(group => group.exercises)).toEqual([
                ['Side Plank'],
                ['Hanging Leg Raise'],
            ])
            for (const group of solos) {
                expect(group.sets).toBe(expectedSets[period])
                expect(group.restBetweenRounds).toBe(expectedRest[period])
            }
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

    test('every group names at least one exercise and prescribes a positive volume', () => {
        for (const routine of PROGRAM) {
            for (const period of ['A', 'B', 'C'] as const) {
                const groups = routine.periodGroups[period]
                expect(groups.length).toBeGreaterThan(0)
                for (const group of groups) {
                    expect(group.exercises.length).toBeGreaterThanOrEqual(1)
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

describe('ab work placement', () => {
    const abExercises = new Set(['Ab Rollout', 'Side Plank', 'Hanging Leg Raise'])

    function routineNamed(name: RoutineName) {
        const routine = PROGRAM.find(candidate => candidate.name === name)
        if (routine === undefined) throw new Error(`${name} missing from the Program`)
        return routine
    }

    test('Arms B: Ab Rollout inside block 1 and Side Plank as a solo fifth block', () => {
        expect(routineNamed('Arms B').periodGroups.A.map(group => group.exercises)).toEqual([
            ['Cable Curl', 'Ab Rollout', 'DB Lying Ext'],
            ['Conc Curl', 'Tricep Kickback'],
            ['BB Reverse Curl', 'Tricep Dip'],
            ['DB Shoulder Press', 'DB Upright Row'],
            ['Side Plank'],
        ])
    })

    test('Arms D: Ab Rollout inside block 1 and Hanging Leg Raise as a solo fifth block', () => {
        expect(routineNamed('Arms D').periodGroups.A.map(group => group.exercises)).toEqual([
            ['DB Incline Curl', 'Ab Rollout', 'Tricep Pushdown'],
            ['Hammer Curl', 'DB Ohd Ext'],
            ['Preacher Curl', 'DB CG Press'],
            ['Military Press', 'Front2Lat Raise'],
            ['Hanging Leg Raise'],
        ])
    })

    test('Period C merges the supersets but keeps solo ab blocks standalone', () => {
        expect(routineNamed('Arms B').periodGroups.C.map(group => group.exercises)).toEqual([
            ['Cable Curl', 'Ab Rollout', 'DB Lying Ext', 'Conc Curl', 'Tricep Kickback'],
            ['BB Reverse Curl', 'Tricep Dip', 'DB Shoulder Press', 'DB Upright Row'],
            ['Side Plank'],
        ])
        expect(routineNamed('Arms D').periodGroups.C.map(group => group.exercises)).toEqual([
            ['DB Incline Curl', 'Ab Rollout', 'Tricep Pushdown', 'Hammer Curl', 'DB Ohd Ext'],
            ['Preacher Curl', 'DB CG Press', 'Military Press', 'Front2Lat Raise'],
            ['Hanging Leg Raise'],
        ])
    })

    test('only Arms B and Arms D contain ab work', () => {
        for (const routine of PROGRAM) {
            if (routine.name === 'Arms B' || routine.name === 'Arms D') continue
            for (const period of ['A', 'B', 'C'] as const) {
                for (const group of routine.periodGroups[period]) {
                    expect(group.exercises.some(exercise => abExercises.has(exercise))).toBe(false)
                }
            }
        }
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
