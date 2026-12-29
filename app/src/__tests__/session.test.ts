import { describe, expect, test } from 'bun:test'
import { PROGRAM, type Routine } from '../../../src/program/program.ts'
import type { SnapshotAnchor } from '../../../src/snapshot.ts'
import {
    buildQueue,
    cancelHoldTimer,
    completedJogs,
    confirm,
    currentStep,
    editCompleted,
    editCompletedJog,
    finish,
    holdTimerFor,
    insertAdhocExercise,
    isJogStep,
    moveBlock,
    normalizeBlockOrder,
    prescriptionFor,
    remainingBlocks,
    reorderRemainingBlocks,
    resume,
    type SessionState,
    setJogInputs,
    setReps,
    setWeight,
    skipExercise,
    startHoldTimer,
    startJogSession,
    startSession,
    stepRepsBy,
    stepWeightBy,
    stopHoldTimer,
    substituteExercise,
    tick,
    togglePause,
    undoLastSet,
} from '../session.ts'

function routineNamed(name: string): Routine {
    const routine = PROGRAM.find(candidate => candidate.name === name)
    if (routine === undefined) throw new Error(`missing Routine ${name}`)
    return routine
}

/** A one-block Routine in Period C shape, for tests that don't need the Program. */
function synthetic(exercises: string[], sets = 2): Routine {
    return {
        name: 'Test Routine',
        periodGroups: {
            A: [],
            B: [],
            C: [
                {
                    exercises,
                    sets,
                    repsMin: 8,
                    reps: 10,
                    restBetweenExercises: 0,
                    restBetweenRounds: 60,
                },
            ],
        },
    }
}

function anchor(sets: string[], date = '2026-11-16'): SnapshotAnchor {
    return { date, routine: 'Legs A', sets }
}

function blockOneAnchors(): Record<string, SnapshotAnchor> {
    return {
        'bb squat': anchor(['150x10', '150x10']),
        'db lying leg curl': anchor(['50x10']),
        'db lunge': anchor(['40x10']),
        rdl: anchor(['50x10']),
    }
}

