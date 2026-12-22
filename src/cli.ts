import type { Database } from 'bun:sqlite'
import pkg from '../package.json'
import {
    formatProfile,
    formatProfiles,
    formatRecordedWaist,
    formatWaistHistory,
    formatWaistReminder,
    parseProfileArgs,
    parseWaistArgs,
    recordProfile,
    recordWaist,
    resolveProfile,
    waistReminder,
} from './body.ts'
import { formatLocalTimestamp, localIsoDate } from './date.ts'
import {
    DEFAULT_DB_PATH,
    initSchema,
    listProfiles,
    listWaistMeasurements,
    listWeighIns,
    openDatabase,
} from './db.ts'
import { createImapClient, type ImapClient, imapConfigFromEnv } from './imap.ts'
import { formatSession, ingestCommit, ingestDryRun } from './ingest.ts'
import type { NextOverrides, NextResult } from './next.ts'
import { formatNext, nextWorkout } from './next.ts'
import {
    draftMimeMessage,
    formatDraftBody,
    formatDraftSubject,
    previousFirstSets,
} from './next-draft.ts'
import { type RoutineName, routineByName } from './program/program.ts'
import {
    type BuildOutcome,
    buildApp,
    DEFAULT_DIST_DIR,
    type DeployOutcome,
    deployDist,
    formatPublishedUrls,
    type PublishConfig,
    publishConfigFromEnv,
    writeSnapshot,
} from './publish.ts'
import { buildSnapshot, serializeSnapshot } from './snapshot.ts'
import { usage } from './usage.ts'
import {
    DEFAULT_HISTORY_LIMIT,
    formatHistory,
    formatRecorded,
    parseWeightArgs,
    recordWeight,
} from './weight.ts'

type ExitCode = 0 | 1

function imapConfig() {
    return imapConfigFromEnv({
        IMAP_USER: process.env.IMAP_USER,
        IMAP_APP_PASSWORD: process.env.IMAP_APP_PASSWORD,
        IMAP_HOST: process.env.IMAP_HOST,
        IMAP_PORT: process.env.IMAP_PORT,
    })
}

/**
 * Dry run (default): print a summary of every unprocessed email. Reads only —
 * nothing is written or archived (ticket 05, ADR-0004). `client` is injectable
 * for tests; the real path connects with the configured IMAP account.
 */
export async function runDryRun(
    client: ImapClient = createImapClient(imapConfig())
): Promise<ExitCode> {
    await client.connect()
    try {
        const items = await ingestDryRun(client)
        if (items.length === 0) {
            process.stdout.write('No unprocessed emails in the inbox.\n')
            return 0
        }
        process.stdout.write(`Dry run — ${items.length} email(s) to ingest (nothing written):\n\n`)
        for (const item of items) {
            process.stdout.write(`${formatSession(item.session)}\n\n`)
        }
        process.stdout.write(
            'Run `bun ingest --commit` to write them to the database and archive the source emails.\n'
        )
        return 0
    } finally {
        await client.logout()
    }
}

export interface CommitOptions {
    /** Injected in tests; defaults to a real IMAP connection. */
    client?: ImapClient
    /** Injected in tests; defaults to the real database file. */
    db?: Database
    /**
     * Runs after a successful commit. `null` skips it (`--no-publish`);
     * omitted means "publish the app snapshot" via `next --app`.
     */
    publish?: ((db: Database) => ExitCode) | null
}

/**
 * Commit: write every session to the database and archive its source email —
 * but only if the whole batch parses cleanly. If any email has warnings, nothing
 * is written or archived; the warnings are printed so the user can fix and resend
 * (ticket 07 all-or-nothing policy).
 *
 * On success the app snapshot is republished, so the phone sees the new Session
 * without a second command. That step is deliberately best-effort: the data is
 * already committed and the emails archived, so a failed build or deploy is
 * reported and does not turn a successful ingest into a failure.
 */
