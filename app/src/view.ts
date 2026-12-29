import {
    decrementFor,
    incrementFor,
    type LoadKind,
    loadKindFor,
} from '../../src/program/exercises.ts'
import type { SnapshotAnchor } from '../../src/snapshot.ts'
import {
    type CompletedRecord,
    currentStep,
    type HoldTimerPhase,
    holdTimerFor,
    isJogRecord,
    isJogStep,
    type SessionState,
    type Step,
} from './session.ts'
import {
    formatDuration,
    formatJogPace,
    formatJogToken,
    formatLastJog,
    formatSetToken,
    parseJogInputs,
} from './sets.ts'

/**
 * Everything the set / jog screen displays, derived from session state. Keeping
 * this pure means the HTML template stays dumb and the display rules (labels,
 * which controls apply, when Confirm is disabled) are testable without a DOM.
 */

export interface JogControlModel {
    distanceInput: string
    minutesInput: string
    secondsInput: string
    /** e.g. `3.1m in 27:44 (6.7 mph)` from the Snapshot's `lastJog`. */
    lastJog: string | null
    /** Live speed and pace once distance + time are valid, e.g. `6.7 mph · 8:57 /mi`. */
    pace: string | null
}

export interface HoldTimerModel {
    phase: HoldTimerPhase
    /** Countdown remaining (countdown) or elapsed hold time (running/stopped), MM:SS. */
    display: string
    status: string
    actionLabel: string
    action: 'hold-start' | 'hold-cancel' | 'hold-stop'
}

export interface SetViewModel {
    isJogSession: boolean
    clock: string
    paused: boolean
    week: number | null
    routine: string | null
    block: number
    setNum: number
    totalSets: number
    repsMin: number
    repsMax: number
    exercise: string
    kind: LoadKind
    /** Non-null when the current step is a treadmill Jog rather than a Set. */
    jog: JogControlModel | null
    /** Non-null when the current step is a timed hold (Plank, Side Plank). */
    holdTimer: HoldTimerModel | null
    /** e.g. `50x10, 50x10, 45x9` from the last Session containing this exercise. */
    lastSession: string | null
    /** e.g. `BB Squat (150x10)` — the most recently confirmed item today. */
    lastCompleted: string | null
    /** e.g. `DB Lying Leg Curl (set 1/5)` or `Jog`; null when this is the last step. */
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
    history: { index: number; label: string; token: string; isJog?: boolean }[]
    exceptions: string[]
}

export interface AdhocCandidate {
    name: string
    lastSession: string | null
}

const COMMON_ADHOC = [
    'Hanging Leg Raise',
    'Ab Rollout',
    'Cable Woodchopper',
    'Plank',
    'Side Plank',
    'Crunches',
    'Leg Raise',
    'Situp',
] as const

function recordToken(record: CompletedRecord): string {
    return isJogRecord(record) ? formatJogToken(record) : formatSetToken(record)
}

function holdTimerModel(state: SessionState): HoldTimerModel {
    const timer = holdTimerFor(state)
    switch (timer.phase) {
        case 'countdown':
            return {
                phase: 'countdown',
                display: formatDuration(timer.countdownS),
                status: 'Get ready',
                actionLabel: 'Cancel',
                action: 'hold-cancel',
            }
        case 'running':
            return {
                phase: 'running',
                display: formatDuration(timer.elapsedS),
                status: 'Holding — tap Stop when done',
                actionLabel: 'Stop',
                action: 'hold-stop',
            }
        case 'stopped':
            return {
                phase: 'stopped',
                display: formatDuration(timer.elapsedS),
                status: 'Stopped — confirm to log',
                actionLabel: 'Start again',
                action: 'hold-start',
            }
        default:
            return {
                phase: 'idle',
                display: formatDuration(0),
                status: '5s countdown, then times your hold',
                actionLabel: 'Start',
                action: 'hold-start',
            }
    }
}

function stepLabel(step: Step): string {
    return isJogStep(step) ? 'Jog' : `${step.exercise} (set ${step.setNum}/${step.totalSets})`
}

