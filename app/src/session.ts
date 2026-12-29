import { decrementFor, loadKindFor, repRangeFor, stepWeight } from '../../src/program/exercises.ts'
import type { Period, Routine } from '../../src/program/program.ts'
import type { SnapshotAnchor, SnapshotJog } from '../../src/snapshot.ts'
import { parseJogInputs, parseSetToken } from './sets.ts'

/**
 * The Guided session state machine (ADR-0013, ADR-0014). Pure and DOM-free: the
 * UI dispatches actions and renders the returned state, tests drive the same
 * functions with plain objects. The clock is never read here — `tick` receives
 * elapsed seconds — so a session is fully reproducible.
 *
 * The walk is the Program's circuit order: one screen per set, in the order the
 * book supersets the exercises, with the prescribed rest recorded on the step
 * that precedes it. Whole blocks may be reordered before the session starts
 * (the preview screen) or mid-session (the actions drawer); exercises within a
 * block never change order.
 */

/** Rest offered after a one-off ad-hoc set; those exercises have no prescription. */
export const ADHOC_REST_S = 60

/** Seconds to get into position after Start before the hold stopwatch counts. */
export const HOLD_PREP_S = 5

export type HoldTimerPhase = 'idle' | 'countdown' | 'running' | 'stopped'

/** Stopwatch state for a timed hold (Plank, Side Plank). */
export interface HoldTimer {
    phase: HoldTimerPhase
    /** Seconds left in the pre-hold countdown while `phase === 'countdown'`. */
    countdownS: number
    /** Active hold seconds while `phase === 'running'` or `'stopped'`. */
    elapsedS: number
}

function idleHoldTimer(): HoldTimer {
    return { phase: 'idle', countdownS: HOLD_PREP_S, elapsedS: 0 }
}

/** Older persisted sessions predate the stopwatch, so fall back to idle. */
export function holdTimerFor(state: SessionState): HoldTimer {
    return state.holdTimer ?? idleHoldTimer()
}

export interface SetStep {
    kind?: 'set'
    /** 1-based superset block in this session (Program order, as reordered before starting). */
    block: number
    exercise: string
    setNum: number
    totalSets: number
    repsMin: number
    repsMax: number
    /** Seconds of rest after this set; 0 means straight into the next exercise. */
    restAfter: number
}

export interface JogStep {
    kind: 'jog'
    block: number
    exercise: 'Jog'
    restAfter: number
}

export type Step = SetStep | JogStep

export function isJogStep(step: Step): step is JogStep {
    return step.kind === 'jog'
}

export interface SetRecord {
    kind?: 'set'
    exercise: string
    setNum: number
    /** lbs, seconds for a hold, or null for bodyweight. */
    weight: number | null
    isBodyweight: boolean
    isHold: boolean
    reps: number
}

export interface JogRecord {
    kind: 'jog'
    exercise: 'Jog'
    distanceMi: number
    durationS: number
}

export type CompletedRecord = SetRecord | JogRecord

export function isJogRecord(record: CompletedRecord): record is JogRecord {
    return record.kind === 'jog'
}

export interface SessionState {
    /** Null for an ad-hoc Jog session (omits week:/routine:/duration: in email). */
    routine: string | null
    week: number | null
    period: Period | null
    /** e.g. `5x10` — the same volume string the draft subject carries; null for a Jog session. */
    prescription: string | null
    queue: Step[]
    index: number
    completed: CompletedRecord[]
    /** Human-readable deviations, joined into the note prefill. */
    exceptions: string[]
    /** What the user typed; ignored until `noteEdited` is set. */
    note: string
    /** True once the user touched the note, so clearing it really clears it. */
    noteEdited: boolean
    elapsedS: number
    paused: boolean
    restRemainingS: number | null
    /** Stopwatch for a timed hold; resets to idle whenever the current step changes. */
    holdTimer?: HoldTimer
    /** Prefilled/edited weight for the current step; null means "not entered". */
    weight: number | null
    reps: number
    /** Draft treadmill fields for a Jog step, kept raw while typing. */
    jogDistanceInput?: string
    jogMinutesInput?: string
    jogSecondsInput?: string
    lastJog?: SnapshotJog | null
    dropNotice: string | null
    finished: boolean
    anchors: Record<string, SnapshotAnchor>
}

