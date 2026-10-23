export const USAGE = `workout — personal exercise tracker

Usage:
  workout <command> [options]

Commands:
  ingest            Parse unprocessed workout emails and show what was understood (dry run).
  ingest --commit   Write parsed workouts to the database and archive the source emails.
  next              Print where you are in the training Program and what to do next (read-only).
  next --week 2     Force the week until capture labels catch up.
  next --routine "legs a" --week 5   Print one Routine's prescription directly.

Run 'workout <command> --help' for more on a command (coming soon).
`

export function usage(): string {
    return USAGE
}