export async function runCommit(options: CommitOptions = {}): Promise<ExitCode> {
    const client = options.client ?? createImapClient(imapConfig())
    const db = options.db ?? openDatabase(DEFAULT_DB_PATH)
    const ownsDb = options.db === undefined
    initSchema(db)
    await client.connect()
    try {
        const result = await ingestCommit(client, db)
        if (!result.committed) {
            process.stderr.write(
                'Refused to commit — some emails have warnings. Nothing written.\n'
            )
            process.stderr.write('Fix these and resend, then run ingest --commit again:\n\n')
            for (const item of result.items) {
                if (item.session.warnings.length > 0) {
                    process.stderr.write(`${formatSession(item.session)}\n\n`)
                }
            }
            return 1
        }

        process.stdout.write(`Committed ${result.count} session(s) to ${DEFAULT_DB_PATH}.\n`)

        const publish =
            options.publish === undefined
                ? (target: Database) => runNextApp(target, [])
                : options.publish
        if (publish !== null) {
            process.stdout.write('\nRefreshing the app snapshot and publishing it...\n')
            if (publish(db) !== 0) {
                process.stderr.write(
                    '\nThe session was committed, but the app snapshot was not published.\n'
                )
                process.stderr.write('Run `bun run app:publish` once the cause is fixed.\n')
            }
        }
        return 0
    } finally {
        await client.logout()
        if (ownsDb) db.close()
    }
}

/**
 * Parse `next`'s flags. `--week` must be an integer 1-6 (it picks a Period);
 * `--routine` must be one of the Program's six routine names (case-insensitive).
 * Returns the flags as the user typed them — pairing validation lives in
 * `runNext`, so `--routine legs a --week 5` and flags in either order parse.
 */
function parseNextArgs(args: string[]): {
    week?: 1 | 2 | 3 | 4 | 5 | 6
    routine?: RoutineName
    error?: string
} {
    let week: 1 | 2 | 3 | 4 | 5 | 6 | undefined
    let routine: RoutineName | undefined
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]
        if (arg === '--week') {
            const raw = args[i + 1]
            i += 1
            const value = Number(raw)
            if (!Number.isInteger(value) || value < 1 || value > 6) {
                return { error: `--week must be an integer 1-6, got: ${String(raw)}` }
            }
            week = value as 1 | 2 | 3 | 4 | 5 | 6
            continue
        }
        if (arg === '--routine') {
            const raw = args[i + 1]
            i += 1
            const name = routineByName(raw ?? '')
            if (name === null) {
                return {
                    error: `--routine must be one of Arms A, Arms B, Legs A, Arms C, Arms D, Legs B, got: ${String(raw)}`,
                }
            }
            routine = name
            continue
        }
        return { error: `unknown option for next: ${String(arg)}` }
    }
    return { week, routine }
}

/**
 * `next`'s flag pairing: `--routine` must always accompany `--week` (ADR-0008 —
 * the Period needs the week). Both `runNext` and the `--draft` path share this,
 * so the error text lives in one place.
 */
function nextOverridesFrom(parsed: {
    week?: 1 | 2 | 3 | 4 | 5 | 6
    routine?: RoutineName
}): { overrides: NextOverrides; error?: undefined } | { overrides?: undefined; error: string } {
    if (parsed.routine === undefined) {
        return { overrides: { week: parsed.week } }
    }
    if (parsed.week === undefined) {
        return { error: '--routine requires --week 1-6' }
    }
    return { overrides: { routine: parsed.routine, week: parsed.week } }
}

/** Render `next`'s outcome as terminal text. */
function emit(result: NextResult): ExitCode {
    process.stdout.write(`${formatNext(result)}\n`)
    return result.kind === 'stored-unknown' ? 1 : 0
}

/**
 * `next` (ADR-0008): read-only position assessment over the sessions table.
 * The caller has already opened the database (initSchema's migration makes the
 * routine column exist on pre-ADR-0008 databases); this writes nothing.
 */
export function runNext(db: Database, args: string[]): ExitCode {
    const parsed = parseNextArgs(args)
    if (parsed.error !== undefined) {
        process.stderr.write(`next: ${parsed.error}\n`)
        return 1
    }

    const paired = nextOverridesFrom(parsed)
    if (paired.error !== undefined) {
        process.stderr.write(`next: ${paired.error}\n`)
        return 1
    }
    const result = nextWorkout(db, paired.overrides)
    const code = emit(result)
    // Only a derivable next workout can be drafted, so the hint would be a
    // dead end on the overview/ask-week/stored-unknown guidance.
    if (result.kind === 'next') {
        process.stdout.write(
            '\nRun `bun next --draft` to draft this workout to the capture account.\n'
        )
    }
    return code
}

/** The From/To for a Capture Draft: the capture account itself (ADR-0010). */
function imapAddress(config: ReturnType<typeof imapConfigFromEnv>): string {
    const user = config.auth?.user
    if (!user) {
        throw new Error('IMAP_USER is not set (the dedicated Gmail address to draft from)')
    }
    return user
}