export interface StartInput {
    routine: Routine
    week: number
    period: Period
    anchors: Record<string, SnapshotAnchor>
    /**
     * 0-based group indices in the order to perform them (chosen on the preview
     * screen). Blocks stay intact; omitted or invalid falls back to Program
     * order.
     */
    blockOrder?: number[]
}

export interface StartJogInput {
    anchors: Record<string, SnapshotAnchor>
    lastJog?: SnapshotJog | null
}

/** `5x10` (or `3x15+4x12` if a Routine ever mixes volumes within a Period). */
export function prescriptionFor(routine: Routine, period: Period): string {
    const groups = routine.periodGroups[period]
    return [...new Set(groups.map(group => `${group.sets}x${group.reps}`))].join('+')
}

/**
 * Today's block order as a permutation of 0-based group indices. Anything
 * missing, the wrong length, duplicated, or out of range falls back to Program
 * order rather than dropping a block.
 */
export function normalizeBlockOrder(count: number, order?: readonly number[]): number[] {
    const natural = Array.from({ length: count }, (_, index) => index)
    if (order === undefined || order.length !== count) return natural
    const seen = new Set<number>()
    for (const index of order) {
        if (!Number.isInteger(index) || index < 0 || index >= count || seen.has(index)) {
            return natural
        }
        seen.add(index)
    }
    return [...order]
}

/**
 * Move the block at `from` to the gap next to the block currently at `to`.
 * Used by both the pre-session order and, later, mid-session block moves. With
 * `placeAfter`, the moved block lands after `to`; otherwise before it.
 */
export function moveBlock(
    order: readonly number[],
    from: number,
    to: number,
    placeAfter: boolean
): number[] {
    if (from < 0 || from >= order.length || to < 0 || to >= order.length || from === to) {
        return [...order]
    }
    const next = [...order]
    const [moved] = next.splice(from, 1)
    if (moved === undefined) return [...order]
    let insertAt = to
    if (from < to) insertAt -= 1
    if (placeAfter) insertAt += 1
    next.splice(insertAt, 0, moved)
    return next
}

/**
 * One step per set in circuit order. Within a group, every exercise in a round
 * is followed by `restBetweenExercises`, except the last, which gets
 * `restBetweenRounds` — so Period A rests after both exercises of a pair while
 * Periods B/C go straight from the first exercise to the second.
 *
 * `blockOrder` reorders whole blocks without changing their contents; block
 * numbers reflect the performed order (the first block you do is Block 1).
 */
export function buildQueue(
    routine: Routine,
    period: Period,
    blockOrder?: readonly number[]
): SetStep[] {
    const groups = routine.periodGroups[period]
    const steps: SetStep[] = []
    normalizeBlockOrder(groups.length, blockOrder).forEach((groupIndex, position) => {
        const group = groups[groupIndex]
        if (group === undefined) return
        for (let round = 1; round <= group.sets; round++) {
            group.exercises.forEach((exercise, exerciseIndex) => {
                const lastOfRound = exerciseIndex === group.exercises.length - 1
                const range = repRangeFor(exercise)
                steps.push({
                    block: position + 1,
                    exercise,
                    setNum: round,
                    totalSets: group.sets,
                    repsMin: range?.min ?? group.repsMin,
                    repsMax: range?.max ?? group.reps,
                    restAfter: lastOfRound ? group.restBetweenRounds : group.restBetweenExercises,
                })
            })
        }
    })
    return steps
}

export function currentStep(state: SessionState): Step | undefined {
    return state.queue[state.index]
}

export function completedJogs(state: SessionState): JogRecord[] {
    return state.completed.filter(isJogRecord)
}

