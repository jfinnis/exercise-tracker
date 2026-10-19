# AGENTS.md

Guidance for agents working in this repository.

## Development

This is a Bun + TypeScript project. Biome handles lint/format and is pinned in `devDependencies` (`@biomejs/biome`), so everyone uses the same version.

- Run tooling through the `bun run` scripts, which resolve the pinned local binaries from `node_modules/.bin`:
  - `bun run check` — Biome lint + format check (`biome check .`)
  - `bun run format` — Biome format write
  - `bun run lint` — Biome lint
  - `bun run typecheck` — `tsc --noEmit`
  - `bun test` — the test suite
  - `bun run verify` — all three of the above in one go (the done-check)
- Never run Biome via `bunx biome` or a global `biome`: those can resolve a different version than the one pinned here. Always go through `bun run`.
- Before considering work done, run `bun run verify` (Biome check + `tsc --noEmit` + the test suite). It must pass with zero errors and zero Biome warnings.
- The CLI entrypoint is `src/cli.ts`. Run it as `bun run src/cli.ts`, never `bun start`: the shell here flags any command containing the word `start` as a dev server and refuses to run it.
- Commands that use the IMAP client (`ingest`, `scripts/imap-check.ts`) may report `exit -1` with no output on connection teardown **even when they fully succeeded**. Do not conclude the command failed, and above all do not re-run `ingest --commit` on the strength of that exit code — a re-run can double-write sessions. Confirm actual state instead (DB row count, inbox contents). This is a stopgap; the real fix is making commit idempotent (see `.scratch/email-capture/issues/08-idempotent-commit.md`).

## Version control

This repo uses [jujutsu](https://github.com/jj-vcs/jj) (`jj`) over a git backend.

- For a multi-paragraph commit message, pass repeated `-m` flags (one per paragraph), not a single `-m` with embedded newlines — embedded newlines break shell quoting here.

## Agent skills

### Issue tracker

Issues and specs are tracked as local markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