describe('buildQueue', () => {
    test('Period C walks the merged 4-exercise circuit, 5 rounds, 60s between rounds', () => {
        const queue = buildQueue(routineNamed('Legs A'), 'C')
        expect(queue).toHaveLength(40)
        expect(queue[0]).toMatchObject({
            block: 1,
            exercise: 'BB Squat',
            setNum: 1,
            totalSets: 5,
            repsMin: 8,
            repsMax: 10,
            restAfter: 0,
        })
        // Last station of the round carries the round rest.
        expect(queue[3]).toMatchObject({ exercise: 'RDL', restAfter: 60 })
        // Round 2 begins with the first station.
        expect(queue[4]).toMatchObject({ exercise: 'BB Squat', setNum: 2, restAfter: 0 })
        // The second block starts after the first block's final round rest.
        expect(queue[20]).toMatchObject({ block: 2, exercise: 'Leg Press', setNum: 1 })
        expect(queue[39]).toMatchObject({ exercise: 'Calf Press', setNum: 5, restAfter: 60 })
    })

    test('Period A rests after both exercises of a pair', () => {
        const queue = buildQueue(routineNamed('Legs A'), 'A')
        expect(queue).toHaveLength(24)
        expect(queue[0]).toMatchObject({
            exercise: 'BB Squat',
            repsMin: 13,
            repsMax: 15,
            restAfter: 60,
        })
        expect(queue[1]).toMatchObject({ exercise: 'DB Lying Leg Curl', restAfter: 90 })
        expect(queue[2]).toMatchObject({ exercise: 'BB Squat', setNum: 2 })
    })

    test('prescription string matches the draft subject volume', () => {
        expect(prescriptionFor(routineNamed('Arms C'), 'C')).toBe('5x10')
        expect(prescriptionFor(routineNamed('Arms C'), 'A')).toBe('3x15')
    })

    test('a block order changes which block runs first, keeping each block intact', () => {
        // Legs A Period A: 1 = BB Squat + DB Lying Leg Curl, 2 = DB Lunge + RDL,
        // 3 = Leg Press + Stand Leg Curl, 4 = DB Calf Raise 1L + Calf Press.
        const queue = buildQueue(routineNamed('Legs A'), 'A', [3, 0, 2, 1])
        expect(queue).toHaveLength(24)

        expect(queue[0]).toMatchObject({ block: 1, exercise: 'DB Calf Raise 1L', setNum: 1 })
        expect(queue[1]).toMatchObject({ block: 1, exercise: 'Calf Press' })
        expect(queue[6]).toMatchObject({ block: 2, exercise: 'BB Squat', setNum: 1 })
        expect(queue[7]).toMatchObject({ block: 2, exercise: 'DB Lying Leg Curl' })
        expect(queue[12]).toMatchObject({ block: 3, exercise: 'Leg Press' })
        expect(queue[18]).toMatchObject({ block: 4, exercise: 'DB Lunge' })
    })

    test('startSession uses the chosen block order', () => {
        const state = startSession({
            routine: routineNamed('Legs A'),
            week: 6,
            period: 'C',
            anchors: {},
            blockOrder: [1, 0],
        })
        expect(state.queue[0]).toMatchObject({ block: 1, exercise: 'Leg Press' })
        expect(state.queue[20]).toMatchObject({ block: 2, exercise: 'BB Squat' })
    })

    test('an invalid block order falls back to Program order', () => {
        expect(normalizeBlockOrder(3, [2, 0, 1])).toEqual([2, 0, 1])
        expect(normalizeBlockOrder(3, undefined)).toEqual([0, 1, 2])
        expect(normalizeBlockOrder(3, [0, 0, 2])).toEqual([0, 1, 2])
        expect(normalizeBlockOrder(3, [0, 1])).toEqual([0, 1, 2])
        expect(normalizeBlockOrder(3, [0, 1, 3])).toEqual([0, 1, 2])
    })
})

describe('moveBlock', () => {
    test('inserts before or after the target depending on the drop side', () => {
        expect(moveBlock([0, 1, 2, 3], 0, 2, false)).toEqual([1, 0, 2, 3])
        expect(moveBlock([0, 1, 2, 3], 0, 2, true)).toEqual([1, 2, 0, 3])
        expect(moveBlock([0, 1, 2, 3], 3, 1, false)).toEqual([0, 3, 1, 2])
        expect(moveBlock([0, 1, 2, 3], 3, 1, true)).toEqual([0, 1, 3, 2])
    })

    test('moving onto itself or out of range leaves the order alone', () => {
        expect(moveBlock([0, 1, 2], 1, 1, true)).toEqual([0, 1, 2])
        expect(moveBlock([0, 1, 2], -1, 1, false)).toEqual([0, 1, 2])
        expect(moveBlock([0, 1, 2], 0, 3, false)).toEqual([0, 1, 2])
    })
})

