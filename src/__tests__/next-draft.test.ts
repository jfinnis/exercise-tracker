import type { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { runNextDraft } from '../cli.ts'
import { initSchema, openDatabase } from '../db.ts'
import type { ImapClient } from '../imap.ts'
import {
    draftMimeMessage,
    formatDraftBody,
    formatDraftSubject,
    type NextPlan,
    type PreviousFirstSet,
    previousFirstSets,
} from '../next-draft.ts'
import { parseWorkoutEmail } from '../parser.ts'
import { type Period, PROGRAM } from '../program/program.ts'

function freshDb(): Database {
    const db = openDatabase(':memory:')
    initSchema(db)
    return db
}

/** Insert a sessions row directly: `next` reads only date/week/routine. Returns the id. */
function seed(
    db: Database,
    date: string,
    { week = null, routine = null }: { week?: number | null; routine?: string | null } = {}
): number {
    return Number(
        db
            .query('INSERT INTO sessions (date, week, routine) VALUES (?1, ?2, ?3)')
            .run(date, week, routine).lastInsertRowid
    )
}

/** Upsert the exercise by exact name and insert its first set (`position 1`). */
function seedFirstSet(
    db: Database,
    sessionId: number,
    name: string,
    weight: number | null,
    isBodyweight = false
): void {
    const existing = db.query('SELECT id FROM exercises WHERE name = ?1').get(name) as {
        id: number
    } | null
    const exerciseId =
        existing?.id ??
        Number(db.query('INSERT INTO exercises (name) VALUES (?1)').run(name).lastInsertRowid)
    db.query(
        'INSERT INTO sets (session_id, exercise_id, position, weight, is_bodyweight, reps) VALUES (?1, ?2, 1, ?3, ?4, 10)'
    ).run(sessionId, exerciseId, weight, isBodyweight ? 1 : 0)
}

/**
 * In-memory IMAP fake that records how often the draft path connected and what
 * it appended, so `runNextDraft` can be proven to stay off the network for
 * refusals and to append the right MIME message on success.
 */
function fakeDraftClient(): ImapClient & { connects: () => number; appended: () => Buffer[] } {
    const connects = { count: 0 }
    const appended: Buffer[] = []
    return {
        connect() {
            connects.count += 1
            return Promise.resolve()
        },
        logout() {
            return Promise.resolve()
        },
        fetchInbox() {
            return Promise.resolve([])
        },
        archiveAndLabel() {
            return Promise.resolve()
        },
        appendDraft(message) {
            appended.push(message)
            return Promise.resolve()
        },
        connects() {
            return connects.count
        },
        appended() {
            return appended
        },
    }
}

/**
 * Point the env vars at fake credentials for the duration of `fn` — the draft
 * path builds its message from `IMAP_USER`, never needing the network (the
 * client is injected). Restores afterwards, whatever the outcome.
 */
async function withFakeEnv<T>(fn: () => Promise<T>): Promise<T> {
    const user = process.env.IMAP_USER
    const pass = process.env.IMAP_APP_PASSWORD
    process.env.IMAP_USER = 'capture@gmail.com'
    process.env.IMAP_APP_PASSWORD = 'fake'
    try {
        return await fn()
    } finally {
        if (user === undefined) {
            delete process.env.IMAP_USER
        } else {
            process.env.IMAP_USER = user
        }
        if (pass === undefined) {
            delete process.env.IMAP_APP_PASSWORD
        } else {
            process.env.IMAP_APP_PASSWORD = pass
        }
    }
}

/**
 * Route stdout/stderr into arrays so tests can assert messages and the test
 * output stays clean. Writes still go nowhere during the window.
 */
function captureOutput(): {
    out: () => string
    err: () => string
    restore: () => void
} {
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

/** A forced-target position (the shape `--routine x --week n` yields). */
function plan(routine: 'Arms A' | 'Legs A', week: 1 | 2 | 3 | 4 | 5 | 6): NextPlan {
    const period: Period = week <= 2 ? 'A' : week <= 4 ? 'B' : 'C'
    return { kind: 'next', routine, week, period, origin: 'forced' }
}

describe('previousFirstSets', () => {
    test('anchors come from the newest matching session only (labels match case-insensitively)', () => {
        const db = freshDb()
        const older = seed(db, '2026-09-10', { week: 2, routine: 'Arms D' })
        seedFirstSet(db, older, 'DB Row 2A', 100)
        const newest = seed(db, '2026-10-10', { week: 4, routine: 'arms d' })
        seedFirstSet(db, newest, 'DB Row 2A', 115)

        const first = previousFirstSets(db, 'Arms D')

        expect(first.get('db row 2a')).toEqual({ weight: 115, isBodyweight: false })
        db.close()
    })

    test('an exercise the newest session lacks (substituted) has no entry — no fallback', () => {
        const db = freshDb()
        const older = seed(db, '2026-09-10', { week: 2, routine: 'Arms D' })
        seedFirstSet(db, older, 'DB Row 2A', 100)
        const newest = seed(db, '2026-10-10', { week: 4, routine: 'Arms D' })
        seedFirstSet(db, newest, 'Seated Low Row', 140) // swapped in; DB Row 2A skipped

        const first = previousFirstSets(db, 'Arms D')

        expect(first.get('db row 2a')).toBeUndefined()
        expect(first.get('seated low row')).toEqual({ weight: 140, isBodyweight: false })
        db.close()
    })

    test('a bodyweight first set is recorded as such', () => {
        const db = freshDb()
        const id = seed(db, '2026-10-10', { week: 4, routine: 'Arms D' })
        seedFirstSet(db, id, 'Pushup', 45) // weighted pushup line in the same session
        seedFirstSet(db, id, 'Bent Lat Raise', null, true)

        const first = previousFirstSets(db, 'Arms D')

        expect(first.get('pushup')).toEqual({ weight: 45, isBodyweight: false })
        expect(first.get('bent lat raise')).toEqual({ weight: null, isBodyweight: true })
        db.close()
    })

    test('a repeated exercise line keeps the first-inserted position-1 set', () => {
        const db = freshDb()
        const id = seed(db, '2026-10-10', { week: 4, routine: 'Arms D' })
        seedFirstSet(db, id, 'DB Row 2A', 115)
        seedFirstSet(db, id, 'DB Row 2A', 105) // the exercise came around again later

        const first = previousFirstSets(db, 'Arms D')

        expect(first.get('db row 2a')).toEqual({ weight: 115, isBodyweight: false })
        db.close()
    })

    test('no matching session at all: an empty map (fresh start)', () => {
        const db = freshDb()
        seed(db, '2026-10-20', { routine: 'Arms B' })

        expect(previousFirstSets(db, 'Legs A').size).toBe(0)
        db.close()
    })
})

describe('formatDraftSubject', () => {
    test('carries week, routine, and the Period prescription for the Drafts list', () => {
        expect(formatDraftSubject(plan('Arms A', 1))).toBe('Week 1 Arms A (3x15)')
        expect(formatDraftSubject(plan('Arms A', 4))).toBe('Week 4 Arms A (4x12)')
        expect(formatDraftSubject(plan('Legs A', 5))).toBe('Week 5 Legs A (5x10)')
    })
})

describe('formatDraftBody', () => {
    test('with no anchors, every exercise line stays bare in block order', () => {
        const body = formatDraftBody(plan('Arms A', 4), new Map())
        expect(body.split('\n')).toEqual([
            'week: 4',
            'routine: Arms A',
            '',
            'DB Row 1A:',
            'BB Incline Press:',
            '',
            'DB Pullover:',
            'Pushup:',
            '',
            'WG Pulldown:',
            'DB Incline Fly:',
            '',
            'DB Ohd Ext:',
            'Calf Press:',
        ])
    })

    test('the Period C merged quads land as two blocks of 4, no labels, no dates', () => {
        const body = formatDraftBody(plan('Legs A', 5), new Map())
        expect(body.split('\n')).toEqual([
            'week: 5',
            'routine: Legs A',
            '',
            'BB Squat:',
            'DB Lying Leg Curl:',
            'DB Lunge:',
            'RDL:',
            '',
            'Leg Press:',
            'Stand Leg Curl:',
            'DB Calf Raise 1L:',
            'Calf Press:',
        ])
    })

    test('anchors prefill `Weight x`; bodyweight, missing, and null-weight sets stay bare', () => {
        const previous = new Map<string, PreviousFirstSet>([
            ['db row 1a', { weight: 185, isBodyweight: false }],
            ['pushup', { weight: null, isBodyweight: true }],
            ['calf press', { weight: null, isBodyweight: false }], // backfilled null, not bw
        ])

        const body = formatDraftBody(plan('Arms A', 4), previous)
        expect(body.split('\n')).toEqual([
            'week: 4',
            'routine: Arms A',
            '',
            'DB Row 1A: 185x',
            'BB Incline Press:',
            '',
            'DB Pullover:',
            'Pushup:', // bodyweight → bare
            '',
            'WG Pulldown:',
            'DB Incline Fly:',
            '',
            'DB Ohd Ext:',
            'Calf Press:', // null weight, not bodyweight → bare
        ])
    })
})

describe('draftMimeMessage', () => {
    test('is a complete plain-text RFC822 message with CRLF line endings', () => {
        const message = draftMimeMessage({
            subject: 'Week 4 Arms A (4x12)',
            body: 'week: 4\nroutine: Arms A\n\nDB Row 1A: 185x',
            address: 'capture@gmail.com',
            date: new Date('2026-10-25T18:00:00Z'),
        })

        expect(message.toString('utf8')).toBe(
            [
                'From: capture@gmail.com',
                'To: capture@gmail.com',
                'Subject: Week 4 Arms A (4x12)',
                'Date: Sun, 25 Oct 2026 18:00:00 GMT',
                'Content-Type: text/plain; charset=utf-8',
                'Content-Transfer-Encoding: 7bit',
                'MIME-Version: 1.0',
                '',
                'week: 4',
                'routine: Arms A',
                '',
                'DB Row 1A: 185x',
                '',
            ].join('\r\n')
        )
    })
})

describe('the draft format ingest contract (ADR-0010)', () => {
    /**
     * The grammar promise: every exercise line of a Capture Draft, once the
     * user typed set values into it, parses with zero warnings — so a filled
     * draft ingests exactly like hand-typed capture email. Bare lines get a
     * whole value; anchored `Weight x` lines get the reps appended to set one.
     */
    function filled(body: string): string {
        return body
            .split('\n')
            .map(line => {
                if (line.endsWith(':')) {
                    return `${line} 5, 5, 5`
                }
                const value = line.slice(line.indexOf(': ') + 2)
                if (value.endsWith('x')) {
                    return `${line}10, ${value}8, ${value}8`
                }
                return line
            })
            .join('\n')
    }

    test('a filled Arms A draft (Period B) parses cleanly, anchors included, substitutions bare', () => {
        const result = plan('Arms A', 4)
        const sentDate = new Date('2026-10-26T18:00:00Z')

        const db = freshDb()
        const previousId = seed(db, '2026-10-04', { week: 2, routine: 'Arms A' })
        seedFirstSet(db, previousId, 'DB Row 1A', 185)
        seedFirstSet(db, previousId, 'BB Incline Press', 120)
        seedFirstSet(db, previousId, 'DB Pullover', 95)
        seedFirstSet(db, previousId, 'WG Pulldown', 100)
        seedFirstSet(db, previousId, 'DB Incline Fly', 30)
        seedFirstSet(db, previousId, 'DB Ohd Ext', null, true) // bodyweight → bare line
        // Pushup and Calf Press substituted away last time → bare lines.

        const parsed = parseWorkoutEmail(
            filled(formatDraftBody(result, previousFirstSets(db, 'Arms A'))),
            sentDate
        )

        expect(parsed.warnings).toEqual([])
        expect(parsed.routine).toBe('Arms A')
        expect(parsed.week).toBe(4)
        // No `date:` line: the session keys to the send date, not the draft date.
        expect(parsed.date).toBe('2026-10-26')
        const routine = PROGRAM.find(r => r.name === 'Arms A')
        if (routine === undefined) throw new Error('Arms A missing from PROGRAM')
        expect(parsed.exercises.map(exercise => exercise.name)).toEqual(
            routine.periodGroups.B.flatMap(group => group.exercises)
        )
        for (const exercise of parsed.exercises) {
            expect(exercise.sets).toHaveLength(3)
        }
        db.close()
    })

    test('a filled Legs A draft (Period C) parses cleanly across both merged blocks', () => {
        const result = plan('Legs A', 5)
        const db = freshDb() // no history: empty anchor map → all bare lines

        const parsed = parseWorkoutEmail(
            filled(formatDraftBody(result, previousFirstSets(db, 'Legs A'))),
            new Date('2026-10-26T18:00:00Z')
        )

        expect(parsed.warnings).toEqual([])
        expect(parsed.routine).toBe('Legs A')
        expect(parsed.week).toBe(5)
        expect(parsed.exercises).toHaveLength(8)
        expect(parsed.exercises[0]?.name).toBe('BB Squat')
        expect(parsed.exercises[7]?.name).toBe('Calf Press')
        db.close()
    })
})

describe('runNextDraft', () => {
    test('a refusal kind prints plain-next guidance and stays off the network', async () => {
        // Labeled session but no week label 1-6 in reach → ask-week.
        const db = freshDb()
        seed(db, '2026-10-20', { routine: 'Arms B' })
        const client = fakeDraftClient()

        const captured = captureOutput()
        try {
            const code = await withFakeEnv(() => runNextDraft(db, [], client))
            expect(code).toBe(1)
            // The guidance goes where plain `next` prints it (stdout).
            expect(captured.out()).toContain('--week 1-6')
            expect(client.connects()).toBe(0)
            expect(client.appended()).toHaveLength(0)
        } finally {
            captured.restore()
            db.close()
        }
    })

    test('appends the capture draft with first-set anchors from the previous workout', async () => {
        const db = freshDb()
        // The most recent Legs A before this (forced) next: one anchor each, one
        // bodyweight (stays bare), one substituted away (stays bare).
        const previousId = seed(db, '2026-09-20', { week: 2, routine: 'Legs A' })
        seedFirstSet(db, previousId, 'BB Squat', 165)
        seedFirstSet(db, previousId, 'DB Lying Leg Curl', 50)
        seedFirstSet(db, previousId, 'DB Lunge', 40)
        seedFirstSet(db, previousId, 'RDL', 115)
        seedFirstSet(db, previousId, 'Leg Press', 180)
        seedFirstSet(db, previousId, 'Stand Leg Curl', 70)
        seedFirstSet(db, previousId, 'DB Calf Raise 1L', null, true)
        const client = fakeDraftClient()

        const captured = captureOutput()
        try {
            const code = await withFakeEnv(() =>
                runNextDraft(db, ['--routine', 'legs a', '--week', '5'], client)
            )
            expect(code).toBe(0)
            expect(client.connects()).toBe(1)

            const messages = client.appended()
            expect(messages).toHaveLength(1)
            const text = (messages[0] ?? Buffer.alloc(0)).toString('utf8')
            expect(text).toContain('From: capture@gmail.com')
            expect(text).toContain('To: capture@gmail.com')
            expect(text).toContain('Subject: Week 5 Legs A (5x10)')
            expect(text).toContain('routine: Legs A')
            expect(text).toContain('BB Squat: 165x')
            expect(text).toContain('RDL: 115x')
            expect(text).toContain('DB Calf Raise 1L:') // bodyweight → bare
            expect(text).toContain('Calf Press:') // substituted away → bare
            expect(text).not.toContain('bw x')

            expect(captured.out()).toContain('Draft saved to capture@gmail.com Drafts')
        } finally {
            captured.restore()
            db.close()
        }
    })

    test('unknown options exit 1 without connecting', async () => {
        const db = freshDb()
        const client = fakeDraftClient()

        const captured = captureOutput()
        try {
            await withFakeEnv(async () => {
                expect(await runNextDraft(db, ['--bogus'], client)).toBe(1)
            })
            expect(captured.err()).toContain('unknown option for next: --bogus')
            expect(client.connects()).toBe(0)
        } finally {
            captured.restore()
            db.close()
        }
    })

    test('--routine without --week exits 1 without connecting', async () => {
        const db = freshDb()
        const client = fakeDraftClient()

        const captured = captureOutput()
        try {
            await withFakeEnv(async () => {
                expect(await runNextDraft(db, ['--routine', 'legs a'], client)).toBe(1)
            })
            expect(captured.err()).toContain('--routine requires --week 1-6')
            expect(client.connects()).toBe(0)
        } finally {
            captured.restore()
            db.close()
        }
    })
})
