# Store workouts in SQLite, not a flat notes file

The project replaces a single large `.norg` notes file whose only retrieval mechanism was line matching (`:g/bench press/p`). We want per-exercise history, comparison over time, and future visualization, which call for structured querying. We chose SQLite (via `bun:sqlite`) as the store: a single local file, no server, native to Bun, and queryable with SQL.

## Considered Options

- **Keep the flat `.norg` file**: rejected — it outgrew retrieval; no structured query.
- **A non-relational / document store**: rejected — the data is naturally relational (sessions have exercises have sets), and SQLite is zero-friction locally.