describe('prefill', () => {
    test('the first set anchors to the previous Session containing the exercise', () => {
        const state = startSession({
            routine: routineNamed('Legs A'),
            week: 6,
            period: 'C',
            anchors: blockOneAnchors(),
        })
        expect(state.weight).toBe(150)
        expect(state.reps).toBe(10)
        expect(state.dropNotice).toBeNull()
    })

    test('with no anchor, the weight stays empty and confirm is refused', () => {
        const state = startSession({
            routine: routineNamed('Legs A'),
            week: 6,
            period: 'C',
            anchors: {},
        })
        expect(state.weight).toBeNull()
        expect(confirm(state).completed).toHaveLength(0)
    })

    test('later sets chain from the prior set of the same exercise', () => {
        let state = startSession({
            routine: routineNamed('Legs A'),
            week: 6,
            period: 'C',
            anchors: blockOneAnchors(),
        })
        for (let i = 0; i < 4; i++) state = confirm(state)
        expect(currentStep(state)).toMatchObject({ exercise: 'BB Squat', setNum: 2 })
        expect(state.weight).toBe(150)
        expect(state.reps).toBe(10)
    })

    test('a set below the range drops one equipment step', () => {
        let state = startSession({
            routine: routineNamed('Legs A'),
            week: 6,
            period: 'C',
            anchors: blockOneAnchors(),
        })
        state = setReps(state, 7)
        for (let i = 0; i < 4; i++) state = confirm(state)
        expect(state.weight).toBe(145)
        expect(state.dropNotice).toContain('Prior set 7 reps')
        expect(state.dropNotice).toContain('5 lb')
    })

    test('drops cascade while the reps stay short', () => {
        let state = startSession({
            routine: routineNamed('Legs A'),
            week: 6,
            period: 'C',
            anchors: blockOneAnchors(),
        })
        state = setReps(state, 7)
        for (let i = 0; i < 4; i++) state = confirm(state)
        expect(state.weight).toBe(145)
        // Short again on the next squat round: the drop repeats.
        state = setReps(state, 7)
        for (let i = 0; i < 4; i++) state = confirm(state)
        expect(currentStep(state)).toMatchObject({ exercise: 'BB Squat', setNum: 3 })
        expect(state.weight).toBe(140)
    })

    test('reps inside or above the range hold the weight', () => {
        let state = startSession({
            routine: routineNamed('Legs A'),
            week: 6,
            period: 'C',
            anchors: blockOneAnchors(),
        })
        state = setReps(state, 12)
        for (let i = 0; i < 4; i++) state = confirm(state)
        expect(state.weight).toBe(150)
        expect(state.dropNotice).toBeNull()
    })

    test('bodyweight exercises carry no weight and prefill the target reps', () => {
        const state = startSession({
            routine: synthetic(['Pushup', 'Plank']),
            week: 6,
            period: 'C',
            anchors: {},
        })
        expect(state.weight).toBeNull()
        expect(state.reps).toBe(10)
    })

    test('holds start with an idle stopwatch and are a single rep', () => {
        let state = startSession({
            routine: synthetic(['Pushup', 'Plank']),
            week: 6,
            period: 'C',
            anchors: { plank: anchor(['60', '50']) },
        })
        state = confirm(state)
        expect(currentStep(state)?.exercise).toBe('Plank')
        expect(state.weight).toBeNull()
        expect(state.reps).toBe(1)
        expect(holdTimerFor(state)).toEqual({ phase: 'idle', countdownS: 5, elapsedS: 0 })
    })

    test('an anchor above the Period top of range is clamped to repsMax', () => {
        const state = startSession({
            routine: routineNamed('Arms A'),
            week: 3,
            period: 'B',
            anchors: { 'db row 1a': anchor(['50x15', '50x15', '50x15']) },
        })
        expect(currentStep(state)).toMatchObject({
            exercise: 'DB Row 1A',
            repsMin: 10,
            repsMax: 12,
        })
        expect(state.weight).toBe(50)
        expect(state.reps).toBe(12)
    })

    test('an anchor inside the range is used; one below it falls back to repsMax', () => {
        const inside = startSession({
            routine: routineNamed('Arms A'),
            week: 3,
            period: 'B',
            anchors: { 'db row 1a': anchor(['50x11']) },
        })
        expect(inside.reps).toBe(11)

        const below = startSession({
            routine: routineNamed('Arms A'),
            week: 3,
            period: 'B',
            anchors: { 'db row 1a': anchor(['50x8']) },
        })
        expect(below.reps).toBe(12)
    })

    test('a prior set above the range is clamped for the next set', () => {
        let state = startSession({
            routine: routineNamed('Legs A'),
            week: 3,
            period: 'B',
            anchors: blockOneAnchors(),
        })
        state = setReps(state, 15)
        for (let i = 0; i < 2; i++) state = confirm(state)
        expect(currentStep(state)).toMatchObject({ exercise: 'BB Squat', setNum: 2 })
        expect(state.reps).toBe(12)
    })
})