/** The most recent completed set of this exercise in this session, if any. */
function priorSet(state: SessionState, exercise: string): SetRecord | null {
    for (let i = state.completed.length - 1; i >= 0; i--) {
        const record = state.completed[i]
        if (record !== undefined && !isJogRecord(record) && record.exercise === exercise) {
            return record
        }
    }
    return null
}

/** Keep a prior rep count inside the step's range, else prefill its top. */
function prefilledReps(reps: number, step: SetStep): number {
    return reps >= step.repsMin ? Math.min(reps, step.repsMax) : step.repsMax
}

/**
 * Set the weight/reps for whatever step is at `index`, per the prefill chain:
 * the prior set of this exercise today (with the rep-range drop), else the
 * anchor's first set, else nothing. Reps carry a prior value inside the
 * current Period's range, otherwise they prefill its top — never above it.
 * Bodyweight and holds carry their prior value and never drop.
 */
export function prefill(state: SessionState): SessionState {
    const step = state.queue[state.index]
    if (step === undefined) {
        return { ...state, finished: true, restRemainingS: null, dropNotice: null }
    }
    if (isJogStep(step)) {
        return { ...state, weight: null, reps: 0, dropNotice: null, holdTimer: idleHoldTimer() }
    }

    const kind = loadKindFor(step.exercise)
    const next: SessionState = { ...state, dropNotice: null, holdTimer: idleHoldTimer() }

    if (kind === 'bodyweight') {
        next.weight = null
        next.reps = step.repsMax
        return next
    }

    if (kind === 'hold') {
        // Holds are timed with the stopwatch; the previous session's seconds are
        // shown only as history, never prefilled as this set's result.
        next.weight = null
        next.reps = 1
        return next
    }

    const prior = priorSet(state, step.exercise)
    const anchor = state.anchors[step.exercise.toLowerCase()]
    const anchorSet =
        anchor?.sets[0] === undefined ? null : parseSetToken(anchor.sets[0], 'weighted')

    if (prior !== null && prior.weight !== null) {
        if (prior.reps < step.repsMin) {
            next.weight = stepWeight(step.exercise, prior.weight, -1)
            next.dropNotice = `Prior set ${prior.reps} reps (< ${step.repsMin}) → −${decrementFor(
                step.exercise,
                prior.weight
            )} lb`
        } else {
            next.weight = prior.weight
        }
        // A set that met the range sets the expectation for the next one; a
        // short set falls back to the prescribed target (the weight just
        // dropped, so the target is the point of the next set). Reps never
        // prefill above the current Period's top of range: an anchor from
        // another Period (e.g. 15 reps in Period A) is clamped to repsMax.
        next.reps = prefilledReps(prior.reps, step)
    } else {
        next.weight = anchorSet?.weight ?? null
        next.reps = anchorSet === null ? step.repsMax : prefilledReps(anchorSet.reps, step)
    }
    return next
}

/** Build a fresh session and prefill its first set. */
export function startSession(input: StartInput): SessionState {
    const queue = buildQueue(input.routine, input.period, input.blockOrder)
    const state: SessionState = {
        routine: input.routine.name,
        week: input.week,
        period: input.period,
        prescription: prescriptionFor(input.routine, input.period),
        queue,
        index: 0,
        completed: [],
        exceptions: [],
        note: '',
        noteEdited: false,
        elapsedS: 0,
        paused: false,
        restRemainingS: null,
        holdTimer: idleHoldTimer(),
        weight: null,
        reps: 0,
        dropNotice: null,
        finished: false,
        anchors: input.anchors,
    }
    return prefill(state)
}

/**
 * Start an ad-hoc Jogging session: a single `Jog` step at the end of the queue,
 * with no Routine or Week label so `next` ignores it (ADR-0008). Ad-hoc sets
 * (e.g. Hanging Leg Raise) splice in front of `Jog` via `insertAdhocExercise`.
 */
