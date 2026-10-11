import { usage } from './usage.ts'

type ExitCode = 0 | 1

export function run(argv: string[]): ExitCode {
    const [command] = argv

    switch (command) {
        case undefined:
        case 'help':
        case '--help':
        case '-h':
            process.stdout.write(usage())
            return 0

        case 'ingest':
            // Stub: implemented in tickets 05 (dry run) and 06 (--commit).
            process.stdout.write("'ingest' is not implemented yet (tickets 05 and 06).\n")
            return 0

        default:
            process.stderr.write(`Unknown command: ${command}\n\n`)
            process.stderr.write(usage())
            return 1
    }
}

if (import.meta.main) {
    process.exit(run(process.argv.slice(2)))
}
