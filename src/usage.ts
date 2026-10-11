export const USAGE = `workout — personal exercise tracker

Usage:
  workout <command> [options]

Commands:
  ingest            Parse unprocessed workout emails and show what was understood (dry run).
  ingest --commit   Write parsed workouts to the database and archive the source emails.

Run 'workout <command> --help' for more on a command (coming soon).
`

export function usage(): string {
    return USAGE
}
