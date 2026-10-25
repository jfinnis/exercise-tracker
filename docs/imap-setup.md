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

App Passwords are only available once 2-Step Verification is on. **Adding an
Authenticator app on its own is not enough** — you must actually turn on
2-Step Verification.

1. Sign in to the dedicated account.
2. Go to Google Account → **Security**.
3. Click **2-Step Verification** (it will say "off") and finish the prompts
   until the page shows it is **On**.

## 3. Generate an App Password

1. Open the App Passwords page. There is no menu item for it; either search
   **"App passwords"** in the Google Account search bar, or go directly to
   <https://myaccount.google.com/apppasswords>. (That page only works once 2FA
   is on — if it errors or redirects, finish step 2 first.)
2. Create a new App Password (any app name, e.g. "workout-capture").
3. Google shows a 16-character password displayed as four groups of four (for
   example `abcd efgh ijkl mnop`). Copy it now — it is shown only once.

Store it **without the spaces** (`abcdefghijklmnop`); the spaces are only a
display aid and are not part of the password. (The client strips any spaces
defensively, so a value pasted with them still works, but no-spaces is the
canonical form.)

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
IMAP_APP_PASSWORD=abcdefghijklmnop
```

## What the client does

- Connects over TLS and lists the messages currently in the **inbox**
  (unprocessed = still in the inbox, per
  [ADR-0004](adr/0004-append-only-capture-manual-ingest.md)).
- Returns each message's plain-text body and its message-id.
- On an explicit `markIngested` call (invoked only on `--commit`, ticket 06),
  archives the message out of the inbox and applies an `ingested` Gmail label,
  so the inbox stays a work queue. Archiving is **never** automatic on fetch.
- Provides `appendDraft` for `next --draft`: an IMAP APPEND into this
  account's Drafts mailbox with the `\Draft` flag, saving a pre-filled capture
  email as a draft (see [ADR-0010](adr/0010-capture-drafts-via-imap-append.md)).

## Draft pre-fill on the phone (`next --draft`)

`next --draft` appends a pre-filled capture email — subject with week, Routine,
and the Period's sets×reps; body with `week:`/`routine:` labels and one
`Exercise:` line per prescribed exercise — to **this account's** Drafts. Lines
carry a first-set anchor when the data has one: the previous workout labeled
with that same Routine supplies each weighted set's opening value, rendered as
`Name: 165x` — bodyweight sets (and exercises substituted away last time) get
a bare `Name:` line instead. One-time phone setup:

1. Add the capture account to the phone's mail app (Gmail app → account
   settings → **Add account**, sign in to the dedicated account).
2. After running `next --draft` on the laptop, the draft appears under that
   account's **Drafts**. Open it, type the reps right after each `x`
   (`165x10, 165x12`, or `bw`-style tokens for bare lines — the set grammar of
   ADR-0005), edit a prefilled weight that no longer fits, and send. It then
   ingests like any capture email.

Notes:

- Fill or delete every exercise line before sending — an unmodified line
  (`165x` with no reps, or a bare colon) is a parse warning, and
  `ingest --commit` refuses a batch with warnings (all-or-nothing).
- If `next --draft` exits non-zero, check the Drafts folder before re-running:
  a torn-down IMAP connection can report failure even after a successful
  append, and re-running simply appends a second draft.