async function nextDraftEmit(
    db: Database,
    overrides: NextOverrides,
    client: ImapClient
): Promise<ExitCode> {
    const result = nextWorkout(db, overrides)
    if (result.kind !== 'next') {
        // No derivable position: the same guidance plain `next` prints, no
        // network call — and unlike plain `next` (a read with exit 0), the
        // draft request itself did not happen, so exit 1.
        emit(result)
        return 1
    }

    const config = imapConfig()
    const address = imapAddress(config)
    const subject = formatDraftSubject(result)
    // First-set anchors from the previous matching workout (e.g. the last Arms D):
    // the "where I left off" prefill; missing or bodyweight there → bare line here.
    const body = formatDraftBody(result, previousFirstSets(db, result.routine))

    // Print the regular read-only output first, then the draft preview, so
    // `--draft` never hides what plain `next` would have said.
    process.stdout.write(`${formatNext(result)}\n`)
    process.stdout.write(`\nDraft to save (Subject: ${subject}):\n\n${body}\n\n`)

    try {
        await client.connect()
        try {
            await client.appendDraft(draftMimeMessage({ subject, body, address }))
        } finally {
            await client.logout()
        }
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        process.stderr.write(`next --draft failed: ${message}\n`)
        process.stderr.write(
            "If it was drafted anyway, it is already in the account's Drafts — check there\n" +
                'before re-running (an IMAP teardown error can report failure even when the\n' +
                'append succeeded; re-running just makes a second draft).\n'
        )
        return 1
    }

    process.stdout.write(
        `Draft saved to ${address} Drafts — open it on your phone and fill in the numbers.\n`
    )
    return 0
}

/**
 * `next --draft` (ADR-0010): print the regular `next` output, then append a
 * Capture Draft — labeled week/routine, one bare `Exercise:` line per
 * prescribed exercise — to the capture account's Gmail Drafts, so the phone
 * shows it ready to fill in at the gym. `client` is injectable for tests to
 * record the draft without a real server.
 */
export async function runNextDraft(
    db: Database,
    args: string[],
    client: ImapClient = createImapClient(imapConfig())
): Promise<ExitCode> {
    const parsed = parseNextArgs(args)
    if (parsed.error !== undefined) {
        process.stderr.write(`next: ${parsed.error}\n`)
        return 1
    }
    const paired = nextOverridesFrom(parsed)
    if (paired.error !== undefined) {
        process.stderr.write(`next: ${paired.error}\n`)
        return 1
    }
    return await nextDraftEmit(db, paired.overrides, client)
}

export interface NextAppDeps {
    /** Defaults to `process.env`; tests pass a stub so no real credentials are read. */
    env?: Record<string, string | undefined>
    /** Injectable so the snapshot's `generatedAt` is deterministic in tests. */
    now?: () => Date
    distDir?: string
    build?: () => BuildOutcome
    deploy?: (config: PublishConfig, distDir: string) => DeployOutcome
    /** `--no-deploy`: build and write the snapshot, never upload (dev/preview). */
    skipDeploy?: boolean
}

/**
 * `next --app` (ADR-0013): the same derivation as `next`, then the Snapshot is
 * written into the static app's build directory and that directory is deployed
 * to Cloudflare Pages. This is the only `next` path with a side effect outside
 * the database, and the database is still only read.
 *
 * A missing Cloudflare env still leaves the snapshot on disk: the artifact is
 * useful locally and the error names every missing key.
 */
