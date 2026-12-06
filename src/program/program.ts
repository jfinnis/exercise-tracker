/**
 * The Program: typed data transcribed from the training book, entered by the
 * user (ADR-0009: plan data lives in the repo, never in SQLite).
 *
 * Shape: one 14-day repeating cycle = six routines (see ROUTINE_ROTATION) plus
 * a rest day. Each routine prescribes a list of superset groups per Period.
 * Within a group you cycle rounds: exercise 1, (rest?) exercise 2, ... then
 * `restBetweenRounds` before starting the group again at set 2, up to `sets`
 * rounds. All rests are seconds; 0 means back-to-back.
 *
 * Routine names are the canonical flat names from GLOSSARY.md — capture emails
 * label sessions with exactly these (case-insensitive per ADR-0008). Exercise
 * names are exact per ADR-0006, so they match the DB catalog verbatim: DB
 * Upright Row, Pushup, DB Lying Leg Curl, …
 */

export type Period = 'A' | 'B' | 'C'

export interface SupersetGroup {
    /** Exercise names, exact per ADR-0006 (same strings as the DB catalog). */
    exercises: string[]
    /** Rounds through the group. */
    sets: number
    /**
     * The bottom of the Period's rep range (ADR-0014). A completed weighted set
     * below this drops the next set by one Increment.
     */
    repsMin: number
    /**
     * The top of the Period's rep range — the number the CLI prints and the
     * Guided session prefills, so `next`/`next --draft` output stays unchanged.
     */
    reps: number
    /** Seconds between the exercises inside one round; 0 = back-to-back. */
    restBetweenExercises: number
    /** Seconds after a full round, before the next round of this group. */
    restBetweenRounds: number
}

export interface Routine {
    /** Canonical name (ROUTINE_ROTATION + capture labels + sessions.routine). */
    name: string
    /** Prescription per Period, as ordered superset groups. */
    periodGroups: Record<Period, SupersetGroup[]>
}

/** Rotation order: one slot per performed program session, then a rest day. */
export const ROUTINE_ROTATION = [
    'Arms A',
    'Arms B',
    'Legs A',
    'Arms C',
    'Arms D',
    'Legs B',
] as const

export type RoutineName = (typeof ROUTINE_ROTATION)[number]

/**
 * Maps a session's `week:` label (1–6 expected) to its Period. Values outside
 * 1–6 (the one-off 2024 break-in weeks 7–13) have no Period: the break-in is
 * outside the Program.
 */
export function periodForWeek(week: number): Period | null {
    if (week >= 1 && week <= 2) return 'A'
    if (week >= 3 && week <= 4) return 'B'
    if (week >= 5 && week <= 6) return 'C'
    return null
}

/**
 * The volume ramp, confirmed against the user's own performed history:
 * - Period A = 3 x 13–15, 60s between exercises and 90s between rounds
 *   (weeks 1–2, 2026-09-27 → 10-08: every exercise at 3 sets targeting 15 reps).
 * - Period B = 4 x 10–12, no rest between the pair, 60s between rounds (weeks
 *   3–4, 2026-10-14 → 10-20: every exercise at 4 sets targeting 12 reps).
 * - Period C = 5 x 8–10, all back-to-back, rest between rounds only.
 *   The 60s round rest is the user-accepted value (rest is shown by `next`,
 *   never captured, so there is nothing to reconcile in history).
 *
 * `reps` is the top of each range and is what the CLI prints; `repsMin` is the
 * bottom and exists only for the Guided session's drop rule (ADR-0014).
 */
function prescription(pairs: [string, string][]): Record<Period, SupersetGroup[]> {
    const pairGroups = (
        sets: number,
        repsMin: number,
        reps: number,
        restIn: number,
        restRound: number
    ) =>
        pairs.map(([a, b]) => ({
            exercises: [a, b],
            sets,
            repsMin,
            reps,
            restBetweenExercises: restIn,
            restBetweenRounds: restRound,
        }))

    return {
        // Period A: 4 blocks of 2, repping ex1 → 60s → ex2 → 90s → round 2.
        A: pairGroups(3, 13, 15, 60, 90),
        // Period B: same blocks, no rest between the pair, 60s between rounds.
        B: pairGroups(4, 10, 12, 0, 60),
        // Period C: 2 blocks of 4 (the typed pairs merged in order), all
        // back-to-back, rest between rounds.
        C: [
            {
                exercises: pairs.slice(0, 2).flat(),
                sets: 5,
                repsMin: 8,
                reps: 10,
                restBetweenExercises: 0,
                restBetweenRounds: 60,
            },
            {
                exercises: pairs.slice(2).flat(),
                sets: 5,
                repsMin: 8,
                reps: 10,
                restBetweenExercises: 0,
                restBetweenRounds: 60,
            },
        ],
    }
}

export const PROGRAM: Routine[] = [
    {
        name: 'Arms A',
        periodGroups: prescription([
            ['DB Row 1A', 'BB Incline Press'],
            ['DB Pullover', 'Pushup'],
            ['WG Pulldown', 'DB Incline Fly'],
            ['DB Ohd Ext', 'Calf Press'],
        ]),
    },
    {
        name: 'Arms B',
        periodGroups: prescription([
            ['Cable Curl', 'DB Lying Ext'],
            ['Conc Curl', 'Tricep Kickback'],
            ['BB Reverse Curl', 'Tricep Dip'],
            ['DB Shoulder Press', 'DB Upright Row'],
        ]),
    },
    {
        name: 'Legs A',
        periodGroups: prescription([
            ['BB Squat', 'DB Lying Leg Curl'],
            ['DB Lunge', 'RDL'],
            ['Leg Press', 'Stand Leg Curl'],
            ['DB Calf Raise 1L', 'Calf Press'],
        ]),
    },
    {
        name: 'Arms C',
        periodGroups: prescription([
            ['DB Row 2A', 'BB Incline Press'],
            ['Seated Low Row', 'Pushup'],
            ['WG Pulldown', 'Cable Cross'],
            ['Bent Lat Raise', 'Calf Press'],
        ]),
    },
    {
        name: 'Arms D',
        periodGroups: prescription([
            ['DB Incline Curl', 'Tricep Pushdown'],
            ['Hammer Curl', 'DB Ohd Ext'],
            ['Preacher Curl', 'DB CG Press'],
            ['Military Press', 'Front2Lat Raise'],
        ]),
    },
    {
        name: 'Legs B',
        periodGroups: prescription([
            ['BB Ballet Squat', 'DB Lunge'],
            ['DB Leg Ext', 'Stand Leg Curl'],
            ['BB Squat', 'DB Lying Leg Curl'],
            ['Bent Lat Raise', 'Calf Press'],
        ]),
    },
]

/** Canonical routine name lookup (case-insensitive, whitespace-tolerant). */
export function routineByName(input: string): RoutineName | null {
    const needle = input.trim().toLowerCase()
    for (const name of ROUTINE_ROTATION) {
        if (name.toLowerCase() === needle) return name
    }
    return null
}
