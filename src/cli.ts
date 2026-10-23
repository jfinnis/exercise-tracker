import type { Database } from 'bun:sqlite'
import { DEFAULT_DB_PATH, initSchema, openDatabase } from './db.ts'
import { createImapClient, imapConfigFromEnv } from './imap.ts'
import { formatSession, ingestCommit, ingestDryRun } from './ingest.ts'
import type { NextResult } from './next.ts'
import { formatNext, nextWorkout } from './next.ts'
import { type RoutineName, routineByName } from './program/program.ts'
import { usage } from './usage.ts'

type ExitCode = 0 | 1

function imapConfig() {
    return imapConfigFromEnv({
        IMAP_USER: process.env.IMAP_USER,
        IMAP_APP_PASSWORD: process.env.IMAP_APP_PASSWORD,
        IMAP_HOST: process.env.IMAP_HOST,
        IMAP_PORT: process.env.IMAP_PORT,
    })
}

/**
 * Dry run (default): print a summary of every unprocessed email. Reads only —
 * nothing is written or archived (ticket 05, ADR-0004).
 */
async function runDryRun(): Promise<ExitCode> {
    const client = createImapClient(imapConfig())
    await client.connect()
    try {
        const items = await ingestDryRun(client)
        if (items.length === 0) {
            process.stdout.write('No unprocessed emails in the inbox.\n')
            return 0
        }
        process.stdout.write(`Dry run — ${items.length} email(s) to ingest (nothing written):\n\n`)
        for (const item of items) {
            process.stdout.write(`${formatSession(item.session)}\n\n`)
        }
        return 0
    } finally {
        await client.logout()
    }
}

/**
 * Commit: write every session to the database and archive its source email —
 * but only if the whole batch parses cleanly. If any email has warnings, nothing
 * is written or archived; the warnings are printed so the user can fix and resend
 * (ticket 07 all-or-nothing policy).
 */
async function runCommit(): Promise<ExitCode> {
    const client = createImapClient(imapConfig())
    const db = openDatabase(DEFAULT_DB_PATH)
    initSchema(db)
    await client.connect()
    try {
        const result = await ingestCommit(client, db)
        if (result.committed) {
            process.stdout.write(`Committed ${result.count} session(s) to ${DEFAULT_DB_PATH}.\n`)
            return 0
        }

        process.stderr.write('Refused to commit — some emails have warnings. Nothing written.\n')
        process.stderr.write('Fix these and resend, then run ingest --commit again:\n\n')
        for (const item of result.items) {
            if (item.session.warnings.length > 0) {
                process.stderr.write(`${formatSession(item.session)}\n\n`)
            }
        }
        return 1
    } finally {
        await client.logout()
        db.close()
    }
}

/**
 * Parse `next`'s flags. `--week` must be an integer 1-6 (it picks a Period);
 * `--routine` must be one of the Program's six routine names (case-insensitive).
 * Returns the flags as the user typed them — pairing validation lives in
 * `runNext`, so `--routine legs a --week 5` and flags in either order parse.
 */
function parseNextArgs(args: string[]): {
    week?: 1 | 2 | 3 | 4 | 5 | 6
    routine?: RoutineName
    error?: string
} {
    let week: 1 | 2 | 3 | 4 | 5 | 6 | undefined
    let routine: RoutineName | undefined
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]
        if (arg === '--week') {
            const raw = args[i + 1]
            i += 1
            const value = Number(raw)
            if (!Number.isInteger(value) || value < 1 || value > 6) {
                return { error: `--week must be an integer 1-6, got: ${String(raw)}` }
            }
            week = value as 1 | 2 | 3 | 4 | 5 | 6
            continue
        }
        if (arg === '--routine') {
            const raw = args[i + 1]
            i += 1
            const name = routineByName(raw ?? '')
            if (name === null) {
                return {
                    error: `--routine must be one of Arms A, Arms B, Legs A, Arms C, Arms D, Legs B, got: ${String(raw)}`,
                }
            }
            routine = name
            continue
        }
        return { error: `unknown option for next: ${String(arg)}` }
    }
    return { week, routine }
}

/**
 * `next` (ADR-0008): read-only position assessment. Opens the database first so
 * the routine column exists even on pre-ADR-0008 databases (the migration in
 * initSchema); writes nothing, reads only the sessions table.
 */
function emit(result: NextResult): ExitCode {
    process.stdout.write(`${formatNext(result)}\n`)
    return result.kind === 'stored-unknown' ? 1 : 0
}

export function runNext(db: Database, args: string[]): ExitCode {
    const parsed = parseNextArgs(args)
    if (parsed.error !== undefined) {
        process.stderr.write(`next: ${parsed.error}\n`)
        return 1
    }

    if (parsed.routine === undefined) {
        return emit(nextWorkout(db, { week: parsed.week }))
    }
    if (parsed.week === undefined) {
        process.stderr.write('next: --routine requires --week 1-6\n')
        return 1
    }
    return emit(nextWorkout(db, { routine: parsed.routine, week: parsed.week }))
}

/** Route `ingest` to dry-run (default) or commit (`--commit`). */
async function runIngest(argv: string[]): Promise<ExitCode> {
    return argv.includes('--commit') ? await runCommit() : await runDryRun()
}

export async function run(argv: string[]): Promise<ExitCode> {
    const [command] = argv

    switch (command) {
        case undefined:
        case 'help':
        case '--help':
        case '-h':
            process.stdout.write(usage())
            return 0

        case 'ingest':
            try {
                return await runIngest(argv.slice(1))
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error)
                process.stderr.write(`ingest failed: ${message}\n`)
                return 1
            }

        case 'next': {
            const db = openDatabase(DEFAULT_DB_PATH)
            initSchema(db)
            try {
                return runNext(db, argv.slice(1))
            } finally {
                db.close()
            }
        }

        default:
            process.stderr.write(`Unknown command: ${command}\n\n`)
            process.stderr.write(usage())
            return 1
    }
}

if (import.meta.main) {
    process.exit(await run(process.argv.slice(2)))
}
