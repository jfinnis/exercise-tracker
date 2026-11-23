import type { SessionState } from './session.ts'
import { formatDuration, formatSetToken } from './sets.ts'

/**
 * The capture email the Guided session produces (ADR-0013). It is the same
 * grammar hand-typed email and `next --draft` use, so `ingest` parses it with
 * no changes and no warnings.
 *
 * One line per exercise, in execution order (first set performed), each line's
 * sets chronological. Headers are the same optional lines: `week:`, `routine:`,
 * `duration:`, `note:`. There is no `date:` — the Session keys to the send date.
 */

/**
 * The note line: what the user typed once they have touched the field, else the
 * list of exceptions. Touching it is tracked separately so clearing the note
 * clears it — it must not silently fall back to the exception list.
 */
export function noteText(state: SessionState): string {
    const source = state.noteEdited ? state.note : state.exceptions.join('; ')
    return source.replaceAll(/\s*\n\s*/g, ' ').trim()
}

export function buildCaptureEmail(state: SessionState): string {
    const lines = [
        `week: ${state.week}`,
        `routine: ${state.routine}`,
        `duration: ${formatDuration(state.elapsedS)}`,
    ]

    const note = noteText(state)
    if (note !== '') lines.push(`note: ${note}`)

    lines.push('')

    const order: string[] = []
    const setsByExercise = new Map<string, string[]>()
    for (const record of state.completed) {
        const existing = setsByExercise.get(record.exercise)
        if (existing === undefined) {
            setsByExercise.set(record.exercise, [formatSetToken(record)])
            order.push(record.exercise)
        } else {
            existing.push(formatSetToken(record))
        }
    }

    for (const exercise of order) {
        lines.push(`${exercise}: ${setsByExercise.get(exercise)?.join(', ') ?? ''}`)
    }

    return lines.join('\n')
}

/** Same shape as `next --draft`'s subject, so the two paths look identical in Gmail. */
export function buildSubject(state: SessionState): string {
    return `Week ${state.week} ${state.routine} (${state.prescription})`
}

/** `mailto:` href for Gmail on Android; the body is plain text, not HTML. */
export function buildMailtoHref(address: string, state: SessionState): string {
    const subject = encodeURIComponent(buildSubject(state))
    const body = encodeURIComponent(buildCaptureEmail(state))
    return `mailto:${encodeURIComponent(address)}?subject=${subject}&body=${body}`
}
