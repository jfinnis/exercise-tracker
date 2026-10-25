import type { Database } from 'bun:sqlite'
import type { NextResult } from './next.ts'
import { PROGRAM } from './program/program.ts'

/**
 * A Capture Draft (ADR-0010): what `next --draft` appends to the capture
 * account's Gmail Drafts. The subject carries the week, Routine, and the
 * Period's sets×reps; the body is a strictly-parseable capture-email skeleton
 * — `week:`/`routine:` already labeled, one `Exercise:` line per prescribed
 * exercise in order. Where the previous matching workout provides a first-set
 * weight, that line is prefilled `Weight x` so the user only types the reps
 * (an "I left off here" anchor); lines it can't anchor — substituted exercises,
 * bodyweight sets, anything the newest matching session lacked — stay bare.
 * Any word anywhere that is not a set would make `ingest --commit` refuse the
 * whole batch (ADR-0004 all-or-nothing), so prose and prescription facts live
 * only in the subject.
 */

/** `next`'s only draftable outcome; every other kind is a refusal, no network. */
export type NextPlan = Extract<NextResult, { kind: 'next' }>

export interface PreviousFirstSet {
    /** The first set's weight, null when bodyweight (or backfilled as unweighted). */
    weight: number | null
    /** Whether that first set was bodyweight. */
    isBodyweight: boolean
}

/**
 * The first-set anchors from the single most recent session labeled `routine`
 * (case-insensitive; no fallback into older matching sessions — a substituted
 * exercise is absent by design, not silently resurfaced from history). Keys are
 * lowercase exercise names (ADR-0006 identity is exact-name, case-insensitive);
 * when one session repeated an exercise, the first-inserted `position 1` set
 * wins.
 */
export function previousFirstSets(db: Database, routine: string): Map<string, PreviousFirstSet> {
    const session = db
        .query(
            'SELECT id FROM sessions WHERE routine IS NOT NULL AND lower(routine) = lower(?1) ORDER BY date DESC, id DESC LIMIT 1'
        )
        .get(routine) as { id: number } | null
    if (session === null) {
        return new Map()
    }

    const first = new Map<string, PreviousFirstSet>()
    const rows = db
        .query(
            'SELECT ex.name AS name, s.weight AS weight, s.is_bodyweight AS isBodyweight FROM sets s JOIN exercises ex ON ex.id = s.exercise_id WHERE s.session_id = ?1 AND s.position = 1 ORDER BY s.id ASC'
        )
        .all(session.id) as { name: string; weight: number | null; isBodyweight: number }[]
    for (const row of rows) {
        const key = row.name.toLowerCase()
        if (!first.has(key)) {
            first.set(key, { weight: row.weight, isBodyweight: row.isBodyweight === 1 })
        }
    }
    return first
}

/** One draft exercise line: `Weight x` when anchored, otherwise a bare colon line. */
function draftExerciseLine(name: string, previous: Map<string, PreviousFirstSet>): string {
    const first = previous.get(name.toLowerCase())
    if (first === undefined || first.isBodyweight || first.weight === null) {
        return `${name}:`
    }
    return `${name}: ${first.weight}x`
}

/**
 * `Week 4 Arms A (4x12)` — the label shown in the phone's Drafts list, with
 * the Period's prescription for at-a-glance. Distinct sets×reps values across
 * the Routine's groups are joined with `+` (uniform today, so a single value).
 */
export function formatDraftSubject(result: NextPlan): string {
    const routine = PROGRAM.find(r => r.name === result.routine)
    if (routine === undefined) {
        throw new Error(`no plan data for "${result.routine}" in src/program/program.ts`)
    }
    const groups = routine.periodGroups[result.period]
    const dosages = [...new Set(groups.map(group => `${group.sets}x${group.reps}`))]
    return `Week ${result.week} ${routine.name} (${dosages.join('+')})`
}

/**
 * The draft body in exact capture grammar: header lines, then one exercise
 * line per prescribed exercise, exercise order and block grouping preserved
 * (`periodGroups` order; a blank line between superset blocks). Anchored
 * prefill in `Name: Weight x` — the trailing `x` awaits the reps — from the
 * previous matching workout's first set, according to `previousFirstSets`.
 * The names are verbatim per ADR-0006, so filling in the sets later parses
 * without warnings.
 */
export function formatDraftBody(result: NextPlan, previous: Map<string, PreviousFirstSet>): string {
    const routine = PROGRAM.find(r => r.name === result.routine)
    if (routine === undefined) {
        throw new Error(`no plan data for "${result.routine}" in src/program/program.ts`)
    }
    const lines = [`week: ${result.week}`, `routine: ${routine.name}`, '']
    const groups = routine.periodGroups[result.period]
    groups.forEach((group, blockIndex) => {
        for (const exercise of group.exercises) {
            lines.push(draftExerciseLine(exercise, previous))
        }
        if (blockIndex < groups.length - 1) {
            lines.push('')
        }
    })
    return lines.join('\n')
}

export interface DraftMimeInput {
    subject: string
    body: string
    /** The capture account's own address: From and To are both it, so sending is a workout email to yourself. */
    address: string
    /** The Date header value; injectable so tests are deterministic. Defaults to now. */
    date?: Date
}

/**
 * Build the full RFC822 message IMAP APPEND places into the Drafts mailbox:
 * plain text, CRLF line endings (IMAP messages must be delimited with CRLF),
 * no `date:`-style body override — the parser keys the session to the send
 * date, which is when the workout actually happens.
 */
export function draftMimeMessage({
    subject,
    body,
    address,
    date = new Date(),
}: DraftMimeInput): Buffer {
    const crlf = '\r\n'
    const headers = [
        `From: ${address}`,
        `To: ${address}`,
        `Subject: ${subject}`,
        `Date: ${date.toUTCString()}`,
        'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: 7bit',
        'MIME-Version: 1.0',
    ]
    return Buffer.from(
        `${headers.join(crlf)}${crlf.repeat(2)}${body.replaceAll('\n', crlf)}${crlf}`
    )
}