export function startJogSession(input: StartJogInput): SessionState {
    const state: SessionState = {
        routine: null,
        week: null,
        period: null,
        prescription: null,
        queue: [{ kind: 'jog', block: 1, exercise: 'Jog', restAfter: 0 }],
        index: 0,
        completed: [],
        exceptions: [],
        note: '',
        noteEdited: false,
        elapsedS: 0,
        paused: false,
        restRemainingS: null,
        holdTimer: idleHoldTimer(),
        weight: null,
        reps: 0,
        jogDistanceInput: '',
        jogMinutesInput: '',
        jogSecondsInput: '',
        lastJog: input.lastJog ?? null,
        dropNotice: null,
        finished: false,
        anchors: input.anchors,
    }
    return prefill(state)
}

/** Update the draft treadmill fields on the current Jog step. */
export function setJogInputs(
    state: SessionState,
    change: { distance?: string; minutes?: string; seconds?: string }
): SessionState {
    return {
        ...state,
        jogDistanceInput: change.distance ?? state.jogDistanceInput ?? '',
        jogMinutesInput: change.minutes ?? state.jogMinutesInput ?? '',
        jogSecondsInput: change.seconds ?? state.jogSecondsInput ?? '',
    }
}

/** Record the current set or jog, start the prescribed rest, and advance. */
export function confirm(state: SessionState): SessionState {
    const step = state.queue[state.index]
    if (step === undefined || state.finished) return state

    if (isJogStep(step)) {
        const parsed = parseJogInputs(
            state.jogDistanceInput ?? '',
            state.jogMinutesInput ?? '',
            state.jogSecondsInput ?? ''
        )
        if (parsed === null) return state
        const record: JogRecord = {
            kind: 'jog',
            exercise: 'Jog',
            distanceMi: parsed.distanceMi,
            durationS: parsed.durationS,
        }
        const advanced: SessionState = {
            ...state,
            completed: [...state.completed, record],
            index: state.index + 1,
            restRemainingS: step.restAfter > 0 ? step.restAfter : null,
            jogDistanceInput: '',
            jogMinutesInput: '',
            jogSecondsInput: '',
            dropNotice: null,
        }
        if (advanced.index >= advanced.queue.length) {
            return { ...advanced, finished: true, restRemainingS: null }
        }
        return prefill(advanced)
    }

    const kind = loadKindFor(step.exercise)
    // A weighted set with no weight, or a hold with no stopped stopwatch time,
    // cannot be written in the capture grammar; the UI disables Confirm in these
    // states, and this guard keeps the machine honest if it is called anyway.
    if (kind === 'weighted' && state.weight === null) return state
    if (kind === 'hold' && (state.weight === null || state.weight <= 0)) return state

    const record: SetRecord = {
        exercise: step.exercise,
        setNum: step.setNum,
        weight: kind === 'bodyweight' ? null : state.weight,
        isBodyweight: kind === 'bodyweight',
        isHold: kind === 'hold',
        reps: kind === 'hold' ? 1 : state.reps,
    }

    const advanced: SessionState = {
        ...state,
        completed: [...state.completed, record],
        index: state.index + 1,
        restRemainingS: step.restAfter > 0 ? step.restAfter : null,
        dropNotice: null,
    }

    if (advanced.index >= advanced.queue.length) {
        return { ...advanced, finished: true, restRemainingS: null }
    }
    return prefill(advanced)
}

/** ± one equipment step; from "nothing entered" the first press starts at a real weight. */
export function stepWeightBy(state: SessionState, direction: 1 | -1): SessionState {
    const step = state.queue[state.index]
    if (step === undefined || isJogStep(step)) return state
    if (state.weight === null) {
        return direction === 1 ? { ...state, weight: stepWeight(step.exercise, 0, 1) } : state
    }
    return { ...state, weight: stepWeight(step.exercise, state.weight, direction) }
}

/** Typed weights are recorded verbatim — they may be off the equipment's grid. */
export function setWeight(state: SessionState, weight: number): SessionState {
    return Number.isFinite(weight) ? { ...state, weight: Math.max(0, weight) } : state
}

export function stepRepsBy(state: SessionState, direction: 1 | -1): SessionState {
    return { ...state, reps: Math.max(1, state.reps + direction) }
}

