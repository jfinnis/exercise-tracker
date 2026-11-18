/**
 * Per-exercise metadata for the Guided session (ADR-0014): whether an exercise
 * is loaded with weight, bodyweight, or a timed hold, and the weight step its
 * equipment moves in. Repo data like the Program (ADR-0009) — never SQLite:
 * historical `sets` rows mix unweighted and weighted entries for the same
 * exercise (Tricep Dip, Pullup, WG Pulldown), so load kind and step size cannot
 * be inferred from history.
 *
 * Names are matched case-insensitively with surrounding whitespace trimmed,
 * the same identity rule the parser uses (ADR-0006). Unknown names are weighted
 * with the default step: a new exercise should behave sensibly without a
 * metadata edit.
 */

/** How a set of this exercise is loaded and written in a capture email. */
export type LoadKind = 'weighted' | 'bodyweight' | 'hold'

/** The step for exercises whose equipment doesn't move in 5 lb jumps. */
const DEFAULT_INCREMENT_LB = 5

/**
 * Timed holds: the "weight" column stores seconds and a set is one rep, so a
 * capture line reads `Plank: 60, 50, 40` (ADR-0005).
 */
const HOLDS = new Set(['plank'])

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
])

/**
 * Equipment steps, measured from the user's own performed history as the
 * smallest repeated weight change per exercise. Leg Press and Machine Press are
 * provisional pending a device audit at the gym (ticket 08).
 */
const INCREMENTS_LB: Record<string, number> = {
    'stand leg curl': 10,
    'tricep pushdown': 10,
    'wg pulldown': 10,
    'seated low row': 15,
    'calf press': 15,
    'leg press': 15,
    'machine press': 20,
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

/** The weight step in lbs for an exact exercise name; defaults to 5 lb. */
export function incrementFor(name: string): number {
    return INCREMENTS_LB[key(name)] ?? DEFAULT_INCREMENT_LB
}
