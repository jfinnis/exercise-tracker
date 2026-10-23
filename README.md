# exercise-tracking

A personal, terminal-first workout tracker. Log a workout by emailing it to a dedicated account, then `ingest` it into SQLite from the CLI with a dry-run review.

```bash
bun run src/cli.ts ingest            # dry run
bun run src/cli.ts ingest --commit   # save in DB
bun run src/cli.ts next              # what comes next in the Program (read-only)
```

## Email format

Send a plain-text email (subject ignored) with one exercise per line, each set written as `(weight)x(reps)`:

```email
week: 3

BB Incline Press: 120x15, 130x12, 140x10
Leg Press: 220x15, 220x15, 235x13, 235x13, 235x13
Plank: 60, 50, 40
Pull Up: bwx8, bwx8

Jog: 3.1m in 28:00
```

Rules:

- **One exercise per line:** `Name: weightxreps, weightxreps, ...` — each `weightxreps` is one set, in order.
- **Single rep → just the weight:** `60` means `60x1`. A plank held 60, 50, 40 seconds is `Plank: 60, 50, 40`.
- **Bodyweight → `bw`:** `Pull Up: bwx8, bwx8` (or bare `bw` for a single rep).
- **Jog → its own line**, in one of two forms:
  - `Jog: 3.1m in 28:00` — distance (miles) then duration (`MM:SS`).
  - `Jog: 25:00` — duration only, for when you don't know the distance (e.g. a non-treadmill run).
- **Optional header lines** (must come first, before the exercises):
  - `date: 2026-10-10` — only when logging a past day; otherwise the email's sent date is used.
  - `week: 3` — the training-cycle week (1–6 expected).
  - `routine: arms b` — which of the six Program routines this session was (Arms A, Arms B, Legs A, Arms C, Arms D, Legs B — case-insensitive). Unknown names are stored as typed but warn (ADR-0008).

Notes:

- Case-insensitive and whitespace-tolerant: `bench press: 135 x 5` parses the same.
- Blank lines are ignored (handy for grouping, e.g. separating cardio).
- Weights are lbs; distances are miles — no units needed.
- Exercise names match exactly (case aside), so be consistent: pick `BB Incline Press` or `Incline BB Press` and stick with it, or they track as two different exercises.
- One email = one workout session. Send a separate email per day, and add a `date:` line when logging past days.
- `next` derives everything from your own typed `routine:` labels — no exercise matching, no backfill (ADR-0008). Sessions without a label are invisible to it; backfill old rows by hand if you want them to contribute to "what's next".
