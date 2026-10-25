import { ImapFlow, type ImapFlowOptions } from 'imapflow'
import { simpleParser } from 'mailparser'

/**
 * The Gmail label applied to a message when it is ingested. Archiving moves the
 * message out of the inbox (so the inbox stays a work queue, per ADR-0004) and
 * this label records that it was captured.
 */
export const INGESTED_LABEL = 'ingested'

/** A message as the capture side exposes it: plain-text body, message-id, and sent date. */
export interface FetchedMessage {
    /** IMAP UID, used to address the message for archiving. */
    uid: number
    /** The plain-text body of the email. */
    body: string
    /** The RFC822 Message-ID header, used as the session's source-msg for traceability. */
    messageId: string
    /**
     * When the email was sent. Ingest uses this as the session date when the body
     * has no `date:` override (see ticket 03). Falls back to the IMAP internal
     * date, then to the fetch time, so it is always a real Date.
     */
    sentDate: Date
}

/**
 * The seam the capture logic is written against. A real implementation talks to
 * Gmail over IMAP (see `createImapClient`); tests supply an in-memory fake. The
 * interface is deliberately narrow — only the operations ticket 04 needs.
 */
export interface ImapClient {
    /** Open the connection and authenticate. */
    connect: () => Promise<void>
    /** Close the connection cleanly. */
    logout: () => Promise<void>
    /** List the messages currently in the inbox (unprocessed = still in inbox). */
    fetchInbox: () => Promise<FetchedMessage[]>
    /** Archive a message out of the inbox and apply the given Gmail label. */
    archiveAndLabel: (uid: number, label: string) => Promise<void>
    /**
     * Save a draft: append a fully-formed RFC822 message to the account's
     * Drafts mailbox with the `\Draft` flag — Gmail presents it as an ordinary
     * draft on web and mobile (see ADR-0010).
     */
    appendDraft: (message: Buffer) => Promise<void>
}

/** The subset of environment variables the IMAP client reads. */
export interface ImapEnv {
    IMAP_USER?: string | undefined
    IMAP_APP_PASSWORD?: string | undefined
    IMAP_HOST?: string | undefined
    IMAP_PORT?: string | undefined
}

/**
 * Build the imapflow connection options from environment variables. Credentials
 * come from the environment so no secret is ever committed (`.env` is gitignored).
 * Defaults target Gmail; host/port can be overridden for testing against another
 * server. Throws when a required variable is missing.
 */
export function imapConfigFromEnv(env: ImapEnv): ImapFlowOptions {
    const user = env.IMAP_USER
    if (!user) {
        throw new Error('IMAP_USER is not set (the dedicated Gmail address to read from)')
    }

    const rawPass = env.IMAP_APP_PASSWORD
    if (!rawPass) {
        throw new Error(
            'IMAP_APP_PASSWORD is not set (the Gmail App Password for the capture account)'
        )
    }
    // Gmail shows the 16-character App Password in four space-separated groups
    // for readability, but IMAP auth rejects the spaces. Strip them so the
    // value works whether it was copied with or without the display spaces.
    const pass = rawPass.replace(/\s/g, '')

    const host = env.IMAP_HOST ?? 'imap.gmail.com'
    const port = env.IMAP_PORT === undefined ? 993 : Number(env.IMAP_PORT)

    return {
        host,
        port,
        secure: true,
        auth: { user, pass },
    }
}

/**
 * Extract the plain-text body and message-id from a raw RFC822 message. The
 * text/plain part is preferred; the message-id falls back to an empty string
 * when the header is absent so the caller always gets a string.
 */
export async function extractMessage(source: Buffer): Promise<{ body: string; messageId: string }> {
    const parsed = await simpleParser(source)
    return {
        body: parsed.text ?? '',
        messageId: parsed.messageId ?? '',
    }
}

/** List the plain-text body and message-id of every message in the inbox. */
export function listMessages(client: ImapClient): Promise<FetchedMessage[]> {
    return client.fetchInbox()
}

/**
 * Mark a message as ingested: archive it out of the inbox and apply the
 * "ingested" label. This is a separate operation the caller invokes explicitly
 * (ingest triggers it only on `--commit`, see ticket 06) — never automatic on
 * fetch.
 */
export function markIngested(client: ImapClient, uid: number): Promise<void> {
    return client.archiveAndLabel(uid, INGESTED_LABEL)
}

/** Gmail's "All Mail" mailbox; moving a message here archives it out of the inbox. */
const GMAIL_ALL_MAIL = '[Gmail]/All Mail'

/** Gmail's Drafts mailbox; the fallback when special-use discovery can't confirm a name. */
const GMAIL_DRAFTS = '[Gmail]/Drafts'

/**
 * Create a real IMAP client backed by imapflow, talking to the configured
 * account. The returned object implements the `ImapClient` seam so the capture
 * logic above does not depend on imapflow directly.
 */
export function createImapClient(config: ImapFlowOptions): ImapClient {
    const flow = new ImapFlow({ ...config, logger: false })

    return {
        async connect() {
            await flow.connect()
        },

        async logout() {
            await flow.logout()
        },

        async fetchInbox() {
            const messages: FetchedMessage[] = []
            const lock = await flow.getMailboxLock('INBOX')
            try {
                for await (const msg of flow.fetch('1:*', {
                    uid: true,
                    source: true,
                    envelope: true,
                    internalDate: true,
                })) {
                    if (!msg.source) continue
                    const { body, messageId } = await extractMessage(msg.source)
                    // Prefer the envelope Date header, fall back to the IMAP internal
                    // date, then to now — so sentDate is always a real Date. The
                    // envelope date may arrive as a string, so coerce it.
                    const rawDate = msg.envelope?.date ?? msg.internalDate
                    const sentDate = rawDate ? new Date(rawDate) : new Date()
                    messages.push({ uid: msg.uid, body, messageId, sentDate })
                }
            } finally {
                lock.release()
            }
            return messages
        },

        async archiveAndLabel(uid, label) {
            const lock = await flow.getMailboxLock('INBOX')
            try {
                // Address the message by UID (the `{ uid: true }` option tells imapflow
                // the range is a UID). Apply the label first (Gmail exposes labels as
                // flags via X-GM-LABELS), then move the message to All Mail, which removes
                // it from the inbox.
                await flow.messageFlagsAdd(uid, [label], { uid: true })
                await flow.messageMove(uid, GMAIL_ALL_MAIL, { uid: true })
            } finally {
                lock.release()
            }
        },

        async appendDraft(message) {
            // Discover the Drafts mailbox by special-use flag (like All Mail's
            // role above) so a renamed or localized mailbox never matters; fall
            // back to Gmail's fixed name when the server declares nothing.
            const boxes = await flow.list()
            const drafts = boxes.find(box => box.specialUse === '\\Drafts')?.path ?? GMAIL_DRAFTS
            const lock = await flow.getMailboxLock(drafts)
            try {
                // IMAP APPEND is how a client "saves a draft": the `\Draft` flag plus
                // the Drafts mailbox makes Gmail show the message as a working draft.
                // imapflow resolves `false` on an APPEND NO response instead of
                // throwing — surface that as a real error.
                const appended = await flow.append(drafts, message, ['\\Draft'])
                if (appended === false) {
                    throw new Error('IMAP APPEND into Drafts was refused by the server')
                }
            } finally {
                lock.release()
            }
        },
    }
}
