import { describe, expect, test } from 'bun:test'
import type { Routine } from '../../../src/program/program.ts'
import type { SnapshotAnchor } from '../../../src/snapshot.ts'
import { confirm, type SessionState, setReps, startSession, tick } from '../session.ts'
import { setScreenModel, setsSummary } from '../view.ts'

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

function anchor(sets: string[]): SnapshotAnchor {
    return { date: '2026-11-16', routine: 'Legs A', sets }
}

function started(anchors: Record<string, SnapshotAnchor>): SessionState {
    return startSession({
        routine: synthetic(['BB Squat', 'RDL']),
        week: 6,
        period: 'C',
        anchors,
    })
}

describe('setScreenModel', () => {
    test('describes the current set, its prescription and its controls', () => {
        const model = setScreenModel(
            started({
                'bb squat': anchor(['150x10', '150x10']),
                rdl: anchor(['50x10']),
            })
        )
        if (model === null) throw new Error('expected a model')
        expect(model).toMatchObject({
            exercise: 'BB Squat',
            block: 1,
            setNum: 1,
            totalSets: 2,
            repsMin: 8,
            repsMax: 10,
            kind: 'weighted',
            weight: 150,
            reps: 10,
            weightUnit: 'lb',
            confirmLabel: 'Confirm Set · 150 × 10',
            confirmDisabled: false,
            lastSession: '150x10, 150x10',
            lastCompleted: null,
            upNext: 'RDL (set 1/2)',
            restAfterS: 0,
            completedCount: 0,
        })
    })

    test('an unknown opening weight disables Confirm and hides the numbers', () => {
        const model = setScreenModel(started({}))
        if (model === null) throw new Error('expected a model')
        expect(model.weight).toBeNull()
        expect(model.confirmDisabled).toBe(true)
        expect(model.confirmLabel).toBe('Confirm Set')
        expect(model.lastSession).toBeNull()
    })

    test('bodyweight shows bw, and holds show seconds without a reps control', () => {
        let state = startSession({
            routine: synthetic(['Pushup', 'Plank']),
            week: 6,
            period: 'C',
            anchors: { plank: anchor(['60', '50']) },
        })
        const pushup = setScreenModel(state)
        expect(pushup).toMatchObject({
            kind: 'bodyweight',
            weight: null,
            confirmLabel: 'Confirm Set · bw × 10',
            confirmDisabled: false,
        })

        state = confirm(state)
        const plank = setScreenModel(state)
        expect(plank).toMatchObject({
            kind: 'hold',
            weight: 60,
            reps: 1,
            weightUnit: 's',
            confirmLabel: 'Confirm Set · 60s',
        })
    })

    test('passes the drop notice through and reports the prior set', () => {
        let state = setReps(started({ 'bb squat': anchor(['150x10']), rdl: anchor(['50x10']) }), 7)
        state = confirm(state)
        state = confirm(state)
        const model = setScreenModel(state)
        expect(model?.dropNotice).toContain('Prior set 7 reps')
        expect(model?.lastCompleted).toBe('RDL (50x10)')
        expect(model?.completedCount).toBe(2)
        expect(model?.history.map(entry => entry.token)).toEqual(['150x7', '50x10'])
    })

    test('the rest banner counts down and marks completion', () => {
        let state = started({ 'bb squat': anchor(['150x10']), rdl: anchor(['50x10']) })
        state = confirm(state)
        state = confirm(state)
        const during = setScreenModel(state)
        expect(during?.rest).toEqual({ remaining: '01:00', done: false })
        const done = setScreenModel(tick(state, 60))
        expect(done?.rest).toEqual({ remaining: '00:00', done: true })
    })

    test('the last set has no up-next and the summary counts recorded against planned', () => {
        let state = startSession({
            routine: synthetic(['BB Squat'], 1),
            week: 6,
            period: 'C',
            anchors: { 'bb squat': anchor(['150x10']) },
        })
        expect(setScreenModel(state)?.upNext).toBeNull()
        state = confirm(state)
        expect(setsSummary(state)).toEqual({ recorded: 1, planned: 1 })
    })

    test('returns null once the queue is exhausted', () => {
        const state = startSession({
            routine: synthetic(['BB Squat'], 0),
            week: 6,
            period: 'C',
            anchors: {},
        })
        expect(setScreenModel(state)).toBeNull()
    })
})
