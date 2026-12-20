# Body profile and waist measurements feed a derived RFM estimate

The Relative Fat Mass (RFM) body-fat estimate needs two static personal stats — height and sex — plus a repeatable waist-circumference measurement. None of these fit the Session/Set model: they happen at home and are scalars, not exercise sets. They also don't fit `weigh_ins`, which is one unkeyed scalar series per person and has no profile concept.

So two additive tables back this (created idempotently, no migration):

- `profiles (id, name, height_in, sex)` — a named body profile. One row per person, so a future second person can carry a different height and sex without changing the schema or hardcoding stats in the repo. `sex` is stored (`male` | `female`) because RFM's constants differ by sex.
- `waist_measurements (id, profile_id, date, waist_in)` — dated waist readings linked to a profile. Like weigh-ins, the date is the local calendar date, `--date YYYY-MM-DD` backfills explicitly (no natural-language guessing), several readings on one date coexist, and implausible values are rejected rather than stored.

The CLI mirrors `weight`: `profile --height "6'3" --sex male` creates or updates the default profile (`profile --name NAME` adds another), `profile` shows the stored profile(s), and `waist <inches>` records a reading or shows history with the same `--date`/`--all` flags. When only one profile exists, `waist` uses it; `--profile NAME` disambiguates once there are several.

Height and waist are stored in inches (`height_in`, `waist_in`) because the RFM formula compares them as a ratio, and the CLI accepts feet-and-inches (`6'3`, `6'3"`) or total inches for height. The RFM percentage is **derived at read time**, never stored: it is a function of the current profile and the reading, so editing height/sex updates historical estimates instead of leaving stale numbers (like `jog` pace or session duration being computed from stored inputs).

## Considered Options

- **Single-row settings/profile table (`CHECK (id = 1)`)**: rejected — simple today, but a second person would need a schema change; a named profiles table costs nothing extra now.
- **Hardcoding height and sex in repo config**: rejected — they are personal stats and should be editable without a code change; the user asked for them in the DB.
- **Reusing `weigh_ins` or an exercise named "Waist"**: rejected for the same reasons as ADR-0011 — wrong shape, pollutes session/exercise identity and analysis.
- **Storing the computed RFM percentage**: rejected — it duplicates derived state and goes stale when a profile is corrected.
- **Neck + hip circumference (U.S. Navy method)**: deferred — RFM needs only height and waist and validates well enough as a trend; neck can be added later if wanted.
- **BIA scale / DEXA values**: out of scope — this is the tape-and-profile estimate, not an imported device reading.
