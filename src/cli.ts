import { DEFAULT_DB_PATH, initSchema, openDatabase } from './db.ts'
import { createImapClient, imapConfigFromEnv } from './imap.ts'
import { formatSession, ingestCommit, ingestDryRun } from './ingest.ts'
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

        default:
            process.stderr.write(`Unknown command: ${command}\n\n`)
            process.stderr.write(usage())
            return 1
    }
}

if (import.meta.main) {
    process.exit(await run(process.argv.slice(2)))
}