describe('hold stopwatch', () => {
    function plankState(sets = 1): SessionState {
        return startSession({
            routine: synthetic(['Plank'], sets),
            week: 6,
            period: 'C',
            anchors: {},
        })
    }

    test('counts down 5s, then counts up, stops, and records whole seconds on confirm', () => {
        let state = plankState()
        expect(confirm(state).completed).toHaveLength(0)

        state = startHoldTimer(state)
        expect(state.weight).toBeNull()
        expect(holdTimerFor(state)).toEqual({ phase: 'countdown', countdownS: 5, elapsedS: 0 })

        state = tick(state, 1)
        expect(holdTimerFor(state)).toEqual({ phase: 'countdown', countdownS: 4, elapsedS: 0 })

        state = tick(state, 4)
        expect(holdTimerFor(state)).toEqual({ phase: 'running', countdownS: 0, elapsedS: 0 })
        expect(confirm(state).completed).toHaveLength(0)

        state = tick(state, 37)
        expect(holdTimerFor(state)).toEqual({ phase: 'running', countdownS: 0, elapsedS: 37 })
        expect(confirm(state).completed).toHaveLength(0)

        state = stopHoldTimer(state)
        expect(state.weight).toBe(37)
        expect(holdTimerFor(state)).toEqual({ phase: 'stopped', countdownS: 0, elapsedS: 37 })

        state = confirm(state)
        expect(state.completed[0]).toMatchObject({
            exercise: 'Plank',
            weight: 37,
            isHold: true,
            reps: 1,
        })
    })

    test('a throttled catch-up tick carries countdown overflow into hold time', () => {
        let state = startHoldTimer(plankState())
        state = tick(state, 7)
        expect(holdTimerFor(state)).toEqual({ phase: 'running', countdownS: 0, elapsedS: 2 })

        state = tick(state, 3)
        expect(holdTimerFor(state)).toEqual({ phase: 'running', countdownS: 0, elapsedS: 5 })
    })

    test('pause freezes the countdown and the active hold clock', () => {
        let state = startHoldTimer(plankState())
        state = tick(state, 2)
        state = togglePause(state)
        state = tick(state, 10)
        expect(holdTimerFor(state)).toEqual({ phase: 'countdown', countdownS: 3, elapsedS: 0 })
        expect(state.elapsedS).toBe(2)

        state = togglePause(state)
        state = tick(state, 3)
        expect(holdTimerFor(state)).toEqual({ phase: 'running', countdownS: 0, elapsedS: 0 })
        state = tick(state, 8)
        state = togglePause(state)
        state = tick(state, 15)
        expect(holdTimerFor(state)).toEqual({ phase: 'running', countdownS: 0, elapsedS: 8 })
        expect(state.elapsedS).toBe(13)
    })

    test('cancel aborts the countdown; start restarts a stopped hold; invalid actions are no-ops', () => {
        let state = startHoldTimer(plankState())
        state = cancelHoldTimer(state)
        expect(holdTimerFor(state)).toEqual({ phase: 'idle', countdownS: 5, elapsedS: 0 })

        state = startHoldTimer(state)
        expect(stopHoldTimer(state)).toBe(state)

        state = tick(state, 5)
        expect(startHoldTimer(state)).toBe(state)
        state = tick(state, 10)
        state = stopHoldTimer(state)
        expect(state.weight).toBe(10)

        state = startHoldTimer(state)
        expect(state.weight).toBeNull()
        expect(holdTimerFor(state)).toEqual({ phase: 'countdown', countdownS: 5, elapsedS: 0 })
    })

    test('stopping at zero cannot be confirmed, and the next hold resets to idle', () => {
        let state = startHoldTimer(plankState(2))
        state = tick(state, 5)
        state = stopHoldTimer(state)
        expect(state.weight).toBe(0)
        expect(confirm(state).completed).toHaveLength(0)

        state = startHoldTimer(state)
        state = tick(state, 5)
        state = tick(state, 12)
        state = stopHoldTimer(state)
        state = confirm(state)
        expect(currentStep(state)?.exercise).toBe('Plank')
        expect(state.weight).toBeNull()
        expect(holdTimerFor(state)).toEqual({ phase: 'idle', countdownS: 5, elapsedS: 0 })
    })

    test('hold timer actions are ignored outside a hold step', () => {
        const state = startSession({
            routine: synthetic(['Pushup'], 1),
            week: 6,
            period: 'C',
            anchors: {},
        })
        expect(startHoldTimer(state)).toBe(state)
        expect(cancelHoldTimer(state)).toBe(state)
        expect(stopHoldTimer(state)).toBe(state)
    })
})

