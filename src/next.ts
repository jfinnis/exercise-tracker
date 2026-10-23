import type { Database } from 'bun:sqlite'
import {
    type Period,
    PROGRAM,
    periodForWeek,
    ROUTINE_ROTATION,
    type RoutineName,
} from './program/program.ts'

/**
 * The `next` command (ADR-0008): a read-only position assessment for the
 * Program. Its only input is the user's own typed routine labels on sessions —
 * no content matching, ever. A session without a `routine` (jogs, abs
 * sessions, unlabeled program days, the break-in) is invisible to this
 * command: the most recent labeled session tells us where in the rotation the
 * user is, and the nearest `week: 1-6` label tells us the Period.
 */

/**
 * `--routine` must always accompany a week (the CLI enforces it), so the
 * forced-target shape carries both; the plain shape allows either override
 * alone.
 */
export type NextOverrides =
    | { routine: RoutineName; week: 1 | 2 | 3 | 4 | 5 | 6 }
    | { routine?: undefined; week?: 1 | 2 | 3 | 4 | 5 | 6 }

export type NextResult =
    | { kind: 'overview' }
    /**
     * Position is derivable but no week label 1–6 exists anywhere to pick a
     * Period: tell the user to pass `--week`. The successor Routine is still
     * known — it never depends on the week.
     */
    | { kind: 'ask-week'; lastDate: string; lastRoutine: string; successor: RoutineName }
    /**
     * The most recent labeled session's stored routine is not one of the
     * Program's six (a hand-written SQL backfill can store anything): ask for
     * a fix of that row, never guess.
     */
    | { kind: 'stored-unknown'; stored: string }
    | {
          kind: 'next'
          routine: RoutineName
          week: number
          period: Period
          /** 'forced' when options pinned it; 'derived' when computed from history. */
          origin: 'forced' | 'derived'
          /** The last labeled session this was derived from (derived results only). */
          from?: { date: string; routine: string; week: number | null }
      }

interface SessionRow {
    date: string
    week: number | null
    routine: string
}

function inCycle(week: number | null): boolean {
    return week !== null && week >= 1 && week <= 6
}

/** The most recent session carrying a routine label, newest first. */
function lastRoutineSession(db: Database): SessionRow | null {
    const row = db
        .query(
            "SELECT date, week, routine FROM sessions WHERE routine IS NOT NULL AND routine <> '' ORDER BY date DESC, id DESC LIMIT 1"
        )
        .get() as SessionRow | null
    return row
}

/** The nearest session carrying a week label inside the Program (1–6 only; the break-in's 7–13 never contribute). */
function nearestWeekLabel(db: Database): number | null {
    const row = db
        .query(
            'SELECT week FROM sessions WHERE week >= 1 AND week <= 6 ORDER BY date DESC, id DESC LIMIT 1'
        )
        .get() as { week: number } | null
    return row === null ? null : row.week
}

/** Canonical rotation slot for a stored routine label, case-insensitive. */
function rotationIndex(routine: string): number {
    return (ROUTINE_ROTATION as readonly string[]).findIndex(
        name => name.toLowerCase() === routine.toLowerCase()
    )
}

/**
 * Assess where the user is and what comes next. Successor arithmetic only
 * (ADR-0008): the Program's rotation advances one Routine per performed
 * program session, so the next Routine is always the labeled session's
 * successor; weeks advance when the rotation wraps (Legs B → next week's Arms
 * A) and wrap 6 → 1.
 */
