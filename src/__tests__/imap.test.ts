import { describe, expect, test } from 'bun:test'
import type { FetchedMessage, ImapClient } from '../imap.ts'
import {
    extractMessage,
    INGESTED_LABEL,
    imapConfigFromEnv,
    listMessages,
    markIngested,
} from '../imap.ts'

/**
 * A minimal in-memory fake of the IMAP seam. It records which operations the
 * caller issued so a test can assert that archiving moves a message out of the
 * inbox and applies the "ingested" label, without touching a real server.
 */
function fakeClient(inbox: FetchedMessage[]): ImapClient & {
    archived: Array<{ uid: number; label: string }>
    drafts: Buffer[]
} {
    const archived: Array<{ uid: number; label: string }> = []
    const drafts: Buffer[] = []
    return {
        archived,
        drafts,
        connect() {
            return Promise.resolve()
        },
        logout() {
            return Promise.resolve()
        },
        fetchInbox() {
            return Promise.resolve(inbox)
        },
        archiveAndLabel(uid, label) {
            archived.push({ uid, label })
            return Promise.resolve()
        },
        appendDraft(message) {
            drafts.push(message)
            return Promise.resolve()
        },
    }
}

/** A tiny raw RFC822 message with a plain-text body and a Message-ID header. */
function rawEmail(messageId: string, body: string): Buffer {
    const lines = [
        'From: gym@example.com',
        'To: capture@example.com',
        'Subject: workout',
        `Message-ID: ${messageId}`,
        'Content-Type: text/plain; charset=utf-8',
        '',
        body,
    ]
    return Buffer.from(lines.join('\r\n'))
}

describe('imapConfigFromEnv', () => {
    test('reads host, user, and app password from the documented env vars', () => {
        const config = imapConfigFromEnv({
            IMAP_USER: 'capture@gmail.com',
            IMAP_APP_PASSWORD: 'fake-app-password',
        })

        expect(config).toEqual({
            host: 'imap.gmail.com',
            port: 993,
            secure: true,
            auth: { user: 'capture@gmail.com', pass: 'fake-app-password' },
        })
    })

    test('strips the display spaces Gmail shows in the app password', () => {
        // Gmail presents the 16-char App Password as four space-separated groups,
        // but IMAP auth rejects the spaces, so they must be removed.
        const config = imapConfigFromEnv({
            IMAP_USER: 'capture@gmail.com',
            IMAP_APP_PASSWORD: 'fake pass with spaces',
        })

        expect(config.auth).toEqual({ user: 'capture@gmail.com', pass: 'fakepasswithspaces' })
    })

    test('allows overriding host and port from env', () => {
        const config = imapConfigFromEnv({
            IMAP_USER: 'capture@gmail.com',
            IMAP_APP_PASSWORD: 'fake-app-password',
            IMAP_HOST: 'imap.example.com',
            IMAP_PORT: '1993',
        })

        expect(config.host).toBe('imap.example.com')
        expect(config.port).toBe(1993)
    })

    test('throws a helpful error when the user env var is missing', () => {
        expect(() => imapConfigFromEnv({ IMAP_APP_PASSWORD: 'secret' })).toThrow('IMAP_USER')
    })

    test('throws a helpful error when the app password env var is missing', () => {
        expect(() => imapConfigFromEnv({ IMAP_USER: 'capture@gmail.com' })).toThrow(
            'IMAP_APP_PASSWORD'
        )
    })
})

describe('extractMessage', () => {
    test('extracts the plain-text body and message-id from a raw MIME message', async () => {
        const raw = rawEmail('<abc123@mail.gmail.com>', 'Bench Press: 135x5\nPlank: 60, 50, 40')

        const message = await extractMessage(raw)

        expect(message.messageId).toBe('<abc123@mail.gmail.com>')
        expect(message.body).toContain('Bench Press: 135x5')
        expect(message.body).toContain('Plank: 60, 50, 40')
    })

    test('prefers the text/plain part of a multipart message', async () => {
        const boundary = 'XYZ'
        const raw = Buffer.from(
            [
                'From: gym@example.com',
                'Message-ID: <multi@mail.gmail.com>',
                `Content-Type: multipart/alternative; boundary="${boundary}"`,
                '',
                `--${boundary}`,
                'Content-Type: text/plain; charset=utf-8',
                '',
                'Squat: 225x5',
                `--${boundary}`,
                'Content-Type: text/html; charset=utf-8',
                '',
                '<p>Squat: 225x5</p>',
                `--${boundary}--`,
            ].join('\r\n')
        )

        const message = await extractMessage(raw)

        expect(message.body).toContain('Squat: 225x5')
        expect(message.body).not.toContain('<p>')
    })

    test('falls back to an empty message-id when the header is absent', async () => {
        const raw = Buffer.from(
            ['From: gym@example.com', 'Content-Type: text/plain', '', 'Deadlift: 315x3'].join(
                '\r\n'
            )
        )

        const message = await extractMessage(raw)

        expect(message.messageId).toBe('')
        expect(message.body).toContain('Deadlift: 315x3')
    })
})

describe('listMessages', () => {
    test('returns the body and message-id of every inbox message', async () => {
        const d1 = new Date('2026-10-10T18:00:00Z')
        const d2 = new Date('2026-10-11T18:00:00Z')
        const client = fakeClient([
            { uid: 1, body: 'Bench Press: 135x5', messageId: '<a@mail>', sentDate: d1 },
            { uid: 2, body: 'Squat: 225x5', messageId: '<b@mail>', sentDate: d2 },
        ])

        const messages = await listMessages(client)

        expect(messages).toEqual([
            { uid: 1, body: 'Bench Press: 135x5', messageId: '<a@mail>', sentDate: d1 },
            { uid: 2, body: 'Squat: 225x5', messageId: '<b@mail>', sentDate: d2 },
        ])
    })

    test('returns an empty list when the inbox is empty', async () => {
        const client = fakeClient([])

        expect(await listMessages(client)).toEqual([])
    })
})

describe('appendDraft', () => {
    test('records the draft message on the seam (separate from inbox traffic)', async () => {
        const client = fakeClient([])
        const message = Buffer.from(
            [
                'From: capture@gmail.com',
                'To: capture@gmail.com',
                'Subject: Week 4 Arms A (4x12)',
                'Content-Type: text/plain; charset=utf-8',
                '',
                'week: 4',
                'routine: Arms A',
                '',
                'DB Row 1A:',
            ].join('\r\n')
        )

        await client.appendDraft(message)
        await client.fetchInbox()

        expect(client.drafts).toEqual([message])
    })
})

describe('markIngested', () => {
    test('archives the message out of the inbox and applies the ingested label', async () => {
        const client = fakeClient([
            { uid: 7, body: 'Row: 95x10', messageId: '<c@mail>', sentDate: new Date() },
        ])

        await markIngested(client, 7)

        expect(client.archived).toEqual([{ uid: 7, label: INGESTED_LABEL }])
    })

    test('does not archive anything just from listing (fetch stays read-only)', async () => {
        const client = fakeClient([
            { uid: 7, body: 'Row: 95x10', messageId: '<c@mail>', sentDate: new Date() },
        ])

        await listMessages(client)

        expect(client.archived).toEqual([])
    })
})