describe('per-exercise rep ranges', () => {
    function calfPress(sets = 2) {
        return synthetic(['Calf Press'], sets)
    }

    test('Calf Press carries its own 30–50 range in every Period', () => {
        for (const period of ['A', 'B', 'C'] as const) {
            const step = buildQueue(routineNamed('Legs A'), period).find(
                candidate => candidate.exercise === 'Calf Press'
            )
            expect(step?.repsMin).toBe(30)
            expect(step?.repsMax).toBe(50)
        }
    })

    test('the opening reps come from the anchor when it met the range', () => {
        const state = startSession({
            routine: calfPress(),
            week: 6,
            period: 'C',
            anchors: { 'calf press': anchor(['235x40']) },
        })
        expect(state.weight).toBe(235)
        expect(state.reps).toBe(40)
    })

    test('later sets copy the prior set reps, not the target', () => {
        let state = startSession({
            routine: calfPress(),
            week: 6,
            period: 'C',
            anchors: { 'calf press': anchor(['235x40']) },
        })
        state = setReps(state, 50)
        state = confirm(state)
        expect(currentStep(state)).toMatchObject({ setNum: 2 })
        expect(state.reps).toBe(50)
        expect(state.weight).toBe(235)
    })

    test('a set below the range reverts to the target and drops the weight', () => {
        let state = startSession({
            routine: calfPress(),
            week: 6,
            period: 'C',
            anchors: { 'calf press': anchor(['235x40']) },
        })
        state = setReps(state, 25)
        state = confirm(state)
        expect(state.reps).toBe(50)
        expect(state.weight).toBe(220)
        expect(state.dropNotice).toContain('Prior set 25 reps')
    })
})

describe('clocks', () => {
    test('a confirmed set starts the prescribed rest, and nothing is subtracted early', () => {
        let state = startSession({
            routine: synthetic(['BB Squat', 'RDL']),
            week: 6,
            period: 'C',
            anchors: { 'bb squat': anchor(['150x10']), rdl: anchor(['50x10']) },
        })
        state = confirm(state)
        expect(state.restRemainingS).toBeNull()
        state = confirm(state)
        expect(state.restRemainingS).toBe(60)

        state = tick(state, 10)
        expect(state.restRemainingS).toBe(50)
        state = tick(state, 100)
        expect(state.restRemainingS).toBe(0)
        expect(state.elapsedS).toBe(110)
    })

    test('pause freezes the workout clock and the rest countdown', () => {
        let state = startSession({
            routine: synthetic(['BB Squat', 'RDL']),
            week: 6,
            period: 'C',
            anchors: { 'bb squat': anchor(['150x10']), rdl: anchor(['50x10']) },
        })
        state = confirm(state)
        state = confirm(state)
        state = tick(state, 5)
        state = togglePause(state)
        state = tick(state, 30)
        expect(state.elapsedS).toBe(5)
        expect(state.restRemainingS).toBe(55)
        state = togglePause(state)
        state = tick(state, 5)
        expect(state.elapsedS).toBe(10)
    })

    test('finishing stops the clocks', () => {
        const state = finish(
            startSession({
                routine: synthetic(['BB Squat']),
                week: 6,
                period: 'C',
                anchors: { 'bb squat': anchor(['150x10']) },
            })
        )
        expect(state.finished).toBe(true)
        expect(tick(state, 100).elapsedS).toBe(0)
    })
})

