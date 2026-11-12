# Session duration is typed as elapsed time on the capture email

Future analysis needs to know how long a workout took (time per session, volume per minute, changes over a training cycle). A Session can therefore carry an optional `duration:` line on its capture email, parsed into whole seconds and stored in a nullable `sessions.duration_s` column. No backfill is performed: sessions captured before the field existed keep `NULL`, and analysis excludes them.

The value is **elapsed wall-clock time from start to finish, including rest** — what a stopwatch reads when started at the beginning and stopped at the end. This is the only definition that is cheap to capture reliably at the gym; active time would require pausing and resuming for every rest period.

The email grammar is `duration: MM:SS` (e.g. `52:30`), or `H:MM:SS` for sessions past an hour (e.g. `1:15:00`). Minutes may exceed 59 in the two-part form (`75:00`), matching what a stopwatch may display, while seconds and the middle field of the three-part form must be below 60. A bare number is rejected because its unit is ambiguous. Malformed values soft-warn and store `NULL`, the same policy as `week:` and `routine:` (ADR-0007, ADR-0008): the dry run catches the typo instead of silently storing a bad duration.

Seconds are stored as a plain integer to match `jogs.duration_s` and to make aggregation direct (`AVG(duration_s) / 60.0` for minutes). The column is added to existing databases with an idempotent `ALTER TABLE`, like `routine` (ADR-0008).

## Considered Options

- **Record start and end times**: rejected — two readings to type instead of one, more ways to get it wrong (wrong day, forgotten start), and the only extra capability is time-of-day analysis, which nothing needs yet.
- **Derive duration from the email's sent time**: rejected — the email is usually sent after the workout, and maybe much later; it is not a reliable finish time.
- **Store start and end timestamps in the database**: rejected — same data-entry cost on the phone, plus timezone and date-rollover complications, for a capability that is not requested.
- **Store minutes as a decimal**: rejected — fractional minutes invite rounding ambiguity and are less precise than the whole seconds a stopwatch already shows.
- **Record active time excluding rest**: rejected — requires pausing the stopwatch at every rest interval, which will not be done consistently, making the data less trustworthy than simple elapsed time.
