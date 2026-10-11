# Capture is append-only; ingest is a manual, dry-run-first CLI step

Sending a workout (at the gym) and recording it in the database (at the laptop) are separated in time and place — the laptop may be asleep when the email is sent. So capture is append-only and dumb: unprocessed means still in the inbox. Ingestion is a deliberate CLI command run later. It is dry-run by default (prints what it parsed) and requires an explicit `--commit` to write; on commit it archives and labels the source email, making the inbox a literal work queue.

This avoids an always-on daemon, keeps the human in control, and makes mis-parses correctable before anything is written.

## Considered Options

- **An always-on daemon that ingests automatically**: rejected — more moving parts, no review step, and no benefit for a solo pull-based workflow.
- **Track processed message-ids in a dedup table instead of archiving**: rejected — the mailbox-as-queue needs no extra state, and an empty inbox is self-evidently "all imported."
