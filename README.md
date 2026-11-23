# exercise-tracking

A personal, terminal-first workout tracker. Log a workout by emailing it to a dedicated account, then `ingest` it into SQLite from the CLI with a dry-run review.

```bash
bun run src/cli.ts ingest            # dry run
bun run src/cli.ts ingest --commit   # save in DB
bun run src/cli.ts next              # what comes next in the Program (read-only)
```

## Guided session app (at the gym)

The same capture email, filled one set at a time on the phone, with the workout
clock, rest countdown and prefilled weights/reps. `next --app` publishes a
read-only snapshot plus a static PWA to Cloudflare Pages; at the end the app
hands a finished capture email to Gmail. `ingest` is unchanged, and
`next --draft` still works as the pure-email fallback.

Before the gym:

```bash
bun run app:publish   # build, snapshot, deploy; prints the derived workout and URL
```

On the phone: open the URL once, paste the capture address when asked (it stays
on the phone), then Chrome menu → **Add to Home screen** (full screen, works
offline). At the end of the session: **Open in Gmail** → Send, then **Mark sent
& clear**. Until you do, the session survives reloads and shows up as "Unsent
session" on the start screen.

### Cloudflare setup (one time, free plan)

Static Pages hosting is free with unmetered requests and bandwidth, and `next
--app` uploads a pre-built site, so no build minutes are used and no payment
method is required.

1. Sign up at <https://dash.cloudflare.com> (no card needed for Pages).
2. Copy your **Account ID**: *Workers & Pages* → *Overview*, in the right sidebar.
3. Create an **API token**: click your profile → *API Tokens* → *Create Token* →
   *Create Custom Token*. Give it permission **Account · Cloudflare Pages ·
   Edit**, scoped to your account, then copy the token (shown once).
4. Choose an **unguessable project name** such as `w-7f3k9q`. It becomes the
   public hostname (`https://w-7f3k9q.pages.dev`), so don't use the repo name.
5. Put all three in `.env` (gitignored, alongside the IMAP credentials):

   ```bash
   CLOUDFLARE_API_TOKEN=…
   CLOUDFLARE_ACCOUNT_ID=…
   PAGES_PROJECT=w-7f3k9q
   ```

6. Verify the credentials and create the project if needed:

   ```bash
   bun run cf:check            # reads the token, account and project
   bun run cf:check --create   # same, creating the project when it's missing
   ```

7. Publish:

   ```bash
   bun run app:publish   # prints "Published: https://…pages.dev"
   ```

The URL is unguessable rather than authenticated: anyone with the link can see
your exercise weights and session durations (never body weights), and the
capture address is not published. Treat the URL as the secret it is.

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
