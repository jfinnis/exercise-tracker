export const USAGE = `workout — personal exercise tracker

Usage:
  workout <command> [options]
  workout --version

Options:
  -v, --version     Print the version.

Commands:
  ingest            Parse unprocessed workout emails and show what was understood (dry run).
  ingest --commit   Write parsed workouts to the database, archive the source emails,
                    then republish the Guided session app with the new snapshot.
  ingest --commit --no-publish
                    Same, without the build/deploy step (offline, or no Cloudflare).
  next              Print where you are in the training Program and what to do next (read-only).
  next --draft      Also append a capture draft to the capture Gmail account's Drafts:
                    subject carries week/routine/sets×reps; body has the week/routine
                    labels and one Exercise line per prescribed exercise, with each
                    weighted open prefilled from your last matching workout (165x).
                    Open it on the phone at the gym, type the reps after each x, send.
  next --app        Also publish the Guided session app: writes the Snapshot to
                    app/dist/snapshot.json and deploys app/dist to Cloudflare Pages.
                    Requires CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and
                    PAGES_PROJECT in .env. The deployed URL stays secret.
  next --app --no-deploy
                    Build and write app/dist/snapshot.json without uploading
                    (used by app:dev so the shell has data to render).
  next --week 2     Force the week until capture labels catch up.
  next --routine "legs a" --week 5   Print one Routine's prescription directly.
  weight 245        Record today's body weight (lbs) in the database.
  weight 245 --date 2026-10-20       Backfill a weigh-in for a past date.
  weight            Show recent weigh-ins and the change since the previous one.
  weight --all      Show every weigh-in.
  profile --height "6'3" --sex male  Store/update a body profile for RFM.
  profile           Show the stored body profile(s).
  waist 38          Record today's waist circumference (inches) and RFM body fat.
  waist 38 --date 2026-10-20         Backfill a waist measurement.
  waist             Show recent waist measurements with RFM body fat.
  waist --all       Show every waist measurement.

Run 'workout <command> --help' for more on a command (coming soon).
`

export function usage(): string {
    return USAGE
}
