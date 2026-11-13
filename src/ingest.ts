import type { Database } from 'bun:sqlite'
import { saveSession, sessionExistsForMessage } from './db.ts'
import type { FetchedMessage, ImapClient } from './imap.ts'
import { listMessages, markIngested } from './imap.ts'
import type { ParsedSession } from './parser.ts'
import { parseWorkoutEmail } from './parser.ts'

/** A parsed session paired with the message it came from, ready to summarise or commit. */
export interface IngestItem {
    /** The email's Message-ID, or null when the header is absent (stored as source_msg). */
    messageId: string | null
    uid: number
    session: ParsedSession
}

/**
 * Outcome of a commit attempt. `committed: false` means the batch had at least
 * one email with warnings, so nothing was written or archived (all-or-nothing,
 * see ticket 07) — the caller shows the warnings and the user fixes and resends.
 */
export type CommitResult =
    | { committed: true; count: number }
    | { committed: false; items: IngestItem[] }

/**
 * Render one set as `weightxreps`, or just the bare weight when it is a single
 * rep (the ADR-0005 shorthand: `60` is one 60-unit effort, not `60x1`).
 * Bodyweight renders as `bw`.
 */
function formatSet(set: ParsedSession['exercises'][number]['sets'][number]): string {
    const weight = set.isBodyweight ? 'bw' : String(set.weight)
    return set.reps === 1 ? weight : `${weight}x${set.reps}`
}

/** Render a whole-second duration as `MM:SS`, or `H:MM:SS` when it reaches an hour. */
function formatDuration(seconds: number): string {
    const hours = Math.floor(seconds / 3600)
    const mins = Math.floor((seconds % 3600) / 60)
    const secs = String(seconds % 60).padStart(2, '0')
    if (hours > 0) return `${hours}:${String(mins).padStart(2, '0')}:${secs}`
    return `${mins}:${secs}`
}

/** Render one parsed session as a human-readable dry-run summary. */
export function formatSession(session: ParsedSession): string {
    const lines: string[] = []

    const context: string[] = []
    if (session.week !== null) context.push(`week ${session.week}`)
    if (session.routine !== null) context.push(`routine ${session.routine}`)
    lines.push(`${session.date}${context.length > 0 ? `  (${context.join(', ')})` : ''}`)
    if (session.durationS !== null) lines.push(`  duration: ${formatDuration(session.durationS)}`)
    if (session.note) lines.push(`  note: ${session.note}`)

    // Align every entry's values in one column so weights/reps are easy to scan
    // down the list; exercise and jog labels all share the widest label's width.
    // Within the value column, each set position gets its own width so the first
    // set of every exercise lines up, then the second set, and so on.
    const exerciseRows = session.exercises.map(exercise => exercise.sets.map(formatSet))
    const columnCount = Math.max(0, ...exerciseRows.map(row => row.length))
    const columnWidths = Array.from({ length: columnCount }, (_, column) =>
        Math.max(0, ...exerciseRows.map(row => row[column]?.length ?? 0))
    )

    const entries: { label: string; value: string }[] = session.exercises.map(
        (exercise, rowIndex) => {
            const tokens = exerciseRows[rowIndex] ?? []
            const value = tokens
                .map((token, column) =>
                    column === tokens.length - 1
                        ? token
                        : `${token},`.padEnd((columnWidths[column] ?? 0) + 2)
                )
                .join('')
            return { label: `${exercise.name}:`, value }
        }
    )

    for (const jog of session.jogs) {
        const mins = Math.floor(jog.durationS / 60)
        const secs = String(jog.durationS % 60).padStart(2, '0')
        const value =
            jog.distanceMi === null ? `${mins}:${secs}` : `${jog.distanceMi}mi in ${mins}:${secs}`
        entries.push({ label: 'Jog:', value })
    }

    if (entries.length > 0) {
        const labelWidth = Math.max(...entries.map(entry => entry.label.length))
        for (const entry of entries) {
            lines.push(`  ${entry.label.padEnd(labelWidth)} ${entry.value}`)
        }
    }

    for (const warning of session.warnings) {
        lines.push(`  ⚠ ${warning}`)
    }

    return lines.join('\n')
}

/**
 * Fetch every unprocessed inbox message and parse each into a session. Each
 * email becomes exactly one session, dated from its `date:` override or its sent
 * date. Writes nothing and never archives or labels — this is the read-only
 * review half of ingest (ADR-0004); committing lives in ticket 06.
 */
export async function ingestDryRun(client: ImapClient): Promise<IngestItem[]> {
    const messages = await listMessages(client)
    return messages.map(toItem)
}

/** Parse one fetched message into an ingest item. */
function toItem(message: FetchedMessage): IngestItem {
    return {
        // extractMessage yields '' when the Message-ID header is absent; store null
        // as the honest "no source" value for the nullable source_msg column.
        messageId: message.messageId === '' ? null : message.messageId,
        uid: message.uid,
        session: parseWorkoutEmail(message.body, message.sentDate),
    }
}

/**
 * Commit the inbox all-or-nothing (ticket 07 policy). Fetches and parses every
 * message; if ANY has parser warnings, nothing is written or archived and the
 * result reports the items so the caller can show the warnings. Otherwise each
 * session is saved to the database and then its source email is archived+labelled.
 *
 * Ordering is deliberate: a session is written before its email is archived, so
 * a crash between the two re-processes that one email next run. That re-run is
 * safe because commit is idempotent: a session whose source message-id is already
 * in the database is skipped (not re-written) but still archived, so re-running
 * drains the inbox without creating duplicates (ticket 08). `count` reports only
 * the newly-written sessions.
 */
export async function ingestCommit(client: ImapClient, db: Database): Promise<CommitResult> {
    const messages = await listMessages(client)
    const items = messages.map(toItem)

    const hasWarnings = items.some(item => item.session.warnings.length > 0)
    if (hasWarnings) {
        return { committed: false, items }
    }

    let count = 0
    for (const item of items) {
        if (!sessionExistsForMessage(db, item.messageId)) {
            saveSession(db, item.session, item.messageId)
            count += 1
        }
        // Archive regardless, so an already-committed email still drains from the inbox.
        await markIngested(client, item.uid)
    }
    return { committed: true, count }
}
