# Guided session PWA publishes a snapshot and emits a capture email

The gym-floor web app (a static PWA hosted on an unguessable Cloudflare Pages URL) does not talk to SQLite or IMAP. Before leaving for the gym, `next --app` computes the derived position and publishes a read-only `snapshot.json` alongside the static site; at the gym, the phone walks the Routine one set at a time (persisting in-flight state to `localStorage`) and at finish hands a formatted capture email to the phone's mail client via `mailto:` (with copy-to-clipboard fallback), addressed to the capture inbox stored once in the phone's `localStorage`. `ingest` at the laptop remains the sole path into `workouts.db` (ADR-0002, ADR-0003, ADR-0004).

This preserves the existing trust boundary: neither the database nor the capture account's IMAP App Password ever leaves the laptop, and no backend service needs to be run or secured. `next --draft` (ADR-0010) remains intact as a pure-email fallback when the user hasn't run `next --app` or prefers editing a draft directly.

## Considered Options

- **Hosted backend with IMAP credentials that appends/sends the email directly**: rejected — puts the capture account's App Password on a public server for a single user's convenience, widening the blast radius that ADR-0003 and ADR-0010 deliberately kept on the laptop.
- **Gmail web compose URL (`mail.google.com/mail/?view=cm…`) or `googlegmail://` scheme as primary handoff**: rejected — on mobile browsers the web compose URL frequently drops into the inbox without opening compose, and `googlegmail://` is undocumented and unreliable on cold start; `mailto:` on Android opens Gmail compose directly and triggers Gmail's own draft autosave once opened.
- **Serving directly from the laptop over LAN / Tailscale**: deferred — requires the laptop to be awake and reachable from the gym and extra networking setup; the static snapshot works offline once loaded and can later be swapped for a direct transport without changing the app's state model or email output.
- **Embedding the capture email address in `snapshot.json`**: rejected — the snapshot lives at a public (if unguessable) URL; pasting the recipient address once into the phone's `localStorage` keeps the one scrapeable identifier off the published artifact.

## Consequences

- Running `next --app` at the laptop replaces `next --draft` as the pre-gym step; if forgotten, the start screen surfaces the snapshot's generation timestamp so staleness is visible before starting.
- In-flight session state lives in `localStorage` until explicitly discarded after sending, so a failed `mailto:` handoff, accidental tab close, or offline gym floor never loses recorded sets.
- The email lists exercises in execution order (first set performed) with each exercise's sets collapsed chronologically onto one line, and `duration:` reflects elapsed time minus explicit pauses — still a valid capture email that `ingest` parses with zero changes.
