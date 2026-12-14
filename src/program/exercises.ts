/**
 * Per-exercise metadata for the Guided session (ADR-0014): whether an exercise
 * is loaded with weight, bodyweight, or a timed hold, and the weight grid its
 * equipment moves along. Repo data like the Program (ADR-0009) — never SQLite:
 * historical `sets` rows mix unweighted and weighted entries for the same
 * exercise (Tricep Dip, Pullup, WG Pulldown), so load kind and step size cannot
 * be inferred from history.
 *
 * Names are matched case-insensitively with surrounding whitespace trimmed,
 * the same identity rule the parser uses (ADR-0006). Unknown names are weighted
 * on the 5 lb grid: a new exercise should behave sensibly without a metadata
 * edit.
 */

/** How a set of this exercise is loaded and written in a capture email. */
export type LoadKind = 'weighted' | 'bodyweight' | 'hold'

/** A rep prescription: the bottom and top of the expected range. */
export interface RepRange {
    min: number
    max: number
}

/** One stretch of an equipment's weight grid: `step` applies up to `upTo` lbs. */
export interface StepBand {
    /** Inclusive upper bound; omitted on the final band, which is unbounded. */
    upTo?: number
    step: number
}

/**
 * An equipment's available weights. Steps change with load on real stacks (the
 * cable machine runs 5 lb jumps at the bottom and 10 lb jumps above 50), so a
 * step is a function of the current weight, not a constant.
 */
export interface Equipment {
    /** Lowest available weight, when known; stepping never goes below it. */
    min?: number
    /** Highest available weight, when known; stepping never goes above it. */
    max?: number
    /** Ascending bands; the last one is unbounded (no `upTo`). */
    bands: StepBand[]
}

/** Dumbbells (5–50 in 5s) and the barbell (≤ ~280 in 5s) share this grid. */
const FIVE_LB: Equipment = { bands: [{ step: 5 }] }

/**
 * The cable stack: 15–50 lb in 5 lb jumps, then 60–200 in 10s. Used by cable
 * curls, cable cross, the cable bar (recorded as "BB Reverse Curl" — a bar on
 * the cables, not a barbell), the pushdown/kickback stations, and Stand Leg Curl.
 *
 * Stepping is direction-aware at 50: up goes straight to 60, down goes to 45.
 */
const CABLE: Equipment = {
    min: 15,
    max: 200,
    bands: [{ upTo: 50, step: 5 }, { step: 10 }],
}

/** The leg press machine: 25–295 in 15 lb jumps throughout (also runs Calf Press). */
const LEG_PRESS_MACHINE: Equipment = {
    min: 25,
    max: 295,
    bands: [{ step: 15 }],
}

/** The pulldown/row machine: 25–240 in 15 lb jumps throughout. */
const PULLDOWN_ROW_MACHINE: Equipment = {
    min: 25,
    max: 240,
    bands: [{ step: 15 }],
}

/**
 * Rep ranges for exercises whose scheme doesn't follow the Period prescription.
 * Calf Press is a high-rep movement: the book's 13–15/10–12/8–10 never applies,
 * and the user works it in the 30–50 range in every Period. The ab moves are
 * small bodyweight holds/reps that likewise don't fit the Period's rep targets.
 */
const REP_RANGES: Record<string, RepRange> = {
    'calf press': { min: 30, max: 50 },
    'ab rollout': { min: 5, max: 10 },
    'hanging leg raise': { min: 5, max: 10 },
}

/**
 * Timed holds: the "weight" column stores seconds and a set is one rep, so a
 * capture line reads `Plank: 60, 50, 40` (ADR-0005).
 */
const HOLDS = new Set(['plank', 'side plank'])

/** Exercises recorded as `bw` (or bare reps) with no external load. */
const BODYWEIGHT = new Set([
    'pushup',
    'crunches',
    'leg raise',
    'situp',
    'half pushup',
    'v-ups',
    'knee-ins',
    'pullup',
    'side reach',
    'turkish situp',
    'donkey calf raise',
    'ab rollout',
    'hanging leg raise',
])

/**
 * Equipment overrides, from the gym-floor audit (ticket 08, 2026-11-20).
 * Everything not listed rides the 5 lb grid — Machine Press is deliberately
 * absent: it is a last-resort machine and its stack is not tracked.
 */
const EQUIPMENT: Record<string, Equipment> = {
    'cable curl': CABLE,
    'cable cross': CABLE,
    'bb reverse curl': CABLE,
    'tricep pushdown': CABLE,
    'tricep kickback': CABLE,
    'stand leg curl': CABLE,
    'leg press': LEG_PRESS_MACHINE,
    'calf press': LEG_PRESS_MACHINE,
    'seated low row': PULLDOWN_ROW_MACHINE,
    'wg pulldown': PULLDOWN_ROW_MACHINE,
}

function key(name: string): string {
    return name.trim().toLowerCase()
}

/** The load kind for an exact exercise name; defaults to `weighted`. */
export function loadKindFor(name: string): LoadKind {
    const nameKey = key(name)
    if (HOLDS.has(nameKey)) return 'hold'
    if (BODYWEIGHT.has(nameKey)) return 'bodyweight'
    return 'weighted'
}

/** This exercise's own rep range, when the Period's prescription doesn't fit it. */
export function repRangeFor(name: string): RepRange | null {
    return REP_RANGES[key(name)] ?? null
}

/** The weight grid for an exact exercise name; defaults to the 5 lb grid. */
export function equipmentFor(name: string): Equipment {
    return EQUIPMENT[key(name)] ?? FIVE_LB
}

/** The band `weight` falls in; the last band is unbounded. */
function bandFor(equipment: Equipment, weight: number): StepBand {
    for (const band of equipment.bands) {
        if (band.upTo === undefined || weight <= band.upTo) return band
    }
    return equipment.bands[equipment.bands.length - 1] as StepBand
}

/**
 * The upward step from `currentWeight`. The band is chosen by where the move
 * lands, which is what makes 50 → 60 on the cable stack: 51 is in the 10 lb
 * band even though 50 itself is in the 5 lb one.
 */
export function incrementFor(name: string, currentWeight = 0): number {
    return bandFor(equipmentFor(name), currentWeight + 1).step
}

/** The downward step from `currentWeight`: the band the weight is already in. */
export function decrementFor(name: string, currentWeight = 0): number {
    return bandFor(equipmentFor(name), currentWeight).step
}

/**
 * One step along the equipment's grid. Direction-aware (see `incrementFor`) and
 * clamped to the equipment's known bounds, so ± never produces a weight the
 * machine doesn't have. Typed weights are not clamped: the app records what the
 * user says, even off-grid.
 */
export function stepWeight(name: string, currentWeight: number, direction: 1 | -1): number {
    const equipment = equipmentFor(name)
    const step =
        direction === 1 ? incrementFor(name, currentWeight) : decrementFor(name, currentWeight)
    const next = currentWeight + direction * step
    const floor = equipment.min ?? 0
    const ceiling = equipment.max ?? Number.POSITIVE_INFINITY
    return Math.min(ceiling, Math.max(floor, next))
}
