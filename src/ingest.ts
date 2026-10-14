import type { ImapClient } from './imap.ts'
import { listMessages } from './imap.ts'
import type { ParsedSession } from './parser.ts'
import { parseWorkoutEmail } from './parser.ts'

/** A parsed session paired with the message-id it came from, ready to summarise. */
export interface IngestItem {
    messageId: string
    session: ParsedSession
}

/**
 * Render one set as `weight x reps`, or just the bare weight when it is a single
 * rep (the ADR-0005 shorthand: `60` is one 60-unit effort, not `60 x 1`).
 * Bodyweight renders as `bw`.
 */
function formatSet(set: ParsedSession['exercises'][number]['sets'][number]): string {
    const weight = set.isBodyweight ? 'bw' : String(set.weight)
    return set.reps === 1 ? weight : `${weight} x ${set.reps}`
}

/** Render one parsed session as a human-readable dry-run summary. */
export function formatSession(session: ParsedSession): string {
    const lines: string[] = []

    const weekPart = session.week === null ? '' : `  (week ${session.week})`
    lines.push(`${session.date}${weekPart}`)
    if (session.note) lines.push(`  note: ${session.note}`)

    for (const exercise of session.exercises) {
        const sets = exercise.sets.map(formatSet).join(', ')
        lines.push(`  ${exercise.name}: ${sets}`)
    }

    for (const jog of session.jogs) {
        const mins = Math.floor(jog.durationS / 60)
        const secs = String(jog.durationS % 60).padStart(2, '0')
        if (jog.distanceMi === null) {
            lines.push(`  Jog: ${mins}:${secs}`)
        } else {
            lines.push(`  Jog: ${jog.distanceMi}mi in ${mins}:${secs}`)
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
    return messages.map(message => ({
        messageId: message.messageId,
        session: parseWorkoutEmail(message.body, message.sentDate),
    }))
}