export function runNextApp(db: Database, args: string[], deps: NextAppDeps = {}): ExitCode {
    const parsed = parseNextArgs(args)
    if (parsed.error !== undefined) {
        process.stderr.write(`next: ${parsed.error}\n`)
        return 1
    }
    const paired = nextOverridesFrom(parsed)
    if (paired.error !== undefined) {
        process.stderr.write(`next: ${paired.error}\n`)
        return 1
    }

    const result = nextWorkout(db, paired.overrides)
    if (result.kind !== 'next') {
        // Nothing derivable means nothing to walk through at the gym. Plain
        // `next` prints exit-0 guidance; here the publish did not happen.
        emit(result)
        process.stderr.write('\nnext --app: nothing to publish — the position is not derivable.\n')
        return 1
    }

    const generatedAt = (deps.now ?? (() => new Date()))().toISOString()
    const snapshot = buildSnapshot(db, result, generatedAt)
    const distDir = deps.distDir ?? DEFAULT_DIST_DIR

    // Vite empties its outDir, so the build must finish before the snapshot is
    // written or the deployed site would be missing the data it fetches. Both
    // subprocesses capture their output, so announce each step first — otherwise
    // a slow build or upload looks like a hung terminal.
    process.stdout.write('Building the app (vite build)...\n')
    const built = (deps.build ?? (() => buildApp()))()
    if (!built.ok) {
        const reason = built.error === undefined ? 'build failed' : built.error
        process.stderr.write(`next --app: ${reason}\n`)
        if (built.output.trim() !== '') {
            process.stderr.write(`${built.output.trim()}\n`)
        }
        return 1
    }

    const path = writeSnapshot(distDir, serializeSnapshot(snapshot))

    process.stdout.write(`${formatNext(result)}\n\n`)
    process.stdout.write(
        `Snapshot ${path} — ${Object.keys(snapshot.anchors).length}/${snapshot.catalog.length} exercises anchored, generated ${formatLocalTimestamp(generatedAt)} (local)\n`
    )

    if (deps.skipDeploy === true) {
        process.stdout.write('\nDeploy skipped (--no-deploy).\n')
        return 0
    }

    const config = publishConfigFromEnv(deps.env ?? process.env)
    if (config.error !== undefined) {
        process.stderr.write(`next --app: ${config.error}\n`)
        process.stderr.write('Snapshot is on disk; fix the env and re-run to publish.\n')
        return 1
    }

    process.stdout.write('Uploading to Cloudflare Pages (wrangler pages deploy)...\n')
    const deployed = (deps.deploy ?? deployDist)(config.config, distDir)
    if (!deployed.ok) {
        const reason = deployed.error === undefined ? 'deploy failed' : deployed.error
        process.stderr.write(`next --app: ${reason}\n`)
        if (deployed.output.trim() !== '') {
            process.stderr.write(`${deployed.output.trim()}\n`)
        }
        process.stderr.write(
            'Run `bun run cf:check` to verify the token, account and project (or `--create` to make it).\n'
        )
        return 1
    }

    if (deployed.url === null) {
        // Never pretend: if wrangler's URL could not be parsed, show its own
        // output so the deployment is still findable.
        process.stdout.write('\nPublished (wrangler did not report a URL):\n')
        const tail = deployed.output.trim().split('\n').slice(-4).join('\n')
        if (tail !== '') process.stdout.write(`${tail}\n`)
    } else {
        process.stdout.write(
            `\n${formatPublishedUrls(config.config.project, deployed.url).join('\n')}\n`
        )
    }
    process.stdout.write(
        'Open it on the phone; install to the home screen for fullscreen and offline use.\n'
    )
    return 0
}

/** `--commit` publishes the snapshot unless `--no-publish` says otherwise. */
export function shouldPublishAfterCommit(argv: string[]): boolean {
    return argv.includes('--commit') && !argv.includes('--no-publish')
}

/** Route `ingest` to dry-run (default) or commit (`--commit`). */
async function runIngest(argv: string[]): Promise<ExitCode> {
    if (!argv.includes('--commit')) return await runDryRun()
    return await runCommit({ publish: shouldPublishAfterCommit(argv) ? undefined : null })
}

/**
 * `weight` (ADR-0011): record one local weigh-in, or print history when no
 * number is given. Unlike workouts, this writes straight from the laptop — the
 * measurement happens here, so there is no email to ingest.
 */
export function runWeight(db: Database, args: string[], today: string = localIsoDate()): ExitCode {
    const parsed = parseWeightArgs(args, today)
    if (parsed.error !== undefined) {
        process.stderr.write(`weight: ${parsed.error}\n`)
        return 1
    }

    if (parsed.weightLb === undefined) {
        const limit = parsed.all ? null : DEFAULT_HISTORY_LIMIT
        process.stdout.write(`${formatHistory(listWeighIns(db), limit)}\n`)
        return 0
    }

    const result = recordWeight(db, parsed.date ?? today, parsed.weightLb)
    process.stdout.write(`${formatRecorded(result)}\n`)
    const due = waistReminder(db, today)
    if (due !== null) {
        process.stdout.write(`\n${formatWaistReminder(due)}\n`)
    }
    return 0
}

/**
 * `profile` (ADR-0015): store or show the body profile(s) used to derive RFM.
 * Height and sex live in their own table, so personal stats stay out of the
 * repo and a future second profile can carry different values.
 */
