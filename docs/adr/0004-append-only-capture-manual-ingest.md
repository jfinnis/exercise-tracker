# Capture is append-only; ingest is a manual, dry-run-first CLI step

Sending a workout (at the gym) and recording it in the database (at the laptop) are separated in time and place — the laptop may be asleep when the email is sent. So capture is append-only and dumb: unprocessed means still in the inbox. Ingestion is a deliberate CLI command run later. It is dry-run by default (prints what it parsed) and requires an explicit `--commit` to write; on commit it archives and labels the source email, making the inbox a literal work queue.

This avoids an always-on daemon, keeps the human in control, and makes mis-parses correctable before anything is written.

## Considered Options

- **An always-on daemon that ingests automatically**: rejected — more moving parts, no review step, and no benefit for a solo pull-based workflow.
- **Track processed message-ids in a dedup table instead of archiving**: rejected — the mailbox-as-queue needs no extra state, and an empty inbox is self-evidently "all imported."

## Amendment (ticket 08): message-id state as a crash-safety backstop

The original decision above kept archiving as the *only* record of what was processed. Ticket 08 later added one piece of message-id state anyway — the `source_msg` column already stored per session, now made `UNIQUE` and checked before each write — so that `ingest --commit` is **idempotent**. This does not reintroduce a separate dedup table (the rejected option above); the mailbox is still the queue. It is a backstop for the gap the original design accepted: commit writes a session then archives its email, so a crash — or the misleading `exit -1` the IMAP teardown can report — between the two would otherwise let a re-run double-write. With the `source_msg` check, a re-run skips the already-written session and simply finishes archiving. The "no extra state" rationale holds for the queue; the small amount of state we do keep buys crash-safety.
