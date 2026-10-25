export const USAGE = `workout — personal exercise tracker

Usage:
  workout <command> [options]

Commands:
  ingest            Parse unprocessed workout emails and show what was understood (dry run).
  ingest --commit   Write parsed workouts to the database and archive the source emails.
  next              Print where you are in the training Program and what to do next (read-only).
  next --draft      Also append a capture draft to the capture Gmail account's Drafts:
                    subject carries week/routine/sets×reps; body has the week/routine
                    labels and one Exercise line per prescribed exercise, with each
                    weighted open prefilled from your last matching workout (165x).
                    Open it on the phone at the gym, type the reps after each x, send.
  next --week 2     Force the week until capture labels catch up.
  next --routine "legs a" --week 5   Print one Routine's prescription directly.

Run 'workout <command> --help' for more on a command (coming soon).
`

export function usage(): string {
    return USAGE
}
