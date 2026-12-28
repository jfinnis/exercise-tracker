import { describe, expect, test } from 'bun:test'
import { parseWorkoutEmail } from '../../../src/parser.ts'
import { buildCaptureEmail, buildMailtoHref, buildSubject, noteText } from '../email.ts'
import type { SessionState } from '../session.ts'

function stateOf(overrides: Partial<SessionState> = {}): SessionState {
    return {
        routine: 'Arms C',
        week: 6,
        period: 'C',
        prescription: '5x10',
        queue: [],
        index: 0,
        completed: [],
        exceptions: [],
        note: '',
        noteEdited: false,
        elapsedS: 0,
        paused: false,
        restRemainingS: null,
        weight: null,
        reps: 0,
        dropNotice: null,
        finished: false,
        anchors: {},
        ...overrides,
    }
}

describe('buildCaptureEmail', () => {
    test('writes the capture grammar exactly, exercises in execution order', () => {
        const email = buildCaptureEmail(
            stateOf({
                elapsedS: 3090,
                completed: [
                    {
                        exercise: 'DB Row 2A',
                        setNum: 1,
                        weight: 50,
                        isBodyweight: false,
                        isHold: false,
                        reps: 10,
                    },
                    {
                        exercise: 'BB Incline Press',
                        setNum: 1,
                        weight: 120,
                        isBodyweight: false,
                        isHold: false,
                        reps: 10,
                    },
                    {
                        exercise: 'DB Row 2A',
                        setNum: 2,
                        weight: 45,
                        isBodyweight: false,
                        isHold: false,
                        reps: 9,
                    },
                    {
                        exercise: 'Pushup',
                        setNum: 1,
                        weight: null,
                        isBodyweight: true,
                        isHold: false,
                        reps: 10,
                    },
                    {
                        exercise: 'Plank',
                        setNum: 1,
                        weight: 60,
                        isBodyweight: false,
                        isHold: true,
                        reps: 1,
                    },
                ],
                exceptions: ['WG Pulldown → Cable Cross'],
            })
        )

        expect(email).toBe(
            [
                'week: 6',
                'routine: Arms C',
                'duration: 51:30',
                'note: WG Pulldown → Cable Cross',
                '',
                'DB Row 2A: 50x10, 45x9',
                'BB Incline Press: 120x10',
                'Pushup: bwx10',
                'Plank: 60',
            ].join('\n')
        )
    })

    test('a typed note replaces the exception list and stays on one line', () => {
        const state = stateOf({
            exceptions: ['skipped DB Lunge'],
            note: 'machine busy\ncut it short',
            noteEdited: true,
        })
        expect(noteText(state)).toBe('machine busy cut it short')
        expect(buildCaptureEmail(state)).toContain('note: machine busy cut it short')
    })

    test('an edited-and-cleared note clears the exception prefill', () => {
        const state = stateOf({ exceptions: ['skipped DB Lunge'], noteEdited: true })
        expect(noteText(state)).toBe('')
        expect(buildCaptureEmail(state)).not.toContain('note:')
    })

    test('no note line at all when there is nothing to say', () => {
        const email = buildCaptureEmail(stateOf())
        expect(email).not.toContain('note:')
    })

    test('a paused clock is already excluded from duration', () => {
        expect(buildCaptureEmail(stateOf({ elapsedS: 125 }))).toContain('duration: 02:05')
    })

    test('a single-rep weighted effort and a one-rep bodyweight effort stay short', () => {
        const email = buildCaptureEmail(
            stateOf({
                completed: [
                    {
                        exercise: 'BB Squat',
                        setNum: 1,
                        weight: 225,
                        isBodyweight: false,
                        isHold: false,
                        reps: 1,
                    },
                    {
                        exercise: 'Pullup',
                        setNum: 1,
                        weight: null,
                        isBodyweight: true,
                        isHold: false,
                        reps: 1,
                    },
                ],
            })
        )
        expect(email).toContain('BB Squat: 225x1')
        expect(email).toContain('Pullup: bw')
    })

    test('jog sessions omit week, routine, and duration, and parse cleanly with zero warnings', () => {
        const state = stateOf({
            routine: null,
            week: null,
            period: null,
            prescription: null,
            elapsedS: 2100,
            completed: [
                {
                    exercise: 'Hanging Leg Raise',
                    setNum: 1,
                    weight: null,
                    isBodyweight: true,
                    isHold: false,
                    reps: 6,
                },
                {
                    exercise: 'Hanging Leg Raise',
                    setNum: 2,
                    weight: null,
                    isBodyweight: true,
                    isHold: false,
                    reps: 5,
                },
                {
                    kind: 'jog',
                    exercise: 'Jog',
                    distanceMi: 3.1,
                    durationS: 1664,
                },
            ],
        })

        const email = buildCaptureEmail(state)
        expect(email).toBe(['Hanging Leg Raise: bwx6, bwx5', 'Jog: 3.1m in 27:44'].join('\n'))
        expect(buildSubject(state)).toBe('Jog (3.1m in 27:44)')

        const parsed = parseWorkoutEmail(email, new Date('2026-12-28T16:00:00Z'))
        expect(parsed.warnings).toEqual([])
        expect(parsed.routine).toBeNull()
        expect(parsed.week).toBeNull()
        expect(parsed.durationS).toBeNull()
        expect(parsed.exercises).toHaveLength(1)
        expect(parsed.jogs).toEqual([{ distanceMi: 3.1, durationS: 1664 }])
    })

    test('a jog session with a typed note emits only the note header before a blank line', () => {
        const state = stateOf({
            routine: null,
            week: null,
            period: null,
            prescription: null,
            note: 'incline intervals',
            noteEdited: true,
            completed: [
                {
                    kind: 'jog',
                    exercise: 'Jog',
                    distanceMi: 2.5,
                    durationS: 1500,
                },
            ],
        })
        expect(buildCaptureEmail(state)).toBe('note: incline intervals\n\nJog: 2.5m in 25:00')
    })

    test('a jog session with no recorded jog falls back to a generic subject', () => {
        expect(buildSubject(stateOf({ routine: null, week: null, period: null }))).toBe(
            'Jog session'
        )
    })
})

describe('buildSubject', () => {
    test('mirrors next --draft', () => {
        expect(buildSubject(stateOf())).toBe('Week 6 Arms C (5x10)')
    })

    test('carries mixed volumes when a Routine has them', () => {
        expect(buildSubject(stateOf({ prescription: '3x15+4x12' }))).toBe(
            'Week 6 Arms C (3x15+4x12)'
        )
    })
})

describe('buildMailtoHref', () => {
    test('encodes the address, subject and multi-line body', () => {
        const href = buildMailtoHref(
            'capture@example.com',
            stateOf({
                completed: [
                    {
                        exercise: 'BB Squat',
                        setNum: 1,
                        weight: 150,
                        isBodyweight: false,
                        isHold: false,
                        reps: 10,
                    },
                ],
            })
        )
        expect(href.startsWith('mailto:capture%40example.com?subject=')).toBe(true)
        expect(href).toContain(encodeURIComponent('Week 6 Arms C (5x10)'))
        expect(href).toContain(encodeURIComponent('BB Squat: 150x10'))
        expect(href).not.toContain('\n')
    })
})
