import { createImapClient, imapConfigFromEnv } from './imap.ts'
import { formatSession, ingestDryRun } from './ingest.ts'
import { usage } from './usage.ts'

type ExitCode = 0 | 1

/**
 * Run the dry-run ingest against the configured Gmail account and print a
 * summary of every unprocessed email. Reads only — nothing is written or
 * archived (ticket 05). The `--commit` path is ticket 06.
 */
async function runIngest(): Promise<ExitCode> {
    const config = imapConfigFromEnv({
        IMAP_USER: process.env.IMAP_USER,
        IMAP_APP_PASSWORD: process.env.IMAP_APP_PASSWORD,
        IMAP_HOST: process.env.IMAP_HOST,
        IMAP_PORT: process.env.IMAP_PORT,
    })
    const client = createImapClient(config)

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
                return await runIngest()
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