export function runProfile(db: Database, args: string[]): ExitCode {
    const parsed = parseProfileArgs(args)
    if (parsed.error !== undefined) {
        process.stderr.write(`profile: ${parsed.error}\n`)
        return 1
    }

    if (parsed.heightIn !== undefined && parsed.sex !== undefined) {
        const profile = recordProfile(db, parsed.name, parsed.heightIn, parsed.sex)
        process.stdout.write(`Saved ${formatProfile(profile)}\n`)
        return 0
    }

    if (parsed.name !== undefined) {
        const resolved = resolveProfile(db, parsed.name)
        if ('error' in resolved) {
            process.stderr.write(`profile: ${resolved.error}\n`)
            return 1
        }
        process.stdout.write(`${formatProfile(resolved.profile)}\n`)
        return 0
    }

    process.stdout.write(`${formatProfiles(listProfiles(db))}\n`)
    return 0
}

/**
 * `waist` (ADR-0015): record one waist measurement or print history with the
 * derived RFM body-fat estimate. Mirrors `weight`'s date and history flags.
 */
export function runWaist(db: Database, args: string[]): ExitCode {
    const parsed = parseWaistArgs(args)
    if (parsed.error !== undefined) {
        process.stderr.write(`waist: ${parsed.error}\n`)
        return 1
    }

    const resolved = resolveProfile(db, parsed.profile)
    if ('error' in resolved) {
        process.stderr.write(`waist: ${resolved.error}\n`)
        return 1
    }
    const profile = resolved.profile

    if (parsed.waistIn === undefined) {
        const limit = parsed.all ? null : DEFAULT_HISTORY_LIMIT
        process.stdout.write(
            `${formatWaistHistory(listWaistMeasurements(db, profile.id), profile, limit)}\n`
        )
        return 0
    }

    const result = recordWaist(db, profile, parsed.date ?? localIsoDate(), parsed.waistIn)
    process.stdout.write(`${formatRecordedWaist(result)}\n`)
    return 0
}

export async function run(argv: string[]): Promise<ExitCode> {
    const [command] = argv

    switch (command) {
        case undefined:
        case 'help':
        case '--help':
        case '-h':
            process.stdout.write(usage())
            return 0

        case 'version':
        case '--version':
        case '-v':
            process.stdout.write(`workout ${pkg.version}\n`)
            return 0

        case 'ingest':
            try {
                return await runIngest(argv.slice(1))
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error)
                process.stderr.write(`ingest failed: ${message}\n`)
                return 1
            }

        case 'next': {
            const db = openDatabase(DEFAULT_DB_PATH)
            initSchema(db)
            try {
                // `--draft` and `--app` route to their own paths; both are
                // boolean flags, so stripping them before parsing is safe in an
                // argument list of any shape.
                const rest = argv.slice(1)
                const wantsDraft = rest.includes('--draft')
                const wantsApp = rest.includes('--app')
                if (wantsDraft && wantsApp) {
                    process.stderr.write('next: choose one of --draft or --app\n')
                    return 1
                }
                if (wantsApp) {
                    return runNextApp(
                        db,
                        rest.filter(arg => arg !== '--app' && arg !== '--no-deploy'),
                        {
                            skipDeploy: rest.includes('--no-deploy'),
                        }
                    )
                }
                if (wantsDraft) {
                    return await runNextDraft(
                        db,
                        rest.filter(arg => arg !== '--draft')
                    )
                }
                return runNext(db, rest)
            } finally {
                db.close()
            }
        }

        case 'profile': {
            const db = openDatabase(DEFAULT_DB_PATH)
            initSchema(db)
            try {
                return runProfile(db, argv.slice(1))
            } finally {
                db.close()
            }
        }

        case 'waist': {
            const db = openDatabase(DEFAULT_DB_PATH)
            initSchema(db)
            try {
                return runWaist(db, argv.slice(1))
            } finally {
                db.close()
            }
        }

        case 'weight': {
            const db = openDatabase(DEFAULT_DB_PATH)
            initSchema(db)
            try {
                return runWeight(db, argv.slice(1))
            } finally {
                db.close()
            }
        }

        default:
            process.stderr.write(`Unknown command: ${command}\n\n`)
            process.stderr.write(usage())
            return 1
    }
}

if (import.meta.main) {
    process.exit(await run(process.argv.slice(2)))
}
