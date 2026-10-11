# The CLI owns the database; any web view calls the CLI

The CLI is the single interface to the SQLite database. A future private web view (Tailscale-only, never public) will not read the database directly — it will call the CLI as its API. This keeps one source of truth for reads and writes, so parsing, validation, and business logic live in exactly one place and can't drift between a CLI path and a web path.

## Consequences

The CLI must expose its operations in a form a web layer can consume (structured output, stable commands). This is a deliberate constraint on CLI design, not just an app that happens to have a CLI.
