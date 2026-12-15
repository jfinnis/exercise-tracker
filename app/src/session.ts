import { decrementFor, loadKindFor, repRangeFor, stepWeight } from '../../src/program/exercises.ts'
import type { Period, Routine } from '../../src/program/program.ts'
import type { SnapshotAnchor } from '../../src/snapshot.ts'
import { parseSetToken } from './sets.ts'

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

export interface Step {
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

export interface SetRecord {
    exercise: string
    setNum: number
    /** lbs, seconds for a hold, or null for bodyweight. */
    weight: number | null
    isBodyweight: boolean
    isHold: boolean
    reps: number
}

export interface SessionState {
    routine: string
    week: number
    period: Period
    /** e.g. `5x10` — the same volume string the draft subject carries. */
    prescription: string
    queue: Step[]
    index: number
    completed: SetRecord[]
    /** Human-readable deviations, joined into the note prefill. */
    exceptions: string[]
    /** What the user typed; ignored until `noteEdited` is set. */
    note: string
    /** True once the user touched the note, so clearing it really clears it. */
    noteEdited: boolean
    elapsedS: number
    paused: boolean
    restRemainingS: number | null
    /** Prefilled/edited weight for the current step; null means "not entered". */
    weight: number | null
    reps: number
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
): Step[] {
    const groups = routine.periodGroups[period]
    const steps: Step[] = []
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

/** The most recent completed set of this exercise in this session, if any. */
function priorSet(state: SessionState, exercise: string): SetRecord | null {
    for (let i = state.completed.length - 1; i >= 0; i--) {
        const record = state.completed[i]
        if (record !== undefined && record.exercise === exercise) return record
    }
    return null
}

/** The opening weight from the last Session containing this exercise. */
function anchoredWeight(anchor: SnapshotAnchor | undefined, exercise: string): number | null {
    const first = anchor?.sets[0]
    if (first === undefined) return null
    const parsed = parseSetToken(first, loadKindFor(exercise))
    return parsed?.weight ?? null
}

/** Keep a prior rep count inside the step's range, else prefill its top. */
function prefilledReps(reps: number, step: Step): number {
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

    const kind = loadKindFor(step.exercise)
    const next: SessionState = { ...state, dropNotice: null }

    if (kind === 'bodyweight') {
        next.weight = null
        next.reps = step.repsMax
        return next
    }

    if (kind === 'hold') {
        next.weight =
            priorSet(state, step.exercise)?.weight ??
            anchoredWeight(state.anchors[step.exercise.toLowerCase()], step.exercise)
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
        weight: null,
        reps: 0,
        dropNotice: null,
        finished: false,
        anchors: input.anchors,
    }
    return prefill(state)
}

/** Record the current set, start the prescribed rest, and advance. */
export function confirm(state: SessionState): SessionState {
    const step = state.queue[state.index]
    if (step === undefined || state.finished) return state

    const kind = loadKindFor(step.exercise)
    // A weighted set with no weight cannot be written in the capture grammar;
    // the UI disables Confirm in this state, and this guard keeps the machine
    // honest if it is called anyway.
    if (kind === 'weighted' && state.weight === null) return state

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
    if (step === undefined) return state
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

/**
 * Advance the clocks by `seconds`. Pausing freezes both the workout clock and
 * the rest countdown; paused time never reaches `duration:` (ADR-0012).
 */
export function tick(state: SessionState, seconds = 1): SessionState {
    if (state.finished) return state
    if (state.paused) return state
    const restAfter =
        state.restRemainingS === null ? null : Math.max(0, state.restRemainingS - seconds)
    return { ...state, elapsedS: state.elapsedS + seconds, restRemainingS: restAfter }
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
    if (step === undefined || replacement.trim() === '') return state
    const queue = state.queue.map((candidate, i) =>
        i >= state.index && candidate.exercise === step.exercise
            ? { ...candidate, exercise: replacement.trim() }
            : candidate
    )
    const next: SessionState = {
        ...state,
        queue,
        exceptions: withException(state, `${step.exercise} → ${replacement.trim()}`),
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
        if (step === undefined) continue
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
        if (step !== undefined) started.add(step.block)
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
    for (let i = state.index; i < state.queue.length; i++) {
        const step = state.queue[i]
        if (step === undefined) continue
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
    return prefill({
        ...state,
        queue: [...state.queue.slice(0, state.index), ...reordered],
    })
}

/**
 * Insert a one-off exercise right now (Plank, Crunches) — standalone, not
 * folded into the circuit; the circuit resumes where it left off afterwards.
 */
export function insertAdhocExercise(state: SessionState, name: string, sets: number): SessionState {
    const trimmed = name.trim()
    if (trimmed === '' || sets < 1) return state
    const step = state.queue[state.index]
    const inserted: Step[] = Array.from({ length: Math.floor(sets) }, (_, index) => ({
        block: step?.block ?? 1,
        exercise: trimmed,
        setNum: index + 1,
        totalSets: Math.floor(sets),
        repsMin: step?.repsMin ?? 8,
        repsMax: step?.repsMax ?? 10,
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

/** Drop the remaining sets of this exercise for today. */
export function skipExercise(state: SessionState): SessionState {
    const step = state.queue[state.index]
    if (step === undefined) return state
    const queue = state.queue.filter(
        (candidate, i) => i < state.index || candidate.exercise !== step.exercise
    )
    const next: SessionState = {
        ...state,
        queue,
        exceptions: withException(state, `skipped ${step.exercise}`),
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
    if (existing === undefined) return state
    const edited: SetRecord = {
        ...existing,
        weight: existing.isHold ? existing.weight : (change.weight ?? existing.weight),
        reps: existing.isHold ? 1 : Math.max(1, change.reps ?? existing.reps),
    }
    const completed = state.completed.map((record, i) => (i === completedIndex ? edited : record))
    const next = { ...state, completed }
    const step = state.queue[state.index]
    return step !== undefined && step.exercise === edited.exercise ? prefill(next) : next
}

/**
 * Step back one set. Queue-editing exceptions (skip/substitute) are not
 * rewound — the note already records them — but the set itself is un-recorded.
 */
export function undoLastSet(state: SessionState): SessionState {
    if (state.completed.length === 0) return state
    const completed = state.completed.slice(0, -1)
    const index = Math.max(0, state.index - 1)
    return prefill({
        ...state,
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