export function nextWorkout(db: Database, overrides: NextOverrides = {}): NextResult {
    // --routine forces the target outright; --week (required with it) sets its Period.
    if (overrides.routine !== undefined) {
        const week = overrides.week
        const period = periodForWeek(week)
        if (period === null) {
            throw new Error(`--week ${week} is outside the Program's weeks 1-6`)
        }
        return { kind: 'next', routine: overrides.routine, week, period, origin: 'forced' }
    }

    const last = lastRoutineSession(db)

    if (last === null) {
        if (overrides.week !== undefined) {
            // Nothing labeled yet: the Program starts at the rotation's first slot.
            return {
                kind: 'next',
                routine: ROUTINE_ROTATION[0],
                week: overrides.week,
                period: periodForWeek(overrides.week) as Period,
                origin: 'forced',
            }
        }
        return { kind: 'overview' }
    }

    const idx = rotationIndex(last.routine)
    if (idx === -1) {
        return { kind: 'stored-unknown', stored: last.routine }
    }

    const nextIdx = (idx + 1) % ROUTINE_ROTATION.length
    const successor = (ROUTINE_ROTATION as readonly RoutineName[])[nextIdx] ?? ROUTINE_ROTATION[0]
    const from: { date: string; routine: string; week: number | null } = {
        date: last.date,
        routine: last.routine,
        week: last.week,
    }

    if (overrides.week !== undefined) {
        return {
            kind: 'next',
            routine: successor,
            week: overrides.week,
            period: periodForWeek(overrides.week) as Period,
            origin: 'forced',
            from,
        }
    }

    const baseWeek = inCycle(last.week) ? last.week : nearestWeekLabel(db)
    if (baseWeek === null) {
        return { kind: 'ask-week', lastDate: last.date, lastRoutine: last.routine, successor }
    }

    // The rotation advances within a week's six slots; a wrap to Arms A is the next week, wrapping week 6 → 1.
    const nextWeek = nextIdx === 0 ? (baseWeek === 6 ? 1 : baseWeek + 1) : baseWeek

    return {
        kind: 'next',
        routine: successor,
        week: nextWeek,
        period: periodForWeek(nextWeek) as Period,
        origin: 'derived',
        from,
    }
}

/** `60s` when nonzero, so `rest 60s` / `no rest between exercises` read like the book. */
function restPart(seconds: number): string {
    return seconds === 0 ? 'no rest' : `rest ${seconds}s`
}

/** One line describing a group's rest pattern, e.g. `no rest between exercises, 60s between rounds`. */
function restDescription(group: {
    restBetweenExercises: number
    restBetweenRounds: number
}): string {
    return ` ${restPart(group.restBetweenExercises)} between exercises, ${restPart(group.restBetweenRounds)} between rounds`
}

/** Render `next`'s outcome as terminal text. */
export function formatNext(result: NextResult): string {
    if (result.kind === 'overview') {
        return [
            'No labeled routine sessions yet — nothing to derive position from.',
            '',
            'The Program: a repeating 14-day cycle of six routines plus a rest day —',
            `  ${ROUTINE_ROTATION.join(' → ')} → rest day`,
            '  Weeks 1-6 map to Periods A/B/C: 3x15, then 4x12, then 5x10.',
            '',
            'Label capture emails with `routine: <name>` (e.g. `routine: arms c`), or backfill',
            'history by hand (SQL) to start deriving from the most recent labeled session.',
        ].join('\n')
    }

    if (result.kind === 'stored-unknown') {
        return [
            `The most recent labeled session's routine "${result.stored}" is not one of the Program's routines`,
            `(${ROUTINE_ROTATION.join(', ')}).`,
            '',
            'Fix the row by hand (ADR-0008: no heuristics, no guessing):',
            `  UPDATE sessions SET routine = '<name>' WHERE date = <the date of that session>;`,
        ].join('\n')
    }

    if (result.kind === 'ask-week') {
        return [
            `Next routine: ${result.successor}`,
            `  assumed from last: ${result.lastDate} ${result.lastRoutine} (no week label 1-6 within reach)`,
            '',
            'Re-run with `--week 1-6` to pick the Period until capture labels catch up.',
        ].join('\n')
    }

    const routine = PROGRAM.find(r => r.name === result.routine)
    const lines: string[] = []
    lines.push(`Week ${result.week} · Period ${result.period} · next: ${result.routine}`)
    if (result.origin === 'derived' && result.from !== undefined) {
        const weekText = result.from.week === null ? 'no week label' : `week ${result.from.week}`
        lines.push(`  assumed from last: ${result.from.date} ${result.from.routine} (${weekText})`)
    }
    if (routine === undefined) {
        lines.push(`  (no plan data for "${result.routine}" in src/program/program.ts)`)
        return lines.join('\n')
    }

    lines.push('')
    lines.push(`${routine.name} (book: ${routine.bookLabel})`)
    const groups = routine.periodGroups[result.period]
    for (const [blockIndex, group] of groups.entries()) {
        lines.push(
            `  Block ${blockIndex + 1} — ${group.exercises.length} exercises — ${group.sets}x${group.reps} —${restDescription(group)}`
        )
        for (const exercise of group.exercises) {
            lines.push(`    ${exercise}`)
        }
    }
    return lines.join('\n')
}
