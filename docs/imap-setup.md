# IMAP capture account setup

The capture side (ticket 04) reads workout emails from a **dedicated Gmail
account** over IMAP, using an App Password (see
[ADR-0003](adr/0003-email-imap-capture-transport.md)). This file is the one-time
setup checklist and the contract for the environment variables the client reads.

## 1. Create the dedicated Gmail account

Create a brand-new Gmail account used only for workout capture — not a personal
inbox and not a `+alias`. A dedicated account keeps the ingest query trivially
"everything in the inbox" and removes any risk of touching real mail.

## 2. Enable 2-Step Verification (2FA)

App Passwords are only available once 2-Step Verification is on.

1. Sign in to the dedicated account.
2. Go to Google Account → **Security**.
3. Turn on **2-Step Verification** and finish the prompts.

## 3. Generate an App Password

1. In Google Account → **Security**, open **App passwords** (search for it if it
   is not listed; it appears only after 2FA is enabled).
2. Create a new App Password (any app name, e.g. "workout-capture").
3. Google shows a 16-character password, usually displayed as four groups of
   four (for example `abcd efgh ijkl mnop`). Copy it. You can paste it with or
   without the spaces.

The App Password is the value of `IMAP_APP_PASSWORD` below. Store it only in a
local `.env` file — `.env` and `.env.*` are gitignored, so the secret is never
committed.

## 4. Confirm IMAP is enabled

In the dedicated account: Gmail → **Settings** → **Forwarding and POP/IMAP** →
enable **IMAP access**.

## Environment variables

The client reads these variables (see `imapConfigFromEnv` in `src/imap.ts`):

| Variable            | Required | Default          | Meaning                                             |
| ------------------- | -------- | ---------------- | --------------------------------------------------- |
| `IMAP_USER`         | yes      | —                | The dedicated Gmail address to read from.           |
| `IMAP_APP_PASSWORD` | yes      | —                | The 16-character Gmail App Password from step 3.    |
| `IMAP_HOST`         | no       | `imap.gmail.com` | IMAP server host. Override only for testing.        |
| `IMAP_PORT`         | no       | `993`            | IMAP server port (TLS).                             |

Example `.env` (not committed):

```sh
IMAP_USER=my-capture-account@gmail.com
IMAP_APP_PASSWORD=abcd efgh ijkl mnop
```

## What the client does

- Connects over TLS and lists the messages currently in the **inbox**
  (unprocessed = still in the inbox, per
  [ADR-0004](adr/0004-append-only-capture-manual-ingest.md)).
- Returns each message's plain-text body and its message-id.
- On an explicit `markIngested` call (invoked only on `--commit`, ticket 06),
  archives the message out of the inbox and applies an `ingested` Gmail label,
  so the inbox stays a work queue. Archiving is **never** automatic on fetch.
