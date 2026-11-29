import { describe, expect, test } from 'bun:test'
import { runDryRun } from '../cli.ts'
import { initSchema, openDatabase } from '../db.ts'
import type { FetchedMessage, ImapClient } from '../imap.ts'
import { formatSession, ingestCommit, ingestDryRun } from '../ingest.ts'
import type { ParsedSession } from '../parser.ts'

/** In-memory IMAP fake that records which message UIDs were archived. */
function fakeClient(inbox: FetchedMessage[]): ImapClient & { archivedUids: number[] } {
    const archivedUids: number[] = []
    return {
        archivedUids,
        connect: () => Promise.resolve(),
        logout: () => Promise.resolve(),
        fetchInbox: () => Promise.resolve(inbox),
        archiveAndLabel: (uid: number) => {
            archivedUids.push(uid)
            return Promise.resolve()
        },
        appendDraft: () => Promise.resolve(),
    }
}

/** A fresh in-memory database with the schema applied. */
function freshDb() {
    const db = openDatabase(':memory:')
    initSchema(db)
    return db
}

/** Route stdout into an array so dry-run assertions don't pollute the test output. */
function captureStdout(): { out: () => string; restore: () => void } {
    const out: string[] = []
    const stdoutWrite = process.stdout.write.bind(process.stdout)
    process.stdout.write = ((chunk: Uint8Array | string) => {
        out.push(chunk.toString())
        return true
    }) as typeof process.stdout.write
    return {
        out: () => out.join(''),
        restore() {
            process.stdout.write = stdoutWrite
        },
    }
}

function message(
    uid: number,
    body: string,
    sentDate: Date,
    messageId = `<${uid}@mail>`
): FetchedMessage {
    return { uid, body, messageId, sentDate }
}

function session(overrides: Partial<ParsedSession> = {}): ParsedSession {
    return {
        date: '2026-10-10',
        week: null,
        routine: null,
        note: null,
        durationS: null,
        exercises: [],
        jogs: [],
        warnings: [],
        ...overrides,
    }
}

