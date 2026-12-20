import { describe, expect, test } from 'bun:test'
import { run } from '../cli.ts'
import { usage } from '../usage.ts'

describe('cli', () => {
    test('usage mentions the ingest command', () => {
        expect(usage()).toContain('ingest')
    })

    test('usage mentions the weight command', () => {
        expect(usage()).toContain('weight')
    })

    test('usage mentions the profile and waist commands', () => {
        expect(usage()).toContain('profile --height')
        expect(usage()).toContain('waist 38')
    })

    test('no command exits 0 (prints usage)', async () => {
        expect(await run([])).toBe(0)
    })

    test('help exits 0', async () => {
        expect(await run(['help'])).toBe(0)
    })

    test('version flags exit 0', async () => {
        expect(await run(['version'])).toBe(0)
        expect(await run(['--version'])).toBe(0)
        expect(await run(['-v'])).toBe(0)
    })

    test('unknown command exits 1', async () => {
        expect(await run(['nope'])).toBe(1)
    })

    test('ingest without credentials fails cleanly (exit 1, no throw)', async () => {
        const user = process.env.IMAP_USER
        const pass = process.env.IMAP_APP_PASSWORD
        delete process.env.IMAP_USER
        delete process.env.IMAP_APP_PASSWORD
        try {
            expect(await run(['ingest'])).toBe(1)
        } finally {
            if (user !== undefined) process.env.IMAP_USER = user
            if (pass !== undefined) process.env.IMAP_APP_PASSWORD = pass
        }
    })

    // The successful `ingest` path is tested at the ingestDryRun/formatSession
    // seam in ingest.test.ts; a live run requires a real IMAP account.
})