describe('inputs', () => {
    test('stepping stays on the equipment grid', () => {
        const state = startSession({
            routine: synthetic(['Cable Curl']),
            week: 6,
            period: 'C',
            anchors: { 'cable curl': anchor(['50x10']) },
        })
        expect(stepWeightBy(state, 1).weight).toBe(60)
        expect(stepWeightBy(state, -1).weight).toBe(45)
    })

    test('typed values are kept verbatim, reps never go below one', () => {
        const state = startSession({
            routine: synthetic(['BB Squat']),
            week: 6,
            period: 'C',
            anchors: { 'bb squat': anchor(['150x10']) },
        })
        expect(setWeight(state, 137.5).weight).toBe(137.5)
        expect(stepRepsBy(setReps(state, 1), -1).reps).toBe(1)
    })

    test('nothing entered: the first press starts at a real weight', () => {
        const state = startSession({
            routine: synthetic(['Cable Curl']),
            week: 6,
            period: 'C',
            anchors: {},
        })
        expect(state.weight).toBeNull()
        expect(stepWeightBy(state, 1).weight).toBe(15)
    })
})

describe('exceptions', () => {
    test('substitute renames only the remaining sets and notes the swap', () => {
        let state = startSession({
            routine: synthetic(['Pushup', 'Plank']),
            week: 6,
            period: 'C',
            anchors: {},
        })
        state = substituteExercise(state, 'Crunches')
        expect(state.queue.map(step => step.exercise)).toEqual([
            'Crunches',
            'Plank',
            'Crunches',
            'Plank',
        ])
        expect(state.exceptions).toEqual(['Pushup → Crunches'])
        expect(state.weight).toBeNull()
    })

    test('remainingBlocks lists the blocks still ahead, in order', () => {
        const state = startSession({
            routine: routineNamed('Legs A'),
            week: 6,
            period: 'C',
            anchors: {},
        })
        expect(remainingBlocks(state)).toEqual([
            {
                block: 1,
                exercises: ['BB Squat', 'DB Lying Leg Curl', 'DB Lunge', 'RDL'],
                sets: 5,
                repsMin: 8,
                repsMax: 10,
                inProgress: false,
            },
            {
                block: 2,
                exercises: ['Leg Press', 'Stand Leg Curl', 'DB Calf Raise 1L', 'Calf Press'],
                sets: 5,
                repsMin: 8,
                repsMax: 10,
                inProgress: false,
            },
        ])
    })

    test('reordering blocks moves whole blocks and switches the current step', () => {
        const state = startSession({
            routine: routineNamed('Legs A'),
            week: 6,
            period: 'C',
            anchors: {},
        })
        const reordered = reorderRemainingBlocks(state, [2, 1])

        expect(currentStep(reordered)?.exercise).toBe('Leg Press')
        expect(remainingBlocks(reordered).map(block => block.block)).toEqual([2, 1])
        // Block contents and internal order are untouched.
        expect(reordered.queue.slice(0, 8).map(step => step.exercise)).toEqual([
            'Leg Press',
            'Stand Leg Curl',
            'DB Calf Raise 1L',
            'Calf Press',
            'Leg Press',
            'Stand Leg Curl',
            'DB Calf Raise 1L',
            'Calf Press',
        ])
    })

    test('a block already in progress can move later without losing its recorded sets', () => {
        let state = startSession({
            routine: routineNamed('Legs A'),
            week: 6,
            period: 'C',
            anchors: blockOneAnchors(),
        })
        state = confirm(state) // BB Squat set 1 is recorded; block 1 is in progress.

        const reordered = reorderRemainingBlocks(state, [2, 1])
        expect(reordered.completed.map(set => set.exercise)).toEqual(['BB Squat'])
        expect(currentStep(reordered)).toMatchObject({ block: 2, exercise: 'Leg Press' })
        expect(remainingBlocks(reordered)[1]).toMatchObject({ block: 1, inProgress: true })
        // The recorded set stays in the untouched prefix; block 1's 19 remaining
        // steps still follow block 2.
        expect(reordered.queue[0]).toMatchObject({ block: 1, exercise: 'BB Squat' })
        expect(
            reordered.queue.slice(reordered.index).filter(step => step.block === 1)
        ).toHaveLength(19)
    })

    test('an order that is not a permutation of the remaining blocks is ignored', () => {
        const state = startSession({
            routine: routineNamed('Legs A'),
            week: 6,
            period: 'C',
            anchors: {},
        })
        expect(reorderRemainingBlocks(state, [1])).toBe(state)
        expect(reorderRemainingBlocks(state, [1, 1])).toBe(state)
        expect(reorderRemainingBlocks(state, [2, 1, 1])).toBe(state)
    })

    test('ad-hoc exercises interrupt the circuit and it resumes afterwards', () => {
        let state = startSession({
            routine: synthetic(['BB Squat', 'RDL']),
            week: 6,
            period: 'C',
            anchors: { 'bb squat': anchor(['150x10']), rdl: anchor(['50x10']) },
        })
        state = insertAdhocExercise(state, 'Plank', 2)
        expect(
            state.queue
                .slice(0, 3)
                .map(step => (isJogStep(step) ? step.exercise : `${step.exercise}:${step.setNum}`))
        ).toEqual(['Plank:1', 'Plank:2', 'BB Squat:1'])
        expect(state.queue[0]?.restAfter).toBe(60)
        expect(currentStep(state)?.exercise).toBe('Plank')
    })

    test('skip drops the remaining sets and notes it', () => {
        let state = startSession({
            routine: synthetic(['BB Squat', 'RDL']),
            week: 6,
            period: 'C',
            anchors: { 'bb squat': anchor(['150x10']), rdl: anchor(['50x10']) },
        })
        state = skipExercise(state)
        expect(state.queue.map(step => step.exercise)).toEqual(['RDL', 'RDL'])
        expect(state.exceptions).toEqual(['skipped BB Squat'])
        expect(currentStep(state)?.exercise).toBe('RDL')
    })
})

