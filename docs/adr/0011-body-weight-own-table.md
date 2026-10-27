# Body weight is a dated scalar in its own table, entered directly from the CLI

Body weight is tracked alongside workouts so progress can later be read relative to it (bodyweight-relative strength, weight-versus-volume). It is not a Session: GLOSSARY defines a Session as one gym visit captured as an email, while a weigh-in happens at home, is irregular (roughly weekly), and is a single measurement rather than an exercise with sets. It is also not a Set: the set model is `weight × reps`, and `bw` already means an unloaded movement.

So weigh-ins live in a `weigh_ins` table (`date`, `weight_lb`) with no foreign key into `sessions`. This keeps session counts, date-based workout analysis, and `next`'s routine succession untouched. The table is additive and created idempotently, so existing databases need no migration.

A weigh-in is the first value written directly by the CLI instead of arriving by email. That is deliberate: the measurement is taken at the laptop, so the phone-at-the-gym capture transport has nothing to carry. ADR-0002 still holds — the CLI is the only writer to the database.

Dates are the **local** calendar date, not the UTC slice used for email sent-dates: an 8pm weigh-in must not be filed under tomorrow. `--date YYYY-MM-DD` backfills explicitly, with no natural-language or cycle-derived guessing (the same rule as a capture email's `date:` line, ADR-0007). Several weigh-ins on one date are kept as separate rows, consistent with two emails on one day being two sessions; nothing is silently overwritten. Implausible values (outside 50–1000 lb) are rejected rather than stored, because there is no delete command to undo a typo.

## Considered Options

- **Record weight as an Exercise named "Weight"**: rejected — it creates a fake session, reuses a `weight × reps` shape that does not fit a scalar, and pollutes exercise identity and workout analysis.
- **Put weigh-ins in `sessions` with no routine label**: rejected — `next` would ignore them, but session counts and any date-based workout analysis would not; a scale reading is not a gym visit.
- **Capture weight by email like workouts**: rejected — it adds a phone/ingest round trip for something typed at the laptop, with no benefit.
- **One row per date, overwriting on a second entry**: rejected — silent replacement contradicts the append-only posture and loses data; same-day rows simply coexist.
- **Derive the date from a weigh-in schedule**: rejected — irregular weekly weighing and travel make computed dates unreliable; the date is typed when it differs from today.
