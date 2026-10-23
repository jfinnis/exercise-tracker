# Sessions carry a typed routine label; Next trusts labels only, with no heuristics

To answer "what's next" (the `next` command, added with this ADR), the tracker must know which Routine each performed Session was. We extend the capture format with an optional `routine:` header line and the sessions table with a nullable `routine` column (dry run soft-warns unknown names, exactly as the week line does per ADR-0007) — but capture stays fully typed: ingest stores only what the email states, no historical backfill is performed by the app, and `next` derives position purely as successor arithmetic over labeled sessions. Sessions without a label (jogs, abs sessions, break-in days, forgotten labels) are invisible to `next`; the cost of a forgotten label is a stale-but-honest "what's next", visible in the dry run and fixed by a manual SQL edit — the same fix the user already owns via their master note backfill.

## Considered Options

- **Content-match performed exercises against Routine exercise lists** (in `next` or worse, at ingest): rejected — this recreates the exact failure mode ADR-0007 rejected at capture time: heuristics that silently desync from reality, decided on the user's behalf and indistinguishable from truth. With labels typed at capture and history backfilled by hand, matching adds complexity and no benefit.
- **Auto-backfilling historical sessions by matching**: rejected for the same reason, plus it writes guesses into append-only history (ADR-0004).
