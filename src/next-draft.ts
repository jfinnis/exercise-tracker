import type { NextResult } from './next.ts'
import { PROGRAM } from './program/program.ts'

/**
 * A Capture Draft (ADR-0010): what `next --draft` appends to the capture
 * account's Gmail Drafts. The subject carries the week, Routine, and the
 * Period's sets×reps; the body is a strictly-parseable capture-email skeleton
 * — `week:`/`routine:` already labeled, one bare `Exercise:` line per
 * prescribed exercise in order, every set value left empty for the phone at
 * the gym. Any word anywhere that is not a set would make `ingest --commit`
 * refuse the whole batch (ADR-0004 all-or-nothing), so prose and prescription
 * facts live only in the subject.
 */

/** `next`'s only draftable outcome; every other kind is a refusal, no network. */
export type NextPlan = Extract<NextResult, { kind: 'next' }>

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
 * The draft body in exact capture grammar: header lines, then one bare
 * `Exercise:` line per prescribed exercise, exercise order and block grouping
 * preserved (`periodGroups` order; a blank line between superset blocks).
 * The names are verbatim per ADR-0006, so filling in the sets later parses
 * without warnings.
 */
export function formatDraftBody(result: NextPlan): string {
    const routine = PROGRAM.find(r => r.name === result.routine)
    if (routine === undefined) {
        throw new Error(`no plan data for "${result.routine}" in src/program/program.ts`)
    }
    const lines = [`week: ${result.week}`, `routine: ${routine.name}`, '']
    const groups = routine.periodGroups[result.period]
    groups.forEach((group, blockIndex) => {
        for (const exercise of group.exercises) {
            lines.push(`${exercise}:`)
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