describe('editing history', () => {
    test('editing the latest set refreshes the prefill for the current exercise', () => {
        let state = startSession({
            routine: synthetic(['BB Squat'], 3),
            week: 6,
            period: 'C',
            anchors: { 'bb squat': anchor(['100x10']) },
        })
        state = confirm(state)
        state = confirm(state)
        state = editCompleted(state, 1, { weight: 105, reps: 9 })
        expect(state.completed[1]).toMatchObject({ weight: 105, reps: 9 })
        expect(state.weight).toBe(105)
    })

    test('undo removes the last set and steps back', () => {
        let state = startSession({
            routine: synthetic(['BB Squat'], 3),
            week: 6,
            period: 'C',
            anchors: { 'bb squat': anchor(['100x10']) },
        })
        state = confirm(state)
        state = confirm(state)
        state = undoLastSet(state)
        expect(state.completed).toHaveLength(1)
        expect(state.index).toBe(1)
        expect(currentStep(state)).toMatchObject({ setNum: 2 })
        expect(state.weight).toBe(100)
    })

    test('undo on an empty session is a no-op', () => {
        const state = startSession({
            routine: synthetic(['BB Squat']),
            week: 6,
            period: 'C',
            anchors: {},
        })
        expect(undoLastSet(state).completed).toHaveLength(0)
    })
})

describe('finish and resume', () => {
    test('a premature finish can be resumed; a completed session cannot', () => {
        let state = startSession({
            routine: synthetic(['BB Squat'], 2),
            week: 6,
            period: 'C',
            anchors: { 'bb squat': anchor(['150x10']) },
        })
        state = confirm(state)
        state = finish(state)
        expect(state.finished).toBe(true)
        const resumed = resume(state)
        expect(resumed.finished).toBe(false)
        expect(currentStep(resumed)).toMatchObject({ setNum: 2 })

        const done = finish(confirm(resumed))
        expect(done.finished).toBe(true)
        expect(resume(done).finished).toBe(true)
    })
})

