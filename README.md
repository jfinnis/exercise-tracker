# Exercise Tracker (Personal Software)

[![Version](https://img.shields.io/github/v/tag/jfinnis/exercise-tracker?label=version&color=22c55e)](https://github.com/jfinnis/exercise-tracker/tags)

A personal workout tracker built around my training cycle. It is not a
general-purpose fitness app: the Program, exercise names, equipment increments,
and rep amounts are hardcoded to my gym and my training book. A PWA is installed
on my phone pointing to a free Cloudflare Pages site, but all data is saved
locally on my computer via a Bun/Typescript/SQLite CLI.

# Building an App + CLI for my exercise program

I train a repeating 14-day cycle: six routines (Arms A, Arms B, Legs A, Arms C,
Arms D, Legs B) and a rest day, with weeks 1–6 organized into three periods that
trade volume for intensity. I wanted a tracker that understands this cycle so
it knows that, e.g., I may have done less weight this session but that's not a
regression - it's a cardio lifting session skipping rest periods to keep heart
rate up.

## How it works

- **Capture → ingest** — email is used to transport the message from phone
to computer instead of building a live service. `bun ingest` parses it as a
dry run, `ingest --commit` writes it to SQLite. This is a once a day CLI
command that I plan to automate.
- **`bun next`** — shows the next routine where the previous one left off.
`next --draft` puts a prefilled capture email in Gmail Drafts.
- **Guided session** — an optional phone PWA to walk me through the workout
session while at the gym, tracking exercises, prefilling suggested weights
and reps, setting rest timers, and finally sending the formatted message via
Gmail to be processed by the CLI.
- **`bun weight`** — body-weight log, to correlate data to workout sessions.
- **`bun profile` / `bun waist`** — height + sex profile and waist-circumference log, with an RFM body-fat estimate derived from them.

Vocabulary (see [Matt Pocock skills](https://github.com/mattpocock/skills/tree/main)) lives in [GLOSSARY.md](./GLOSSARY.md), and the reasoning
behind the design is in [docs/adr/](./docs/adr/).

## Reference Repo - Customize to make it yours

This project is something I use every day, but is not really usable by others
unless you want to do my exact routine and have my same setup. I've recently
seen projects give install instructions via agent prompts and that is a good
fit here. Clone this repo to use as reference and have an agent customize the
routine to fit your needs. A good opening prompt:

> I want to adapt this workout tracker to my own training. Before changing
> anything, ask me for:
>
> 1. How many routines I do, their names, and their order.
> 2. The exercises in each routine, with the exact names I'll type.
> 3. Sets, rep ranges and rest periods for each phase of my cycle.
> 4. My equipment's weight increments (for the phone UX), plus any bodyweight
>    or timed exercises.
> 5. Whether I want email capture, the phone app, body-weight tracking, or just
>    the CLI and database.
>
> Then rewrite `src/program/program.ts` and `src/program/exercises.ts` to match,
> update the routine labels and tests that depend on them, keep the schemas
> consistent, and run `bun run verify` until everything passes.

