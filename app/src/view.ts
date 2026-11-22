import {
    decrementFor,
    incrementFor,
    type LoadKind,
    loadKindFor,
} from '../../src/program/exercises.ts'
import type { SnapshotAnchor } from '../../src/snapshot.ts'
import { currentStep, type SessionState } from './session.ts'
import { formatDuration, formatSetToken } from './sets.ts'

/**
 * Everything the set screen displays, derived from session state. Keeping this
 * pure means the HTML template stays dumb and the display rules (labels, which
 * controls apply, when Confirm is disabled) are testable without a DOM.
 */

export interface SetViewModel {
    clock: string
    paused: boolean
    week: number
    routine: string
    block: number
    setNum: number
    totalSets: number
    repsMin: number
    repsMax: number
    exercise: string
    kind: LoadKind
    /** e.g. `50x10, 50x10, 45x9` from the last Session containing this exercise. */
    lastSession: string | null
    /** e.g. `BB Squat (150x10)` — the most recently confirmed set today. */
    lastCompleted: string | null
    /** e.g. `DB Lying Leg Curl (set 1/5)`; null when this is the last set. */
    upNext: string | null
    restAfterS: number
    dropNotice: string | null
    weight: number | null
    reps: number
    incrementUp: number
    incrementDown: number
    weightUnit: 'lb' | 's'
    confirmLabel: string
    confirmDisabled: boolean
    completedCount: number
    /** Countdown banner; `remaining` is already formatted. */
    rest: { remaining: string; done: boolean } | null
    /** Completed log, newest last, for the history drawer. */
    history: { index: number; label: string; token: string }[]
    exceptions: string[]
}

export function setScreenModel(state: SessionState): SetViewModel | null {
    const step = currentStep(state)
    if (step === undefined) return null

    const kind = loadKindFor(step.exercise)
    const anchor: SnapshotAnchor | undefined = state.anchors[step.exercise.toLowerCase()]
    const lastRecord = state.completed[state.completed.length - 1]
    const next = state.queue[state.index + 1]

    const weightForSteps = state.weight ?? 0
    const weightUnit = kind === 'hold' ? 's' : 'lb'

    let confirmLabel = 'Confirm Set'
    if (kind === 'hold') {
        confirmLabel = `Confirm Set · ${state.weight ?? 0}s`
    } else if (kind === 'bodyweight') {
        confirmLabel = `Confirm Set · bw × ${state.reps}`
    } else if (state.weight !== null) {
        confirmLabel = `Confirm Set · ${state.weight} × ${state.reps}`
    }

    return {
        clock: formatDuration(state.elapsedS),
        paused: state.paused,
        week: state.week,
        routine: state.routine,
        block: step.block,
        setNum: step.setNum,
        totalSets: step.totalSets,
        repsMin: step.repsMin,
        repsMax: step.repsMax,
        exercise: step.exercise,
        kind,
        lastSession:
            anchor === undefined || anchor.sets.length === 0 ? null : anchor.sets.join(', '),
        lastCompleted:
            lastRecord === undefined
                ? null
                : `${lastRecord.exercise} (${formatSetToken(lastRecord)})`,
        upNext:
            next === undefined ? null : `${next.exercise} (set ${next.setNum}/${next.totalSets})`,
        restAfterS: step.restAfter,
        dropNotice: state.dropNotice,
        weight: state.weight,
        reps: state.reps,
        incrementUp: incrementFor(step.exercise, weightForSteps),
        incrementDown: decrementFor(step.exercise, weightForSteps),
        weightUnit,
        confirmLabel,
        confirmDisabled: kind === 'weighted' && state.weight === null,
        completedCount: state.completed.length,
        rest:
            state.restRemainingS === null
                ? null
                : {
                      remaining: formatDuration(state.restRemainingS),
                      done: state.restRemainingS === 0,
                  },
        history: state.completed.map((record, index) => ({
            index,
            label: `#${index + 1} · ${record.exercise} (set ${record.setNum})`,
            token: formatSetToken(record),
        })),
        exceptions: state.exceptions,
    }
}

/** `12 of 20 sets` for the finished screen. */
export function setsSummary(state: SessionState): { recorded: number; planned: number } {
    return { recorded: state.completed.length, planned: state.queue.length }
}
