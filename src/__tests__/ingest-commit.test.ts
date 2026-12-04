import { describe, expect, test } from 'bun:test'
import { runCommit, shouldPublishAfterCommit } from '../cli.ts'
import { initSchema, openDatabase } from '../db.ts'
import type { FetchedMessage, ImapClient } from '../imap.ts'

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

function freshDb() {
    const db = openDatabase(':memory:')
    initSchema(db)
    return db
}

function message(uid: number, body: string, sentDate: Date): FetchedMessage {
    return { uid, body, messageId: `<${uid}@mail>`, sentDate }
}

/** Capture both streams so ingest's own output doesn't pollute the suite. */
function captureOutput(): { out: () => string; err: () => string; restore: () => void } {
    const out: string[] = []
    const err: string[] = []
    const stdoutWrite = process.stdout.write.bind(process.stdout)
    const stderrWrite = process.stderr.write.bind(process.stderr)
    process.stdout.write = ((chunk: Uint8Array | string) => {
        out.push(chunk.toString())
        return true
    }) as typeof process.stdout.write
    process.stderr.write = ((chunk: Uint8Array | string) => {
        err.push(chunk.toString())
        return true
    }) as typeof process.stderr.write
    return {
        out: () => out.join(''),
        err: () => err.join(''),
        restore() {
            process.stdout.write = stdoutWrite
            process.stderr.write = stderrWrite
        },
    }
}

const clean = () => [message(1, 'Bench Press: 135x5, 145x3', new Date('2026-10-10T18:00:00Z'))]

describe('runCommit publishing', () => {
    test('commits, then republishes the snapshot with the same database', async () => {
        const db = freshDb()
        const captured = captureOutput()
        const published: unknown[] = []
        try {
            const code = await runCommit({
                db,
                client: fakeClient(clean()),
                publish: target => {
                    published.push(target)
                    return 0
                },
            })

            expect(code).toBe(0)
            expect(published).toEqual([db])
            expect(captured.out()).toContain('Committed 1 session(s)')
            expect(captured.out()).toContain('Refreshing the app snapshot')
        } finally {
            captured.restore()
            db.close()
        }
    })

    test('a failed publish is reported but does not fail the ingest', async () => {
        const db = freshDb()
        const captured = captureOutput()
        try {
            const code = await runCommit({
                db,
                client: fakeClient(clean()),
                publish: () => 1,
            })

            expect(code).toBe(0)
            expect(captured.out()).toContain('Committed 1 session(s)')
            expect(captured.err()).toContain('was not published')
            expect(captured.err()).toContain('app:publish')

            const stored = db.query('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }
            expect(stored.n).toBe(1)
        } finally {
            captured.restore()
            db.close()
        }
    })

    test('publish: null skips the snapshot step entirely', async () => {
        const db = freshDb()
        const captured = captureOutput()
        try {
            const code = await runCommit({
                db,
                client: fakeClient(clean()),
                publish: null,
            })

            expect(code).toBe(0)
            expect(captured.out()).toContain('Committed 1 session(s)')
            expect(captured.out()).not.toContain('Refreshing the app snapshot')
        } finally {
            captured.restore()
            db.close()
        }
    })

    test('a refused batch publishes nothing', async () => {
        const db = freshDb()
        const captured = captureOutput()
        const published: unknown[] = []
        try {
            const code = await runCommit({
                db,
                client: fakeClient([
                    message(1, 'Bench Press: 135x5', new Date('2026-10-10T18:00:00Z')),
                    message(2, 'Squat: 225x', new Date('2026-10-11T18:00:00Z')),
                ]),
                publish: target => {
                    published.push(target)
                    return 0
                },
            })

            expect(code).toBe(1)
            expect(published).toEqual([])
            expect(captured.err()).toContain('Refused to commit')
        } finally {
            captured.restore()
            db.close()
        }
    })
})

describe('shouldPublishAfterCommit', () => {
    test('commits publish unless --no-publish is given', () => {
        expect(shouldPublishAfterCommit(['--commit'])).toBe(true)
        expect(shouldPublishAfterCommit(['--commit', '--no-publish'])).toBe(false)
        expect(shouldPublishAfterCommit(['--no-publish'])).toBe(false)
        expect(shouldPublishAfterCommit([])).toBe(false)
    })
})