describe('formatSession', () => {
    test('renders date, week, exercises with ordered sets, and jogs', () => {
        const text = formatSession(
            session({
                date: '2026-10-10',
                week: 3,
                exercises: [
                    {
                        name: 'Bench Press',
                        sets: [
                            { position: 1, weight: 135, isBodyweight: false, reps: 5 },
                            { position: 2, weight: 145, isBodyweight: false, reps: 3 },
                        ],
                    },
                ],
                jogs: [{ distanceMi: 3.1, durationS: 1680 }],
            })
        )

        expect(text).toContain('2026-10-10')
        expect(text).toContain('week 3')
        expect(text).toContain('Bench Press')
        expect(text).toContain('135')
        expect(text).toContain('5') // reps
        expect(text).toContain('3.1') // jog miles
    })

    test('renders a bodyweight set without a numeric weight', () => {
        const text = formatSession(
            session({
                exercises: [
                    {
                        name: 'Pull Up',
                        sets: [{ position: 1, weight: null, isBodyweight: true, reps: 8 }],
                    },
                ],
            })
        )

        expect(text).toContain('Pull Up')
        expect(text.toLowerCase()).toContain('bw')
    })

    test('renders a single-rep set as bare weight, no "x 1" (ADR-0005 shorthand)', () => {
        const text = formatSession(
            session({
                exercises: [
                    {
                        name: 'Plank',
                        sets: [
                            { position: 1, weight: 60, isBodyweight: false, reps: 1 },
                            { position: 2, weight: 50, isBodyweight: false, reps: 1 },
                        ],
                    },
                ],
            })
        )

        expect(text).toContain('Plank: 60, 50')
        expect(text).not.toContain('x 1')
        expect(text).not.toContain('x1')
    })

    test('renders a single-rep bodyweight set as bare bw', () => {
        const text = formatSession(
            session({
                exercises: [
                    {
                        name: 'Pistol Squat',
                        sets: [{ position: 1, weight: null, isBodyweight: true, reps: 1 }],
                    },
                ],
            })
        )

        expect(text).toContain('Pistol Squat: bw')
        expect(text).not.toContain('bw x 1')
    })

    test('renders a duration-only jog without miles', () => {
        const text = formatSession(
            session({
                jogs: [{ distanceMi: null, durationS: 25 * 60 }],
            })
        )

        expect(text).toContain('Jog')
        expect(text).toContain('25:00')
        expect(text.toLowerCase()).not.toContain('null')
    })

    test('aligns exercise and jog values in one column', () => {
        const text = formatSession(
            session({
                exercises: [
                    {
                        name: 'Bench Press',
                        sets: [{ position: 1, weight: 135, isBodyweight: false, reps: 5 }],
                    },
                    {
                        name: 'BB Incline Press',
                        sets: [{ position: 1, weight: 120, isBodyweight: false, reps: 15 }],
                    },
                ],
                jogs: [{ distanceMi: 3.1, durationS: 1680 }],
            })
        )

        expect(text.split('\n')).toEqual([
            '2026-10-10',
            '  Bench Press:      135x5',
            '  BB Incline Press: 120x15',
            '  Jog:              3.1mi in 28:00',
        ])
    })

    test('aligns each set position across exercises', () => {
        const text = formatSession(
            session({
                exercises: [
                    {
                        name: 'Bench Press',
                        sets: [
                            { position: 1, weight: 50, isBodyweight: false, reps: 8 },
                            { position: 2, weight: 50, isBodyweight: false, reps: 8 },
                            { position: 3, weight: 50, isBodyweight: false, reps: 8 },
                        ],
                    },
                    {
                        name: 'Pushup',
                        sets: [
                            { position: 1, weight: 10, isBodyweight: false, reps: 1 },
                            { position: 2, weight: 10, isBodyweight: false, reps: 1 },
                            { position: 3, weight: 10, isBodyweight: false, reps: 1 },
                        ],
                    },
                ],
            })
        )

        expect(text.split('\n')).toEqual([
            '2026-10-10',
            '  Bench Press: 50x8, 50x8, 50x8',
            '  Pushup:      10,   10,   10',
        ])
    })

    test('renders the session duration in MM:SS', () => {
        const text = formatSession(session({ durationS: 52 * 60 + 30 }))

        expect(text).toContain('duration: 52:30')
    })

    test('renders a duration over an hour as H:MM:SS', () => {
        const text = formatSession(session({ durationS: 3600 + 15 * 60 }))

        expect(text).toContain('duration: 1:15:00')
    })

    test('renders the session note when present', () => {
        const text = formatSession(session({ note: 'time constrained' }))

        expect(text).toContain('note: time constrained')
    })

    test('surfaces warnings prominently', () => {
        const text = formatSession(
            session({ warnings: ['week 9 is outside the expected range 1-6'] })
        )

        expect(text).toContain('week 9 is outside the expected range 1-6')
    })
})

describe('ingestDryRun', () => {
    test('fetches and parses each inbox email into one session', async () => {
        const client = fakeClient([
            message(1, 'Bench Press: 135x5', new Date('2026-10-10T18:00:00Z')),
            message(2, 'Squat: 225x5', new Date('2026-10-11T18:00:00Z')),
        ])

        const items = await ingestDryRun(client)

        expect(items).toHaveLength(2)
        expect(items[0]?.messageId).toBe('<1@mail>')
        expect(items[0]?.session.exercises[0]?.name).toBe('Bench Press')
        expect(items[1]?.session.exercises[0]?.name).toBe('Squat')
    })

    test('uses each email sent date as the session date when no date: override', async () => {
        const client = fakeClient([
            message(1, 'Bench Press: 135x5', new Date('2026-10-10T18:00:00Z')),
        ])

        const items = await ingestDryRun(client)

        expect(items[0]?.session.date).toBe('2026-10-10')
    })

    test('a date: override still wins over the sent date', async () => {
        const client = fakeClient([
            message(1, 'date: 2026-09-01\n\nBench Press: 135x5', new Date('2026-10-10T18:00:00Z')),
        ])

        const items = await ingestDryRun(client)

        expect(items[0]?.session.date).toBe('2026-09-01')
    })

    test('does not archive or label anything (read-only)', async () => {
        const client = fakeClient([
            message(1, 'Bench Press: 135x5', new Date('2026-10-10T18:00:00Z')),
        ])

        await ingestDryRun(client)

        expect(client.archivedUids).toEqual([])
    })

    test('returns an empty list when the inbox is empty', async () => {
        const client = fakeClient([])
        expect(await ingestDryRun(client)).toEqual([])
    })
})

