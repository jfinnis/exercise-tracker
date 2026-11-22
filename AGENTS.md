# AGENTS.md

Guidance for agents working in this repository.

## Development

This is a Bun + TypeScript project. Biome handles lint/format and is pinned in `devDependencies` (`@biomejs/biome`), so everyone uses the same version.

- Run tooling through the `bun run` scripts, which resolve the pinned local binaries from `node_modules/.bin`:
  - `bun run check` — Biome lint + format check (`biome check .`)
  - `bun run format` — Biome format write
  - `bun run lint` — Biome lint
  - `bun run typecheck` — `tsc --noEmit`
  - `bun run app:typecheck` — `tsc -p app/tsconfig.json --noEmit`
  - `bun test` — the test suite
  - `bun run verify` — all of the above in one go (the done-check)
- The Guided session PWA lives in `app/` (framework-free Vite + vanilla TypeScript). `bun run app:dev` serves it; `bun run app:build` emits `app/dist`; `bun run app:publish` (= `next --app`) builds, snapshots and deploys it. `app/dist/` is gitignored.
- Never run Biome via `bunx biome` or a global `biome`: those can resolve a different version than the one pinned here. Always go through `bun run`.
- Before considering work done, run `bun run verify` (Biome check + both typechecks + the test suite). It must pass with zero errors and zero Biome warnings.
- The CLI entrypoint is `src/cli.ts`. Run it as `bun run src/cli.ts`, never `bun start`: the shell here flags any command containing the word `start` as a dev server and refuses to run it.
- Commands that use the IMAP client (`ingest`, `scripts/imap-check.ts`) may report `exit -1` with no output on connection teardown **even when they fully succeeded**, so don't conclude the command failed from that exit code alone — confirm actual state (DB row count, inbox contents). Re-running `ingest --commit` is safe: it is idempotent (dedups on the email message-id, see ADR-0004 and `.scratch/email-capture/issues/08-idempotent-commit.md`), so a re-run after an ambiguous exit skips already-written sessions and just finishes draining the inbox.

## Version control

This repo uses [jujutsu](https://github.com/jj-vcs/jj) (`jj`) over a git backend.

- For a multi-paragraph commit message, pass repeated `-m` flags (one per paragraph), not a single `-m` with embedded newlines — embedded newlines break shell quoting here.

## Agent skills

### Issue tracker

Issues and specs are tracked as local markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
