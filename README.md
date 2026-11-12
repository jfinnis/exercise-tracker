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
  - `note: time constrained` — a free-text note for this session (e.g. why it was shorter or different from the plan).
  - `duration: 52:30` — elapsed wall-clock time from start to finish, including rest, as `MM:SS` (or `H:MM:SS` past an hour). Read it straight off a stopwatch; no unit conversion.

Notes:

- Case-insensitive and whitespace-tolerant: `bench press: 135 x 5` parses the same.
- Blank lines are ignored (handy for grouping, e.g. separating cardio).
- Weights are lbs; distances are miles — no units needed.
- Exercise names match exactly (case aside), so be consistent: pick `BB Incline Press` or `Incline BB Press` and stick with it, or they track as two different exercises.
- One email = one workout session. Send a separate email per day, and add a `date:` line when logging past days.
- `next` derives everything from your own typed `routine:` labels — no exercise matching, no backfill (ADR-0008). Sessions without a label are invisible to it; backfill old rows by hand if you want them to contribute to "what's next".

## Body weight

Body weight is recorded directly at the laptop — no email, because you weigh yourself at home:

```bash
bun run weight 245                    # record today (local date), in lbs
bun run weight 245.5                  # decimals are fine
bun run weight 245 --date 2026-10-20  # backfill a forgotten weigh-in
bun run weight                        # recent weigh-ins, with deltas
bun run weight --all                  # full history
```

Recording prints the previous weigh-in and the closest one at or before four weeks back, so the number has context. Weigh-ins live in their own `weigh_ins` table, not in `sessions` (ADR-0011): a scale reading is not a gym visit, and several on one date stay separate rather than overwriting each other. `--date` must be a real `YYYY-MM-DD` on or before today; values outside 50–1000 lb are rejected as typos.
