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

**Body profile**:
A named row in `profiles` storing the static personal stats RFM needs: height in inches and sex (`male` or `female`), set with `profile --height "6'3" --sex male [--name NAME]`. The default profile is named `default`; the schema allows several named profiles so another person can carry separate stats. Lives in the database so personal stats are never hardcoded in the repo.
_Avoid_: User account, settings, prefs.

**Waist measurement**:
One dated waist-circumference reading in inches, recorded directly at the laptop with `waist <inches>` and linked to a Body profile. Stored in its own table like a Weigh-in; several on one date are separate rows, never merged. `--date YYYY-MM-DD` backfills explicitly, `--all` shows all history, and `--profile NAME` selects a profile when more than one exists.
_Avoid_: Waist entry, belly measurement, body log.

**RFM**:
Relative Fat Mass — a body-fat percentage estimated from height, waist, and sex (male: `64 − 20 × height/waist`; female: `76 − 20 × height/waist`), derived at read time from the current Body profile and each Waist measurement; never stored. A trend estimate, not a direct measurement.
_Avoid_: Body fat measurement, body-composition reading, BF%.

**Note**:
Free-text annotation on a Session, captured via an optional `note:` line and stored with the session. Used to record context that the sets alone don't show — e.g. a session cut short for time, or an exercise substituted out. Does not affect the Session's identity or how its sets are analysed.
_Avoid_: Comment, remark, memo.

**Session duration**:
Elapsed time of a Session from start to finish, including rest between sets but excluding explicit pauses (e.g. a phone call or bathroom break in a Guided session), captured via an optional `duration:` line as `MM:SS` (or `H:MM:SS` past an hour) and stored as whole seconds. Null for sessions where it was not recorded; there is no backfill. It describes how long the visit took, not how much active work was performed.
_Avoid_: Workout time, active time, elapsed time (prefer the full term).

**Week**:
The position (an integer, 1–6 expected) within the repeating training cycle, recorded per session via an optional `week:` line. It exists so progress analysis can account for lower numbers in high-volume weeks being a function of the training structure, not reduced strength.
_Avoid_: Phase, cycle, block.

**Program**:
The workout plan the tracker is built around: an indefinitely repeating 14-day cycle of six Routines plus one rest day, across labeled weeks 1–6. Lives as typed data in the repo, transcribed from the training book; never stored in the database (see ADR-0009).
_Avoid_: Plan, book, workout type.

**Routine**:
One planned workout day inside the Program: an ordered list of superset groups (exercises, sets, rep range, respective rests) whose volume follows the current Period, named per session via an optional `routine:` label. Six per cycle — Arms A, Arms B, Legs A, Arms C, Arms D, Legs B.
_Avoid_: Workout type, workout, day template.

**Period**:
A two-week span of the Program carrying one volume prescription: Period A (weeks 1–2, 3×13–15), Period B (weeks 3–4, 4×10–12), Period C (weeks 5–6, 5×8–10). Exercise names never change across Periods; only sets, rep range, and rest change.
_Avoid_: Cycle, block, phase, stage.

**Rep range**:
The prescribed minimum and maximum reps per set for a Period (13–15 in Period A, 10–12 in Period B, 8–10 in Period C), with per-exercise overrides where a movement's scheme does not follow the Period — Calf Press is worked at 30–50. New sets prefill the previous set's reps when that set met the minimum (else the top of the range); finishing a set inside or above the range holds the weight on the next set, while falling below the minimum drops the next set by one Increment.
_Avoid_: Target reps, rep goal.

**Increment**:
The weight step an exercise's equipment moves by, which can change with load: the cable stack runs in 5 lb jumps up to 50 and 10 lb jumps above it, while the leg press machine moves in 15s throughout. Stepping stays on the equipment's available weights and never leaves its known range.
_Avoid_: Unit, step, plate, delta.

**Ingest**:
The deliberate CLI step, run later at the laptop, that reads unprocessed capture emails, parses them, and (on `--commit`) writes sessions to the database. Dry-run by default. Capture (sending) and ingest (parsing) are separate acts in time and place.
_Avoid_: Import, sync, process.

**Dry run**:
The default mode of ingest: it parses and prints what it understood without writing to the database. An explicit `--commit` is required to write and to archive the source emails.
_Avoid_: Preview, test mode.

**Capture draft**:
A pre-filled capture email that `next --draft` appends to the capture account's Gmail Drafts over IMAP: the subject carries week, Routine, and the Period's sets×reps; the body labels `week:` and `routine:` and lists one `Exercise:` line per prescribed exercise in order. The previous workout labeled with the same Routine anchors each weighted line's opening set (`Name: 165x` — the trailing `x` awaits only the reps); bodyweight and substituted-away lines stay bare. At the gym the user types the reps, edits numbers that no longer fit, then sends it — from that point it is an ordinary capture email keyed to its send date. Lives only as a Gmail draft; the CLI never deletes one.
_Avoid_: Template, skeleton, boilerplate.

**Guided session**:
An interactive, one-set-at-a-time walkthrough of the next Routine on the phone: it steps through the Period's superset groups in circuit order (whole blocks can be reordered before starting or mid-session; exercises within a block stay together), times the Session duration (with pause) and informational rest countdowns, prefills each set's weight and reps from the Snapshot and the preceding set, times holds with a 5-second get-ready countdown stopwatch, and at finish composes a capture email handed to the phone's mail app to send. A client of the capture email grammar, never a direct write path to the database.
_Avoid_: Live workout, workout runner, app session.

**Snapshot**:
The read-only bundle published by `next --app` from the laptop before a gym visit: the derived next Routine and week/Period, the Program and per-exercise metadata, and the most recent performed sets per exercise used to anchor opening weights and display "last time" context. Carries no body-weight data and no mail credentials.
_Avoid_: Sync payload, state dump, export.
