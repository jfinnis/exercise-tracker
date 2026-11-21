# Rep ranges (`repsMin`–`reps`) and intra-session weight drop in repo data

The training book prescribes a rep range per Period — Period A: 13–15, Period B: 10–12, Period C: 8–10 — rather than a single target, with an intra-session rule: prefill the top of the range (`reps`); if a completed weighted set lands at or above `repsMin` (including above `reps`), hold the same weight on the next set of that exercise; if it falls below `repsMin`, suggest one Increment lower on the next set, repeating on subsequent sets until reps return to the range. Bodyweight exercises (e.g. Pushup) and timed holds (e.g. Plank) carry their prior value forward with no automatic drop.

`SupersetGroup` in `src/program/program.ts` gains `repsMin` alongside the existing `reps` (which continues to hold the top of the range, so `next` and `next --draft` output remain byte-identical). Per-exercise metadata — load kind (`weighted` | `bodyweight` | `hold`) and the equipment's weight grid (bounded `min`/`max` plus step bands, because real stacks change step with load: the cable machine runs 5 lb jumps up to 50 and 10 lb jumps above) — lives in typed repo data alongside the Program (ADR-0009), never in SQLite, because historical DB rows mix unweighted and weighted entries for the same exercise and cannot reliably classify load kind or step size.

## Considered Options

- **Inferring load kind and Increment from historical `sets` rows in SQLite**: rejected — several exercises in `workouts.db` have both `is_bodyweight = 1` and weighted rows from earlier eras, and observed weight deltas conflate equipment increments with intentional multi-step jumps.
- **Automatic inter-session progression (raising the opening set when the previous session hit the top of the range across all sets)**: rejected for v1 — set 1 always anchors to the literal first set of the most recent matching session, keeping suggestions predictable while the intra-session rule is validated in real gym use.