describe('runDryRun — commit hint', () => {
    test('reminds the user to commit when there is something to ingest', async () => {
        const client = fakeClient([
            message(1, 'Bench Press: 135x5', new Date('2026-10-10T18:00:00Z')),
        ])
        const captured = captureStdout()
        try {
            expect(await runDryRun(client)).toBe(0)
            expect(captured.out()).toContain('Run `bun ingest --commit`')
        } finally {
            captured.restore()
        }
    })

    test('omits the commit hint when the inbox has nothing to ingest', async () => {
        const captured = captureStdout()
        try {
            expect(await runDryRun(fakeClient([]))).toBe(0)
            expect(captured.out()).not.toContain('--commit')
        } finally {
            captured.restore()
        }
    })
})

describe('ingestCommit', () => {
    test('refuses the whole batch when any email has warnings (writes/archives nothing)', async () => {
        const db = freshDb()
        const client = fakeClient([
            message(1, 'Bench Press: 135x5', new Date('2026-10-10T18:00:00Z')),
            // malformed: missing reps -> parser warning
            message(2, 'Squat: 225x', new Date('2026-10-11T18:00:00Z')),
        ])

        const result = await ingestCommit(client, db)

        expect(result.committed).toBe(false)
        const sessionCount = db.query('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }
        expect(sessionCount.n).toBe(0)
        expect(client.archivedUids).toEqual([])
        db.close()
    })

    test('commits and archives every email when the batch is fully clean', async () => {
        const db = freshDb()
        const client = fakeClient([
            message(1, 'Bench Press: 135x5, 145x3', new Date('2026-10-10T18:00:00Z')),
            message(2, 'Squat: 225x5', new Date('2026-10-11T18:00:00Z')),
        ])

        const result = await ingestCommit(client, db)

        expect(result).toEqual({ committed: true, count: 2 })

        const sessions = db.query('SELECT date, source_msg FROM sessions ORDER BY date').all() as {
            date: string
            source_msg: string | null
        }[]
        expect(sessions).toEqual([
            { date: '2026-10-10', source_msg: '<1@mail>' },
            { date: '2026-10-11', source_msg: '<2@mail>' },
        ])

        // every email archived, addressed by uid
        expect(client.archivedUids.sort()).toEqual([1, 2])
        db.close()
    })

    test('stores source_msg as null when the email has no Message-ID', async () => {
        const db = freshDb()
        const client = fakeClient([
            // empty messageId stands in for an absent Message-ID header
            message(1, 'Bench Press: 135x5', new Date('2026-10-10T18:00:00Z'), ''),
        ])

        const result = await ingestCommit(client, db)

        expect(result).toEqual({ committed: true, count: 1 })
        const row = db.query('SELECT source_msg FROM sessions').get() as {
            source_msg: string | null
        }
        expect(row.source_msg).toBeNull()
        db.close()
    })

    test('stores a duration: header in the sessions table', async () => {
        const db = freshDb()
        const client = fakeClient([
            message(1, 'duration: 48:05\nBench Press: 135x5', new Date('2026-10-10T18:00:00Z')),
        ])

        const result = await ingestCommit(client, db)

        expect(result).toEqual({ committed: true, count: 1 })
        const row = db.query('SELECT duration_s FROM sessions').get() as {
            duration_s: number | null
        }
        expect(row.duration_s).toBe(48 * 60 + 5)
        db.close()
    })

    test('stores a note: header in the sessions table', async () => {
        const db = freshDb()
        const client = fakeClient([
            message(
                1,
                'note: time constrained\nBench Press: 135x5',
                new Date('2026-10-10T18:00:00Z')
            ),
        ])

        const result = await ingestCommit(client, db)

        expect(result).toEqual({ committed: true, count: 1 })
        const row = db.query('SELECT note FROM sessions').get() as { note: string | null }
        expect(row.note).toBe('time constrained')
        db.close()
    })

    test('an empty inbox commits nothing and succeeds', async () => {
        const db = freshDb()
        const client = fakeClient([])

        const result = await ingestCommit(client, db)

        expect(result).toEqual({ committed: true, count: 0 })
        expect(client.archivedUids).toEqual([])
        db.close()
    })

    test('writes the session before archiving so a session is durable if archive fails', async () => {
        const db = freshDb()
        const client = fakeClient([
            message(1, 'Bench Press: 135x5', new Date('2026-10-10T18:00:00Z')),
        ])
        // make archiving blow up; the session must already be written
        client.archiveAndLabel = () => Promise.reject(new Error('archive failed'))

        await expect(ingestCommit(client, db)).rejects.toThrow('archive failed')

        const sessionCount = db.query('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }
        expect(sessionCount.n).toBe(1)
        db.close()
    })

    test('re-running a clean commit is a no-op on the DB (idempotent)', async () => {
        const db = freshDb()
        const makeClient = () =>
            fakeClient([
                message(1, 'Bench Press: 135x5', new Date('2026-10-10T18:00:00Z')),
                message(2, 'Squat: 225x5', new Date('2026-10-11T18:00:00Z')),
            ])

        const first = await ingestCommit(makeClient(), db)
        expect(first).toEqual({ committed: true, count: 2 })

        // Same two emails arrive again (e.g. a re-run after an ambiguous exit code).
        const secondClient = makeClient()
        const second = await ingestCommit(secondClient, db)

        // Nothing new written, no duplicates, but the emails are still archived (drained).
        expect(second).toEqual({ committed: true, count: 0 })
        const count = db.query('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }
        expect(count.n).toBe(2)
        const dupes = db
            .query(
                'SELECT source_msg, COUNT(*) AS n FROM sessions GROUP BY source_msg HAVING n > 1'
            )
            .all()
        expect(dupes).toEqual([])
        expect(secondClient.archivedUids.sort()).toEqual([1, 2])
        db.close()
    })

    test('a mixed re-run commits only the new emails', async () => {
        const db = freshDb()
        // first email already committed on a prior run
        await ingestCommit(
            fakeClient([message(1, 'Bench Press: 135x5', new Date('2026-10-10T18:00:00Z'))]),
            db
        )

        // now both the old one and a new one are in the inbox
        const client = fakeClient([
            message(1, 'Bench Press: 135x5', new Date('2026-10-10T18:00:00Z')),
            message(2, 'Squat: 225x5', new Date('2026-10-11T18:00:00Z')),
        ])
        const result = await ingestCommit(client, db)

        expect(result).toEqual({ committed: true, count: 1 })
        const count = db.query('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }
        expect(count.n).toBe(2)
        // both emails archived regardless of whether they were new
        expect(client.archivedUids.sort()).toEqual([1, 2])
        db.close()
    })

    test('null-id emails are always committed as new (cannot be deduped by id)', async () => {
        const db = freshDb()
        // two distinct emails, both lacking a Message-ID header
        const client = fakeClient([
            message(1, 'Bench Press: 135x5', new Date('2026-10-10T18:00:00Z'), ''),
            message(2, 'Squat: 225x5', new Date('2026-10-11T18:00:00Z'), ''),
        ])

        const result = await ingestCommit(client, db)

        expect(result).toEqual({ committed: true, count: 2 })
        const count = db.query('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }
        expect(count.n).toBe(2)
        db.close()
    })
})
