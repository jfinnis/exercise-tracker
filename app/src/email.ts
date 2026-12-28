import { completedJogs, isJogRecord, type SessionState } from './session.ts'
import { formatDuration, formatJogToken, formatSetToken } from './sets.ts'

/**
 * The capture email the Guided session produces (ADR-0013). It is the same
 * grammar hand-typed email and `next --draft` use, so `ingest` parses it with
 * no changes and no warnings.
 *
 * One line per exercise, in execution order (first set performed), each line's
 * sets chronological; Jog entries emit `Jog: <dist>m in <MM:SS>`. Routine
 * sessions carry `week:`, `routine:`, `duration:`, and optional `note:`; ad-hoc
 * Jog sessions omit `week:`, `routine:` (ADR-0008), and `duration:`. There is no
 * `date:` — the Session keys to the send date.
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
    const headers: string[] = []
    if (state.routine !== null) {
        if (state.week !== null) headers.push(`week: ${state.week}`)
        headers.push(`routine: ${state.routine}`)
        headers.push(`duration: ${formatDuration(state.elapsedS)}`)
    }

    const note = noteText(state)
    if (note !== '') headers.push(`note: ${note}`)

    type BodyEntry =
        | { kind: 'exercise'; name: string; sets: string[] }
        | { kind: 'jog'; token: string }

    const entries: BodyEntry[] = []
    const setsByExercise = new Map<string, string[]>()
    for (const record of state.completed) {
        if (isJogRecord(record)) {
            entries.push({ kind: 'jog', token: formatJogToken(record) })
            continue
        }
        const existing = setsByExercise.get(record.exercise)
        if (existing === undefined) {
            const sets = [formatSetToken(record)]
            setsByExercise.set(record.exercise, sets)
            entries.push({ kind: 'exercise', name: record.exercise, sets })
        } else {
            existing.push(formatSetToken(record))
        }
    }

    const bodyLines = entries.map(entry =>
        entry.kind === 'jog' ? `Jog: ${entry.token}` : `${entry.name}: ${entry.sets.join(', ')}`
    )

    if (headers.length === 0) return bodyLines.join('\n')
    return [...headers, '', ...bodyLines].join('\n')
}

/** Same shape as `next --draft`'s subject for Routines; concise summary for Jog days. */
export function buildSubject(state: SessionState): string {
    if (state.routine === null) {
        const jogs = completedJogs(state)
        return jogs.length > 0 ? `Jog (${jogs.map(formatJogToken).join(', ')})` : 'Jog session'
    }
    return `Week ${state.week} ${state.routine} (${state.prescription})`
}

/** `mailto:` href for Gmail on Android; the body is plain text, not HTML. */
export function buildMailtoHref(address: string, state: SessionState): string {
    const subject = encodeURIComponent(buildSubject(state))
    const body = encodeURIComponent(buildCaptureEmail(state))
    return `mailto:${encodeURIComponent(address)}?subject=${subject}&body=${body}`
}
