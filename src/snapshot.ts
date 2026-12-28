import type { Database } from 'bun:sqlite'
import type { NextResult } from './next.ts'
import { type Equipment, equipmentFor, type LoadKind, loadKindFor } from './program/exercises.ts'
import { type Period, PROGRAM, type Routine, type RoutineName } from './program/program.ts'

/**
 * The read-only bundle `next --app` publishes for the Guided session app
 * (ADR-0013). It is the app's entire world: the Program, the derived position,
 * per-exercise metadata, and the most recent performed sets for every exercise
 * (used to anchor opening weights and to show "last time" context). It carries
 * no body weights and no mail credentials.
 *
 * Plain JSON, shared by shape with the app: change it here first.
 */

/** The derivable half of `next`'s outcome; every other kind refuses to publish. */
export type SnapshotPlan = Extract<NextResult, { kind: 'next' }>

export interface SnapshotPosition {
    routine: RoutineName
    week: number
    period: Period
    origin: 'derived' | 'forced'
    /** The labeled session this was derived from, when it was derived (ADR-0008). */
    from?: { date: string; routine: string; week: number | null }
}

/** Where one exercise left off: the most recent Session containing it, any Routine. */
export interface SnapshotAnchor {
    date: string
    routine: string | null
    /** Capture-grammar set tokens in performed order, e.g. `['50x10', '45x9']`. */
    sets: string[]
}

export interface SnapshotExercise {
    name: string
    loadKind: LoadKind
    /** The equipment's weight grid, so the app can step without importing code. */
    equipment: Equipment
}

/** The most recent recorded Jog, used for "last jog" context on a Jogging session. */
export interface SnapshotJog {
    date: string
    distanceMi: number | null
    durationS: number
}

export interface Snapshot {
    /** ISO timestamp of the publish; the app warns when this is old. */
    generatedAt: string
    derived: SnapshotPosition
    /** Every Routine, every Period, including each group's `repsMin`–`reps` range. */
    program: Routine[]
    /** Keyed by lowercased exact exercise name (ADR-0006 identity). */
    anchors: Record<string, SnapshotAnchor>
    catalog: SnapshotExercise[]
    /** Optional so older cached snapshots without `lastJog` still load cleanly. */
    lastJog?: SnapshotJog | null
}

interface SetRow {
    weight: number | null
    isBodyweight: number
    reps: number
}

/**
 * One set as the capture grammar writes it (ADR-0005). A hold's weight column
 * holds seconds and its set is a single rep, so it renders bare (`60`).
 * Returns null for a row that cannot be expressed at all — a weighted set with
 * no weight — so a bad historical row never poisons the snapshot.
 */
export function formatAnchorSet(row: SetRow, loadKind: LoadKind): string | null {
    if (loadKind === 'hold') {
        return row.weight === null ? null : String(row.weight)
    }
    // Metadata wins for bodyweight exercises whose history has stray weighted
    // rows, and the row's own flag wins for a weighted exercise done unloaded
    // (a mixed history like Tricep Dip).
    if (loadKind === 'bodyweight' || row.isBodyweight === 1) {
        return row.reps === 1 ? 'bw' : `bwx${row.reps}`
    }
    if (row.weight === null) return null
    return `${row.weight}x${row.reps}`
}

interface ExerciseRow {
    id: number
    name: string
}

interface LatestSessionRow {
    id: number
    date: string
    routine: string | null
}

/**
 * Assemble the Snapshot from the database and a derivable `next` result. Pure:
 * the timestamp is passed in, so tests are deterministic and the deployment is
 * the only side effect left to the caller.
 */
export function buildSnapshot(db: Database, plan: SnapshotPlan, generatedAt: string): Snapshot {
    const exercises = db
        .query('SELECT id, name FROM exercises ORDER BY name COLLATE NOCASE')
        .all() as ExerciseRow[]

    // The most recent Session containing this exercise — deliberately not the
    // most recent Session of its Routine: a substituted exercise must
    // still anchor from whenever it was last actually performed (ADR-0010's
    // "don't resurrect" rule applies only to the draft's opening line).
    const latestSession = db.query(`
        SELECT s.id AS id, s.date AS date, s.routine AS routine
        FROM sessions s
        JOIN sets st ON st.session_id = s.id
        WHERE st.exercise_id = ?1
        ORDER BY s.date DESC, s.id DESC
        LIMIT 1
    `)
    const sessionSets = db.query(`
        SELECT st.weight AS weight, st.is_bodyweight AS isBodyweight, st.reps AS reps
        FROM sets st
        WHERE st.exercise_id = ?1 AND st.session_id = ?2
        ORDER BY st.id
    `)

    const anchors: Record<string, SnapshotAnchor> = {}
    const catalog: SnapshotExercise[] = []

    for (const exercise of exercises) {
        const loadKind = loadKindFor(exercise.name)
        catalog.push({
            name: exercise.name,
            loadKind,
            equipment: equipmentFor(exercise.name),
        })

        const session = latestSession.get(exercise.id) as LatestSessionRow | null
        if (session === null) continue

        const rows = sessionSets.all(exercise.id, session.id) as SetRow[]
        const sets = rows
            .map(row => formatAnchorSet(row, loadKind))
            .filter((token): token is string => token !== null)
        if (sets.length === 0) continue

        anchors[exercise.name.toLowerCase()] = {
            date: session.date,
            routine: session.routine,
            sets,
        }
    }

    const latestJog = db
        .query(`
            SELECT s.date AS date, j.distance_mi AS distanceMi, j.duration_s AS durationS
            FROM jogs j
            JOIN sessions s ON s.id = j.session_id
            WHERE j.duration_s IS NOT NULL
            ORDER BY s.date DESC, s.id DESC, j.id DESC
            LIMIT 1
        `)
        .get() as SnapshotJog | null

    return {
        generatedAt,
        derived: {
            routine: plan.routine,
            week: plan.week,
            period: plan.period,
            origin: plan.origin,
            ...(plan.from === undefined ? {} : { from: plan.from }),
        },
        program: PROGRAM,
        anchors,
        catalog,
        lastJog: latestJog,
    }
}

/** Stable, diffable JSON: `next --app` writes this exact text to `snapshot.json`. */
export function serializeSnapshot(snapshot: Snapshot): string {
    return `${JSON.stringify(snapshot, null, 2)}\n`
}
