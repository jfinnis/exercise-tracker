import { describe, expect, test } from 'bun:test'
import type { FetchedMessage, ImapClient } from './imap.ts'
import { formatSession, ingestDryRun } from './ingest.ts'
import type { ParsedSession } from './parser.ts'

/** In-memory IMAP fake that records whether archiving was ever requested. */
function fakeClient(inbox: FetchedMessage[]): ImapClient & { archiveCalls: number } {
    let archiveCalls = 0
    return {
        get archiveCalls() {
            return archiveCalls
        },
        connect: () => Promise.resolve(),
        logout: () => Promise.resolve(),
        fetchInbox: () => Promise.resolve(inbox),
        archiveAndLabel: () => {
            archiveCalls += 1
            return Promise.resolve()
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
        note: null,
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

        expect(client.archiveCalls).toBe(0)
    })

    test('returns an empty list when the inbox is empty', async () => {
        const client = fakeClient([])
        expect(await ingestDryRun(client)).toEqual([])
    })
})