export function setScreenModel(state: SessionState): SetViewModel | null {
    const step = currentStep(state)
    if (step === undefined) return null

    const lastRecord = state.completed[state.completed.length - 1]
    const next = state.queue[state.index + 1]
    const isJogSession = state.routine === null

    const shared = {
        isJogSession,
        clock: formatDuration(state.elapsedS),
        paused: state.paused,
        week: state.week,
        routine: state.routine,
        block: step.block,
        exercise: step.exercise,
        lastCompleted:
            lastRecord === undefined ? null : `${lastRecord.exercise} (${recordToken(lastRecord)})`,
        upNext: next === undefined ? null : stepLabel(next),
        restAfterS: step.restAfter,
        completedCount: state.completed.length,
        rest:
            state.restRemainingS === null
                ? null
                : {
                      remaining: formatDuration(state.restRemainingS),
                      done: state.restRemainingS === 0,
                  },
        history: state.completed.map((record, index) =>
            isJogRecord(record)
                ? {
                      index,
                      label: `#${index + 1} · Jog`,
                      token: formatJogToken(record),
                      isJog: true,
                  }
                : {
                      index,
                      label: `#${index + 1} · ${record.exercise} (set ${record.setNum})`,
                      token: formatSetToken(record),
                      isJog: false,
                  }
        ),
        exceptions: state.exceptions,
    }

    if (isJogStep(step)) {
        const distanceInput = state.jogDistanceInput ?? ''
        const minutesInput = state.jogMinutesInput ?? ''
        const secondsInput = state.jogSecondsInput ?? ''
        const parsed = parseJogInputs(distanceInput, minutesInput, secondsInput)

        return {
            ...shared,
            setNum: 1,
            totalSets: 1,
            repsMin: 0,
            repsMax: 0,
            kind: 'weighted',
            jog: {
                distanceInput,
                minutesInput,
                secondsInput,
                lastJog:
                    state.lastJog === null || state.lastJog === undefined
                        ? null
                        : formatLastJog(state.lastJog),
                pace: parsed === null ? null : formatJogPace(parsed.distanceMi, parsed.durationS),
            },
            holdTimer: null,
            lastSession: null,
            dropNotice: null,
            weight: null,
            reps: 0,
            incrementUp: 0,
            incrementDown: 0,
            weightUnit: 'lb',
            confirmLabel:
                parsed === null ? 'Confirm Jog' : `Confirm Jog · ${formatJogToken(parsed)}`,
            confirmDisabled: parsed === null,
        }
    }

    const kind = loadKindFor(step.exercise)
    const anchor: SnapshotAnchor | undefined = state.anchors[step.exercise.toLowerCase()]

    const weightForSteps = state.weight ?? 0
    const weightUnit = kind === 'hold' ? 's' : 'lb'

    const holdReady =
        kind === 'hold' &&
        state.weight !== null &&
        state.weight > 0 &&
        holdTimerFor(state).phase === 'stopped'

    let confirmLabel = 'Confirm Set'
    if (kind === 'hold') {
        confirmLabel = holdReady ? `Confirm Set · ${state.weight ?? 0}s` : 'Confirm Set'
    } else if (kind === 'bodyweight') {
        confirmLabel = `Confirm Set · bw × ${state.reps}`
    } else if (state.weight !== null) {
        confirmLabel = `Confirm Set · ${state.weight} × ${state.reps}`
    }

    return {
        ...shared,
        setNum: step.setNum,
        totalSets: step.totalSets,
        repsMin: step.repsMin,
        repsMax: step.repsMax,
        kind,
        jog: null,
        holdTimer: kind === 'hold' ? holdTimerModel(state) : null,
        lastSession:
            anchor === undefined || anchor.sets.length === 0 ? null : anchor.sets.join(', '),
        dropNotice: state.dropNotice,
        weight: state.weight,
        reps: state.reps,
        incrementUp: incrementFor(step.exercise, weightForSteps),
        incrementDown: decrementFor(step.exercise, weightForSteps),
        weightUnit,
        confirmLabel,
        confirmDisabled:
            kind === 'weighted' ? state.weight === null : kind === 'hold' ? !holdReady : false,
    }
}

/** `12 of 20 sets` for the finished screen (excludes Jog steps/records). */
export function setsSummary(state: SessionState): { recorded: number; planned: number } {
    return {
        recorded: state.completed.filter(record => !isJogRecord(record)).length,
        planned: state.queue.filter(step => !isJogStep(step)).length,
    }
}

/**
 * Candidate exercises for the ad-hoc picker: common core/ad-hoc movements and
 * exercises last done in an unlabeled session surface first (most recent date
 * on top), followed by the rest of the catalog, filtered by whitespace tokens.
 */
export function adhocCandidates(
    catalog: readonly string[],
    anchors: Record<string, SnapshotAnchor>,
    query = ''
): AdhocCandidate[] {
    const byKey = new Map<string, string>()
    for (const name of catalog) {
        const trimmed = name.trim()
        if (trimmed !== '') byKey.set(trimmed.toLowerCase(), trimmed)
    }
    for (const preset of COMMON_ADHOC) {
        const key = preset.toLowerCase()
        if (!byKey.has(key)) byKey.set(key, preset)
    }

    const commonOrder = new Map<string, number>(
        COMMON_ADHOC.map((name, index) => [name.toLowerCase(), index])
    )
    const tokens = query
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .filter(token => token !== '')

    const matched = [...byKey.entries()]
        .filter(([key]) => tokens.every(token => key.includes(token)))
        .map(([key, name]) => {
            const anchor = anchors[key]
            const commonIndex = commonOrder.get(key)
            const priority = commonIndex !== undefined || anchor?.routine === null
            return {
                key,
                name,
                anchor,
                priority,
                commonIndex: commonIndex ?? Number.MAX_SAFE_INTEGER,
            }
        })

    matched.sort((a, b) => {
        if (a.priority !== b.priority) return a.priority ? -1 : 1
        const aDate = a.anchor?.date ?? ''
        const bDate = b.anchor?.date ?? ''
        if (aDate !== bDate) return aDate > bDate ? -1 : 1
        if (a.commonIndex !== b.commonIndex) return a.commonIndex - b.commonIndex
        return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
    })

    return matched.map(entry => ({
        name: entry.name,
        lastSession:
            entry.anchor === undefined || entry.anchor.sets.length === 0
                ? null
                : entry.anchor.sets.join(', '),
    }))
}
