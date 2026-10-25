# Capture drafts: `next --draft` pre-fills a Gmail draft via IMAP APPEND

Creating the workout email at the gym means typing the derived week, the Routine, and every exercise name before a single number can be entered — on a phone, between sets. `next --draft` moves the parts that are already known onto the phone instead: it prints the regular `next` output, builds the whole capture skeleton — subject `Week n <Routine> (<sets>x<reps>)`, body with `week:`/`routine:` headers already filled and one bare `Exercise:` line per prescribed exercise in Period order — and appends it to the capture account's Drafts mailbox over IMAP with the `\Draft` flag, using the same account and App Password as `ingest` (ADR-0003's transport, one more operation on the same seam). Gmail presents it as an ordinary draft; at the gym the user opens it on the phone, types the set values after each colon, and sends. From there delivery and ingestion are byte-for-byte the path hand-typed email already takes.

The draft must follow the capture grammar exactly (ADR-0005 set notation, ADR-0006 exact names, ADR-0008 typed labels), because after filling it has to parse with zero warnings under the all-or-nothing commit policy (ADR-0004). Prescription facts (sets×reps) and the only human-readable context therefore live in the subject: any editorial line in the body would parse as an exercise-with-garbage and fail `ingest --commit`. There is no `date:` line at all — the parser keys the session to the send date, which is correct whenever the workout actually happens, even if the draft was created the night before.

## Considered Options

- **The Gmail REST API (`users.drafts.create`)**: rejected as the transport — it authenticates only through OAuth2 scopes, which ADR-0003 declined for this account, and App Passwords do not authorize it. The app-password path needs no new credentials, no token storage, and no Google Cloud project; IMAP APPEND into `Drafts` is one operation.
- **Drafting into the user's personal account** (so the phone shows the draft where they already compose): rejected — creating a draft there requires IMAP credentials to the personal mailbox, expanding this laptop's blast radius into personal mail. Adding the capture account to the phone's mail app is a one-time, user-owned setup instead.
- **Sending a skeleton email to the capture address** to be corrected later: rejected — an unfilled skeleton is unparseable (every empty line is a warning) and would poison the ingestion queue it was supposed to feed.

## Consequences

- IMAP-appended drafts are long-standing Gmail behavior, but not a formally documented contract. Same posture as ADR-0003: if Gmail stops honoring APPEND into the Drafts mailbox, the transport (not the data model) is what gets revisited.
- Drafts are append-only (ADR-0004's ethos): re-running `next --draft` creates a second draft; deleting strays happens in Gmail by hand, never from the CLI.
- The draft's From and To are both the capture address — composing there and sending delivers to the same inbox `ingest` drains. The phone edits nothing but the set values.
- An exercise line left unfilled at send time is a parse warning, and the all-or-nothing commit refuses the whole batch — the user deletes unused lines before sending, the same correction hand-typed email already required.
