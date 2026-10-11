# Week number is optional, typed per session, stored as a plain integer

The training cycle runs in repeating weeks (1–6 today) with systematically different volume: high-volume weeks produce lower weights and reps for structural reasons, not reduced strength. To stop future progress graphs from showing fake periodic dips, each session can carry a `week:` number. This context is needed to read the data honestly, so it is captured from the start.

The week is typed explicitly (an optional `week: N` line), not computed from a cycle-anchor date, because deloads, skipped days, travel, and cycle resets would silently desync any computed value. An absent line means null. It is stored as a plain nullable integer, not constrained to 1–6, so a future change to the cycle length needs no schema migration; the parser soft-warns (in the dry run) when the value falls outside the expected 1–6 rather than rejecting it.

## Considered Options

- **Compute the week from a cycle start date**: rejected — fragile; any schedule disruption mislabels every subsequent session.
- **Hard-constrain the column to 1–6**: rejected — a future cycle-length change would force a migration; soft validation gives typo protection without the lock-in.