export function setReps(state: SessionState, reps: number): SessionState {
    return Number.isFinite(reps) ? { ...state, reps: Math.max(1, Math.round(reps)) } : state
}

export function togglePause(state: SessionState): SessionState {
    return { ...state, paused: !state.paused }
}

/** Advance a hold stopwatch by whole seconds, carrying countdown overflow into the hold. */
function advanceHoldTimer(state: SessionState, seconds: number): HoldTimer {
    const timer = holdTimerFor(state)
    const step = state.queue[state.index]
    if (step === undefined || isJogStep(step) || loadKindFor(step.exercise) !== 'hold') {
        return timer
    }
    if (timer.phase === 'countdown') {
        const remaining = timer.countdownS - seconds
        if (remaining > 0) return { ...timer, countdownS: remaining }
        return { phase: 'running', countdownS: 0, elapsedS: timer.elapsedS - remaining }
    }
    if (timer.phase === 'running') {
        return { ...timer, elapsedS: timer.elapsedS + seconds }
    }
    return timer
}

/**
 * Advance the clocks by `seconds`. Pausing freezes the workout clock, the rest
 * countdown and any hold stopwatch; paused time never reaches `duration:`
 * (ADR-0012).
 */
export function tick(state: SessionState, seconds = 1): SessionState {
    if (state.finished) return state
    if (state.paused) return state
    const restAfter =
        state.restRemainingS === null ? null : Math.max(0, state.restRemainingS - seconds)
    return {
        ...state,
        elapsedS: state.elapsedS + seconds,
        restRemainingS: restAfter,
        holdTimer: advanceHoldTimer(state, seconds),
    }
}

/**
 * Start the hold stopwatch: a 5-second prep countdown (grey/pending) runs first,
 * then the stopwatch counts up (green) until `stopHoldTimer`.
 */
export function startHoldTimer(state: SessionState): SessionState {
    const step = state.queue[state.index]
    if (step === undefined || isJogStep(step) || loadKindFor(step.exercise) !== 'hold') return state
    const timer = holdTimerFor(state)
    if (timer.phase === 'countdown' || timer.phase === 'running') return state
    return {
        ...state,
        weight: null,
        holdTimer: { phase: 'countdown', countdownS: HOLD_PREP_S, elapsedS: 0 },
    }
}

/** Abort the prep countdown before the hold starts, leaving the set unrecorded. */
export function cancelHoldTimer(state: SessionState): SessionState {
    if (holdTimerFor(state).phase !== 'countdown') return state
    return { ...state, weight: null, holdTimer: idleHoldTimer() }
}

/** Stop an active hold: its elapsed seconds become the set's value for Confirm. */
export function stopHoldTimer(state: SessionState): SessionState {
    const step = state.queue[state.index]
    if (step === undefined || isJogStep(step) || loadKindFor(step.exercise) !== 'hold') return state
    const timer = holdTimerFor(state)
    if (timer.phase !== 'running') return state
    return {
        ...state,
        weight: timer.elapsedS,
        holdTimer: { phase: 'stopped', countdownS: 0, elapsedS: timer.elapsedS },
    }
}

export function adjustRest(state: SessionState, deltaSeconds: number): SessionState {
    if (state.restRemainingS === null) return state
    return { ...state, restRemainingS: Math.max(0, state.restRemainingS + deltaSeconds) }
}

export function clearRest(state: SessionState): SessionState {
    return { ...state, restRemainingS: null }
}

/** Mark the session complete; recorded sets and elapsed time are untouched. */
export function finish(state: SessionState): SessionState {
    return { ...state, finished: true, restRemainingS: null }
}

function withException(state: SessionState, phrase: string): string[] {
    return [...state.exceptions, phrase]
}

/**
 * Swap the exercise for the rest of the session (machine busy). Only steps at or
 * after the current one change, so already-performed sets keep their name.
 */
