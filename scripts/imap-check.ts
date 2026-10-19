/**
 * Connectivity diagnostic for the dedicated Gmail capture account. Reads
 * IMAP_USER / IMAP_APP_PASSWORD from the environment (Bun auto-loads .env),
 * connects over IMAP, lists the inbox, and reports how many messages are waiting.
 * Handy for confirming credentials/IMAP are set up before running ingest.
 * Run: bun run scripts/imap-check.ts
 */
import { createImapClient, imapConfigFromEnv, listMessages } from '../src/imap.ts'

async function main() {
    const config = imapConfigFromEnv({
        IMAP_USER: process.env.IMAP_USER,
        IMAP_APP_PASSWORD: process.env.IMAP_APP_PASSWORD,
        IMAP_HOST: process.env.IMAP_HOST,
        IMAP_PORT: process.env.IMAP_PORT,
    })

    const client = createImapClient(config)
    process.stdout.write(`Connecting to ${config.host} as ${config.auth?.user} ...\n`)
    await client.connect()
    try {
        const messages = await listMessages(client)
        process.stdout.write(`Connected. ${messages.length} message(s) in the inbox.\n`)
        for (const m of messages) {
            const firstLine = m.body.split('\n')[0]?.slice(0, 60) ?? ''
            process.stdout.write(`  - ${m.sentDate.toISOString().slice(0, 10)}  ${firstLine}\n`)
        }
    } finally {
        await client.logout()
    }
}

main().catch(error => {
    process.stderr.write(`IMAP check failed: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
})
