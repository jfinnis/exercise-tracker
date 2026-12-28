import { describe, expect, test } from 'bun:test'
import type { Routine } from '../../../src/program/program.ts'
import type { SnapshotAnchor } from '../../../src/snapshot.ts'
import {
    confirm,
    insertAdhocExercise,
    type SessionState,
    setJogInputs,
    setReps,
    startJogSession,
    startSession,
    tick,
} from '../session.ts'
import { setScreenHtml } from '../set-screen.ts'
import { adhocCandidates, setScreenModel, setsSummary } from '../view.ts'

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

    test('models a Jog step with treadmill inputs, pace, and ad-hoc up-next transitions', () => {
        let state = startJogSession({
            anchors: { 'hanging leg raise': anchor(['bwx6', 'bwx5']) },
            lastJog: { date: '2026-12-21', distanceMi: 3.1, durationS: 1664 },
        })
        const initial = setScreenModel(state)
        expect(initial).toMatchObject({
            isJogSession: true,
            exercise: 'Jog',
            confirmLabel: 'Confirm Jog',
            confirmDisabled: true,
            upNext: null,
            jog: {
                distanceInput: '',
                minutesInput: '',
                secondsInput: '',
                lastJog: '3.1m in 27:44 (6.7 mph)',
                pace: null,
            },
        })

        state = insertAdhocExercise(state, 'Hanging Leg Raise', 1)
        const adhoc = setScreenModel(state)
        expect(adhoc).toMatchObject({
            isJogSession: true,
            exercise: 'Hanging Leg Raise',
            upNext: 'Jog',
            jog: null,
        })

        state = confirm(state)
        state = setJogInputs(state, { distance: '3.1', minutes: '27', seconds: '44' })
        const ready = setScreenModel(state)
        expect(ready).toMatchObject({
            exercise: 'Jog',
            lastCompleted: 'Hanging Leg Raise (bwx10)',
            confirmLabel: 'Confirm Jog · 3.1m in 27:44',
            confirmDisabled: false,
            jog: {
                pace: '6.7 mph · 8:57 /mi',
            },
        })
        expect(setsSummary(state)).toEqual({ recorded: 1, planned: 1 })
    })
})

describe('adhocCandidates', () => {
    test('surfaces recent ad-hoc/core exercises ahead of routine lifts and filters by query', () => {
        const catalog = ['BB Squat', 'Hanging Leg Raise', 'Cable Woodchopper', 'DB Row 1A']
        const anchors: Record<string, SnapshotAnchor> = {
            'bb squat': { date: '2026-12-22', routine: 'Legs B', sets: ['200x10'] },
            'hanging leg raise': { date: '2026-12-21', routine: null, sets: ['bwx6', 'bwx5'] },
            'cable woodchopper': { date: '2026-12-20', routine: null, sets: ['60x10'] },
        }

        const all = adhocCandidates(catalog, anchors)
        expect(all[0]).toEqual({ name: 'Hanging Leg Raise', lastSession: 'bwx6, bwx5' })
        expect(all[1]).toEqual({ name: 'Cable Woodchopper', lastSession: '60x10' })

        const filtered = adhocCandidates(catalog, anchors, 'hang leg')
        expect(filtered.map(item => item.name)).toEqual(['Hanging Leg Raise'])
    })
})

describe('setScreenHtml — jog and ad-hoc templates', () => {
    test('renders treadmill fields without a session clock on a Jog session', () => {
        const state = setJogInputs(
            startJogSession({
                anchors: {},
                lastJog: { date: '2026-12-21', distanceMi: 3.1, durationS: 1664 },
            }),
            { distance: '3.1', minutes: '27', seconds: '44' }
        )
        const model = setScreenModel(state)
        if (model === null) throw new Error('expected a model')

        const html = setScreenHtml(model, { overlay: 'actions', catalog: [] })
        expect(html).toContain('Jogging Session')
        expect(html).not.toContain('id="clock"')
        expect(html).toContain('id="jog-distance"')
        expect(html).toContain('id="jog-minutes"')
        expect(html).toContain('id="jog-seconds"')
        expect(html).toContain('Last jog: 3.1m in 27:44 (6.7 mph)')
        expect(html).toContain('Pace · 6.7 mph · 8:57 /mi')
        expect(html).toContain('Confirm Jog · 3.1m in 27:44')
        // Jog actions offer ad-hoc insert and skip, not substitute or block reorder.
        expect(html).toContain('data-action="open-adhoc"')
        expect(html).not.toContain('data-action="open-substitute"')
    })

    test('renders set-count pills and last-session badges in the ad-hoc picker', () => {
        const state = startJogSession({ anchors: {} })
        const model = setScreenModel(state)
        if (model === null) throw new Error('expected a model')

        const html = setScreenHtml(model, {
            overlay: 'adhoc',
            catalog: ['Hanging Leg Raise'],
            adhoc: {
                query: '',
                sets: 4,
                candidates: [{ name: 'Hanging Leg Raise', lastSession: 'bwx6, bwx5' }],
            },
        })
        expect(html).toContain('Insert 4 sets')
        expect(html).toContain('Hanging Leg Raise')
        expect(html).toContain('bwx6, bwx5')
    })
})
