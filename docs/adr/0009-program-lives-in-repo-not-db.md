# The Program is static repo data; the SQLite DB stays performed-data only

The Program — the training book's plan of six Routines across three Periods — is typed TypeScript data under `src/program/`, version-controlled alongside the code, entered by hand (the user types the content from the book). The database keeps storing performed data only: no program tables, and `sessions.routine` is a plain nullable text, not a foreign key into a plan table. This follows ADR-0002 (the CLI owns the database) and ADR-0004 (append-only capture): the plan is authored, reviewed, and diffed like code, while queries for "what's next" read both the repo data and the DB without joins between them.

## Considered Options

- **Storing the Program in SQLite** (tables like `routines`, `period_groups`): rejected — the plan is small, stable, and benefits from code review and diffs far more than from runtime mutation; putting it in the DB would also tempt derived/managed data (routine lookups, backfills) that ADR-0008 deliberately removes from the system.