export function substituteExercise(state: SessionState, replacement: string): SessionState {
    const step = state.queue[state.index]
    if (step === undefined || isJogStep(step) || replacement.trim() === '') return state
    const queue = state.queue.map((candidate, i) =>
        i >= state.index && !isJogStep(candidate) && candidate.exercise === step.exercise
            ? { ...candidate, exercise: replacement.trim() }
            : candidate
    )
    const next: SessionState = {
        ...state,
        queue,
        exceptions:
            state.routine === null
                ? state.exceptions
                : withException(state, `${step.exercise} → ${replacement.trim()}`),
    }
    return prefill(next)
}

/** One block with work still ahead of it, for the mid-session reorder sheet. */
export interface RemainingBlock {
    /** Stable block id from the queue (its number in the pre-session order). */
    block: number
    exercises: string[]
    sets: number
    repsMin: number
    repsMax: number
    /** True when some sets of this block are already recorded today. */
    inProgress: boolean
}

/**
 * The blocks from the current step onward, in the order they will be performed.
 * A block appears once no matter how many of its sets remain; exercise names are
 * deduplicated but keep their Program order. Blocks already finished are gone.
 */
export function remainingBlocks(state: SessionState): RemainingBlock[] {
    const blocks = new Map<number, RemainingBlock>()
    const order: number[] = []
    for (let i = state.index; i < state.queue.length; i++) {
        const step = state.queue[i]
        if (step === undefined || isJogStep(step)) continue
        let block = blocks.get(step.block)
        if (block === undefined) {
            block = {
                block: step.block,
                exercises: [],
                sets: step.totalSets,
                repsMin: step.repsMin,
                repsMax: step.repsMax,
                inProgress: false,
            }
            blocks.set(step.block, block)
            order.push(step.block)
        }
        if (!block.exercises.includes(step.exercise)) block.exercises.push(step.exercise)
    }

    const started = new Set<number>()
    for (let i = 0; i < state.index; i++) {
        const step = state.queue[i]
        if (step !== undefined && !isJogStep(step)) started.add(step.block)
    }
    return order.map(id => {
        const block = blocks.get(id)
        if (block === undefined) throw new Error(`missing block ${id}`)
        return { ...block, inProgress: started.has(id) }
    })
}

/** Whether `order` is a permutation of `values` (same members, no repeats). */
function isPermutation<T>(values: readonly T[], order: readonly T[]): boolean {
    if (order.length !== values.length) return false
    const available = new Set(values)
    const seen = new Set<T>()
    for (const value of order) {
        if (!available.has(value) || seen.has(value)) return false
        seen.add(value)
    }
    return true
}

/**
 * Reorder the blocks still ahead of the current step. The queue prefix keeps
 * the already-performed sets and their step order untouched; each block's
 * remaining steps move together. `order` lists the block ids in the desired
 * sequence and must be a permutation of the remaining blocks.
 */
export function reorderRemainingBlocks(
    state: SessionState,
    order: readonly number[]
): SessionState {
    const remaining = remainingBlocks(state).map(block => block.block)
    if (!isPermutation(remaining, order)) return state

    const byBlock = new Map<number, Step[]>()
    const trailingJogs: JogStep[] = []
    for (let i = state.index; i < state.queue.length; i++) {
        const step = state.queue[i]
        if (step === undefined) continue
        if (isJogStep(step)) {
            trailingJogs.push(step)
            continue
        }
        const steps = byBlock.get(step.block)
        if (steps === undefined) {
            byBlock.set(step.block, [step])
        } else {
            steps.push(step)
        }
    }

    const reordered: Step[] = []
    for (const id of order) {
        const steps = byBlock.get(id)
        if (steps !== undefined) reordered.push(...steps)
    }
    reordered.push(...trailingJogs)
    return prefill({
        ...state,
        queue: [...state.queue.slice(0, state.index), ...reordered],
    })
}

/**
 * Insert a one-off exercise right now (Plank, Crunches, Hanging Leg Raise) —
 * standalone, not folded into the circuit; whatever was at `index` (the rest of
 * the circuit, or the trailing Jog) resumes afterwards.
 */
