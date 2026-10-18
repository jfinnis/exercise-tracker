# Set notation is `weight x reps`, one pair per set

The email format records each set as an explicit `weight x reps` pair, repeated and comma-separated: `Leg Press: 220x15, 220x15, 235x13, 235x13, 235x13`. This replaces the author's prior positional-zip notation (`220/235 - 15.13`, or the denser `220x2/235x3 - 15.15.13.13.13`), where two parallel lists had to be correlated by position.

The explicit form was chosen because it is unambiguous to parse and to read, at the cost of being more verbose to type. Because this grammar is also the format the existing `.norg` history will be reformatted into before backfill, it is a long-lived contract: every past and future entry must match it.

## Single-rep shorthand

A bare token with no `x` means a single rep: `W` is equivalent to `Wx1`, and `bw` to `bwx1`. This keeps one-rep efforts terse (`Bench Press: 225` for a one-rep max) without a special case in the model — the parser just defaults reps to 1 when the `x` part is absent.

Time-based holds use this directly: a plank is written as its duration in seconds for one rep, e.g. `Plank: 60, 50, 40` (three holds of 60, 50, 40 seconds). The "weight" column therefore stores seconds for holds, which reads naturally and needs no exercise-specific logic — consistent with the decision not to model time as a distinct type.

## Jog lines

A jog is its own line (not a `weight x reps` set) and is accepted in exactly two forms:

- `Jog: 3.1m in 28:00` — distance in miles, then duration as `MM:SS`.
- `Jog: 25:00` — duration only, with no distance, for runs where the distance is unknown (e.g. off a treadmill). Distance is stored as null.

Only these two forms are accepted; anything else (e.g. `25min`, `18m`) warns and is not recorded, surfaced in the dry-run before commit. Two forms were chosen over a looser grammar for consistency — distance-known and distance-unknown are the only two real cases.

## Consequences

The old notes file gets a one-time reformat to this grammar before it is imported. Typing is slightly more verbose at the gym than the old shorthand, though the single-rep shorthand recovers some of that for holds and one-rep efforts.