describe('jog sessions', () => {
    test('starts with a single Jog step and no Routine or Week metadata', () => {
        const state = startJogSession({
            anchors: {},
            lastJog: { date: '2026-12-21', distanceMi: 3.1, durationS: 1664 },
        })
        expect(state.routine).toBeNull()
        expect(state.week).toBeNull()
        expect(state.period).toBeNull()
        expect(state.prescription).toBeNull()
        expect(state.queue).toEqual([{ kind: 'jog', block: 1, exercise: 'Jog', restAfter: 0 }])
        expect(remainingBlocks(state)).toEqual([])
    })

    test('refuses confirm until both distance and time are valid, then finishes', () => {
        let state = startJogSession({ anchors: {} })
        expect(confirm(state).completed).toHaveLength(0)

        state = setJogInputs(state, { distance: '3.1' })
        expect(confirm(state).completed).toHaveLength(0)

        state = setJogInputs(state, { minutes: '27', seconds: '44' })
        state = confirm(state)
        expect(state.finished).toBe(true)
        expect(completedJogs(state)).toEqual([
            { kind: 'jog', exercise: 'Jog', distanceMi: 3.1, durationS: 1664 },
        ])
    })

    test('inserts ad-hoc exercises before Jog using per-exercise rep ranges, then returns to Jog', () => {
        let state = startJogSession({
            anchors: { 'hanging leg raise': anchor(['bwx6', 'bwx6', 'bwx5']) },
        })
        state = insertAdhocExercise(state, 'Hanging Leg Raise', 2)
        expect(currentStep(state)).toMatchObject({
            exercise: 'Hanging Leg Raise',
            setNum: 1,
            totalSets: 2,
            repsMin: 5,
            repsMax: 10,
        })
        expect(state.reps).toBe(10)

        state = setReps(state, 6)
        state = confirm(state)
        expect(currentStep(state)).toMatchObject({ exercise: 'Hanging Leg Raise', setNum: 2 })
        expect(state.restRemainingS).toBe(60)

        state = setReps(state, 5)
        state = confirm(state)
        const step = currentStep(state)
        expect(step !== undefined && isJogStep(step)).toBe(true)
        expect(state.finished).toBe(false)

        state = setJogInputs(state, { distance: '2.5', minutes: '22', seconds: '30' })
        state = confirm(state)
        expect(state.finished).toBe(true)
        expect(state.completed).toHaveLength(3)
    })

    test('skipping an ad-hoc exercise or Jog on a Jog session does not pollute exceptions', () => {
        let state = startJogSession({ anchors: {} })
        state = insertAdhocExercise(state, 'Hanging Leg Raise', 3)
        state = confirm(state)
        state = skipExercise(state)
        expect(state.exceptions).toEqual([])
        expect(currentStep(state)?.exercise).toBe('Jog')

        state = skipExercise(state)
        expect(state.exceptions).toEqual([])
        expect(state.finished).toBe(true)
    })

    test('undoing or editing a completed Jog restores inputs and updates records', () => {
        let state = startJogSession({ anchors: {} })
        state = setJogInputs(state, { distance: '3.1', minutes: '27', seconds: '05' })
        state = confirm(state)
        expect(state.finished).toBe(true)

        const edited = editCompletedJog(state, 0, { distanceMi: 3.2, durationS: 1680 })
        expect(completedJogs(edited)[0]).toMatchObject({ distanceMi: 3.2, durationS: 1680 })

        const undone = undoLastSet(state)
        expect(undone.finished).toBe(false)
        expect(undone.completed).toHaveLength(0)
        expect(undone.jogDistanceInput).toBe('3.1')
        expect(undone.jogMinutesInput).toBe('27')
        expect(undone.jogSecondsInput).toBe('05')
    })
})
