# Capture workouts by email over IMAP

Workouts are captured at the gym from an Android phone and must survive flaky connectivity with minimal interaction. We send a plain-text email to a dedicated Gmail account and read it later over IMAP (App Password auth). Email was chosen over SMS (needs a paid gateway and a public webhook), a web form (requires loading a page and tapping fields mid-set), and chat bots (another account/integration): the native mail app queues offline and sends when connected, needs no public endpoint, and reuses existing muscle memory.

A dedicated account (not a personal inbox or a `+alias`) was chosen so the ingest query is trivially "everything here" and there is no risk of touching real mail. App Password over OAuth2 because the account holds nothing sensitive, so OAuth2's scoping buys little against its token-refresh complexity.

## Consequences

Depends on Gmail continuing to support IMAP App Passwords (requires 2FA on the account). If that changes, the transport (not the data model) is what gets revisited.
