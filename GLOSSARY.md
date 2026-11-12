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

**Weigh-in**:
One dated body-weight measurement in pounds, recorded directly at the laptop with `weight <lbs>` — no email capture, because it happens at home. Stored in its own table, never a Session or an Exercise; several on one date are separate weigh-ins, never merged. The date defaults to the local calendar date and can be typed explicitly with `--date YYYY-MM-DD`.
_Avoid_: Weight entry, measurement, bodyweight (reserved for unloaded sets).

**Note**:
Free-text annotation on a Session, captured via an optional `note:` line and stored with the session. Used to record context that the sets alone don't show — e.g. a session cut short for time, or an exercise substituted out. Does not affect the Session's identity or how its sets are analysed.
_Avoid_: Comment, remark, memo.

**Session duration**:
Elapsed wall-clock time of a Session from start to finish, including rest, captured via an optional `duration:` line as `MM:SS` (or `H:MM:SS` past an hour) and stored as whole seconds. Null for sessions where it was not recorded; there is no backfill. It describes how long the visit took, not how much active work was performed.
_Avoid_: Workout time, active time, elapsed time (prefer the full term).

**Week**:
The position (an integer, 1–6 expected) within the repeating training cycle, recorded per session via an optional `week:` line. It exists so progress analysis can account for lower numbers in high-volume weeks being a function of the training structure, not reduced strength.
_Avoid_: Phase, cycle, block.

**Program**:
The workout plan the tracker is built around: an indefinitely repeating 14-day cycle of six Routines plus one rest day, across labeled weeks 1–6. Lives as typed data in the repo, transcribed from the training book; never stored in the database (see ADR-0009).
_Avoid_: Plan, book, workout type.

**Routine**:
One planned workout day inside the Program: an ordered list of superset groups (exercises, sets, reps, respective rests) whose volume follows the current Period, named per session via an optional `routine:` label. Six per cycle — Arms A, Arms B, Legs A, Arms C, Arms D, Legs B.
_Avoid_: Workout type, workout, day template.

**Period**:
A two-week span of the Program carrying one volume prescription: Period A (weeks 1–2), Period B (weeks 3–4), Period C (weeks 5–6). Exercise names never change across Periods; only sets, reps, and rest change.
_Avoid_: Cycle, block, phase, stage.

**Ingest**:
The deliberate CLI step, run later at the laptop, that reads unprocessed capture emails, parses them, and (on `--commit`) writes sessions to the database. Dry-run by default. Capture (sending) and ingest (parsing) are separate acts in time and place.
_Avoid_: Import, sync, process.

**Dry run**:
The default mode of ingest: it parses and prints what it understood without writing to the database. An explicit `--commit` is required to write and to archive the source emails.
_Avoid_: Preview, test mode.

**Capture draft**:
A pre-filled capture email that `next --draft` appends to the capture account's Gmail Drafts over IMAP: the subject carries week, Routine, and the Period's sets×reps; the body labels `week:` and `routine:` and lists one `Exercise:` line per prescribed exercise in order. The previous workout labeled with the same Routine anchors each weighted line's opening set (`Name: 165x` — the trailing `x` awaits only the reps); bodyweight and substituted-away lines stay bare. At the gym the user types the reps, edits numbers that no longer fit, then sends it — from that point it is an ordinary capture email keyed to its send date. Lives only as a Gmail draft; the CLI never deletes one.
_Avoid_: Template, skeleton, boilerplate.
