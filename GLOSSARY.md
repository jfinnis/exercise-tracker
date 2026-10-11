# Exercise Tracking

A personal, terminal-first tracker for strength and cardio workouts. Its purpose is tracking progress over time, not habit or streak tracking.

## Language

**Session**:
One gym visit on one date, captured as a single email. Defaults to the email's sent date unless an explicit `date:` line overrides it. Each email is exactly one session; two emails for the same day are two sessions, never merged.
_Avoid_: Workout (ambiguous — can mean a single exercise), entry, log.

**Exercise**:
A named movement, matched by exact name (case-insensitive). Equipment and modifiers are part of the identity: "BB Incline Press" and "DB Incline Press" are different exercises, because their loads are not comparable.
_Avoid_: Lift, movement (reserved — see Category), activity.

**Set**:
One performed effort of an exercise: a weight and a rep count. An exercise line records many sets in order. Weight is a number (lbs) or `bw` for bodyweight. Time-based holds like planks reuse this shape (reps = count, weight = seconds).
_Avoid_: Rep, round.

**Category**:
An optional grouping of related exercises for future analysis, e.g. all curl variants (cable, DB, hammer, preacher) under one category. Does not affect exercise identity.
_Avoid_: Movement, group, type, tag.

**Jog**:
A cardio effort recorded as distance (miles) and duration, separate from the set/weight/reps model. Its own category of entry; a session may have jogs, lifting, or both.
_Avoid_: Run, cardio, activity.

**Week**:
The position (an integer, 1–6 expected) within the repeating training cycle, recorded per session via an optional `week:` line. It exists so progress analysis can account for lower numbers in high-volume weeks being a function of the training structure, not reduced strength.
_Avoid_: Phase, cycle, block.

**Ingest**:
The deliberate CLI step, run later at the laptop, that reads unprocessed capture emails, parses them, and (on `--commit`) writes sessions to the database. Dry-run by default. Capture (sending) and ingest (parsing) are separate acts in time and place.
_Avoid_: Import, sync, process.

**Dry run**:
The default mode of ingest: it parses and prints what it understood without writing to the database. An explicit `--commit` is required to write and to archive the source emails.
_Avoid_: Preview, test mode.