export function insertAdhocExercise(state: SessionState, name: string, sets: number): SessionState {
    const trimmed = name.trim()
    if (trimmed === '' || sets < 1) return state
    const step = state.queue[state.index]
    const setStep = step !== undefined && !isJogStep(step) ? step : undefined
    const customRange = repRangeFor(trimmed)
    const repsMin = customRange?.min ?? setStep?.repsMin ?? 8
    const repsMax = customRange?.max ?? setStep?.repsMax ?? 12
    const totalSets = Math.floor(sets)
    const inserted: SetStep[] = Array.from({ length: totalSets }, (_, index) => ({
        block: step?.block ?? 1,
        exercise: trimmed,
        setNum: index + 1,
        totalSets,
        repsMin,
        repsMax,
        restAfter: ADHOC_REST_S,
    }))
    const next: SessionState = {
        ...state,
        queue: [
            ...state.queue.slice(0, state.index),
            ...inserted,
            ...state.queue.slice(state.index),
        ],
    }
    return prefill(next)
}

/** Drop the remaining steps of this exercise (or Jog) for today. */
export function skipExercise(state: SessionState): SessionState {
    const step = state.queue[state.index]
    if (step === undefined) return state
    const queue = state.queue.filter(
        (candidate, i) => i < state.index || candidate.exercise !== step.exercise
    )
    const next: SessionState = {
        ...state,
        queue,
        exceptions:
            state.routine === null
                ? state.exceptions
                : withException(state, `skipped ${step.exercise}`),
    }
    return prefill(next)
}

/**
 * Fix an already-recorded set. Edits never rewrite other records, but they do
 * refresh the on-screen prefill when the edited exercise is the current one.
 */
export function editCompleted(
    state: SessionState,
    completedIndex: number,
    change: { weight?: number | null; reps?: number }
): SessionState {
    const existing = state.completed[completedIndex]
    if (existing === undefined || isJogRecord(existing)) return state
    const edited: SetRecord = {
        ...existing,
        weight: existing.isHold ? existing.weight : (change.weight ?? existing.weight),
        reps: existing.isHold ? 1 : Math.max(1, change.reps ?? existing.reps),
    }
    const completed = state.completed.map((record, i) => (i === completedIndex ? edited : record))
    const next = { ...state, completed }
    const step = state.queue[state.index]
    return step !== undefined && !isJogStep(step) && step.exercise === edited.exercise
        ? prefill(next)
        : next
}

/** Fix an already-recorded Jog in completed history. */
export function editCompletedJog(
    state: SessionState,
    completedIndex: number,
    change: { distanceMi: number; durationS: number }
): SessionState {
    const existing = state.completed[completedIndex]
    if (existing === undefined || !isJogRecord(existing)) return state
    const edited: JogRecord = {
        ...existing,
        distanceMi: change.distanceMi,
        durationS: change.durationS,
    }
    const completed = state.completed.map((record, i) => (i === completedIndex ? edited : record))
    return { ...state, completed }
}

/**
 * Step back one confirmed set or jog. Queue-editing exceptions (skip/substitute)
 * are not rewound — the note already records them — but the item itself is
 * un-recorded, and an undone Jog restores its draft inputs.
 */
export function undoLastSet(state: SessionState): SessionState {
    if (state.completed.length === 0) return state
    const undone = state.completed[state.completed.length - 1]
    const completed = state.completed.slice(0, -1)
    const index = Math.max(0, state.index - 1)
    const restoredJog =
        undone !== undefined && isJogRecord(undone)
            ? {
                  jogDistanceInput: String(undone.distanceMi),
                  jogMinutesInput: String(Math.floor(undone.durationS / 60)),
                  jogSecondsInput: String(undone.durationS % 60).padStart(2, '0'),
              }
            : {}
    return prefill({
        ...state,
        ...restoredJog,
        completed,
        index,
        finished: false,
        restRemainingS: null,
    })
}

/**
 * Undo a premature finish (hold-to-finish mis-tap). No-op once every set was
 * recorded: `prefill` immediately finishes again when the queue is exhausted.
 */
export function resume(state: SessionState): SessionState {
    return prefill({ ...state, finished: false })
}
