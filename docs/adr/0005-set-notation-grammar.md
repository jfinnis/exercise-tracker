# Set notation is `weight x reps`, one pair per set

The email format records each set as an explicit `weight x reps` pair, repeated and comma-separated: `Leg Press: 220x15, 220x15, 235x13, 235x13, 235x13`. This replaces the author's prior positional-zip notation (`220/235 - 15.13`, or the denser `220x2/235x3 - 15.15.13.13.13`), where two parallel lists had to be correlated by position.

The explicit form was chosen because it is unambiguous to parse and to read, at the cost of being more verbose to type. Because this grammar is also the format the existing `.norg` history will be reformatted into before backfill, it is a long-lived contract: every past and future entry must match it.

## Consequences

The old notes file gets a one-time reformat to this grammar before it is imported. Typing is slightly more verbose at the gym than the old shorthand.
