# Exercise identity is exact-name match (case-insensitive), with an optional category

Two typed exercise names refer to the same exercise only if they match exactly, ignoring case. "BB Incline Press" and "Incline BB Press" are therefore different exercises; the author takes on the discipline of consistent naming, and the existing history is cleaned up with find-and-replace before backfill. Equipment and modifiers are deliberately part of identity (BB vs DB incline press are distinct) because their loads are not comparable and should never share a progress line.

An optional `category` field groups related variants (e.g. all curl types) for future analysis without affecting identity. It is captured now and backfilled later.

## Considered Options

- **Normalized token matching + alias table**: rejected for the first slice — more machinery than a disciplined solo user needs; exact match is predictable and simple.
- **Equipment as an attribute of one shared exercise**: rejected — BB and DB loads aren't comparable, so they must be separate exercises; the shared `category` covers the grouping need instead.
