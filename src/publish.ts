import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Publishing the Guided session app (ADR-0013): `next --app` writes the
 * Snapshot into the static app's build directory and uploads that directory to
 * an unguessable Cloudflare Pages project. No backend, no database, no mail
 * credentials leave the laptop.
 *
 * The deployment itself is one `wrangler pages deploy` invocation through the
 * pinned local binary (never a globally resolved `wrangler`), with the command
 * runner injectable so tests never touch the network.
 */

/** Where the static app is built; ticket 03 owns the shell, this owns the snapshot. */
export const DEFAULT_DIST_DIR = 'app/dist'

/** The Vite root. */
export const DEFAULT_APP_DIR = 'app'

/** The file the app fetches at startup. */
export const SNAPSHOT_FILENAME = 'snapshot.json'

/** Required Cloudflare env (all from `.env`, never committed). */
export const PUBLISH_ENV_KEYS = [
    'CLOUDFLARE_API_TOKEN',
    'CLOUDFLARE_ACCOUNT_ID',
    'PAGES_PROJECT',
] as const

export interface PublishConfig {
    apiToken: string
    accountId: string
    project: string
}

export interface CommandOutput {
    exitCode: number
    stdout: string
    stderr: string
}

/** Injected in tests; the real one shells out to the pinned wrangler binary. */
export type CommandRunner = (cmd: string[], env: Record<string, string>) => CommandOutput

export interface DeployOutcome {
    ok: boolean
    /** The `*.pages.dev` URL wrangler printed, when it got that far. */
    url: string | null
    output: string
    error?: string
}

/** Read the three Cloudflare settings, naming every missing one in the error. */
export function publishConfigFromEnv(
    env: Record<string, string | undefined>
): { config: PublishConfig; error?: undefined } | { config?: undefined; error: string } {
    const missing = PUBLISH_ENV_KEYS.filter(key => {
        const value = env[key]
        return value === undefined || value.trim() === ''
    })
    if (missing.length > 0) {
        return {
            error: `missing ${missing.join(', ')} — set them in .env and see "Cloudflare setup" in README`,
        }
    }
    return {
        config: {
            apiToken: (env.CLOUDFLARE_API_TOKEN as string).trim(),
            accountId: (env.CLOUDFLARE_ACCOUNT_ID as string).trim(),
            project: (env.PAGES_PROJECT as string).trim(),
        },
    }
}

/** Write `snapshot.json` into the app's build directory; returns its path. */
export function writeSnapshot(distDir: string, contents: string): string {
    mkdirSync(distDir, { recursive: true })
    const path = join(distDir, SNAPSHOT_FILENAME)
    writeFileSync(path, contents)
    return path
}

/** The repo-pinned wrangler, resolved the same way `bun run` resolves scripts. */
export function wranglerBinary(): string {
    return join(import.meta.dir, '..', 'node_modules', '.bin', 'wrangler')
}

/**
 * The deployment URL in wrangler's output. Deployment URLs carry two labels
 * (`<hash>.<project>.pages.dev`), and the stable production URL is
 * `<project>.pages.dev`, so prefer the stable one and fall back to the last
 * URL printed.
 */
export function extractDeployUrl(output: string, project?: string): string | null {
    const matches = output.match(/https:\/\/[a-z0-9.-]+\.pages\.dev/gi)
    if (matches === null || matches.length === 0) return null
    if (project !== undefined) {
        const stable = matches.find(
            match => match.toLowerCase() === `https://${project}.pages.dev`.toLowerCase()
        )
        if (stable !== undefined) return stable
    }
    return matches[matches.length - 1] ?? null
}

const defaultRunner: CommandRunner = (cmd, env) => {
    const result = Bun.spawnSync({
        cmd,
        env: { ...process.env, ...env } as Record<string, string>,
        stdout: 'pipe',
        stderr: 'pipe',
    })
    return {
        exitCode: result.exitCode ?? 1,
        stdout: new TextDecoder().decode(result.stdout),
        stderr: new TextDecoder().decode(result.stderr),
    }
}

export interface BuildOutcome {
    ok: boolean
    output: string
    error?: string
}

/**
 * Build the static app with the repo-pinned Vite binary. Build output is
 * `emptyOutDir`, so this must run *before* the snapshot is written.
 */
export function buildApp(
    appDir = DEFAULT_APP_DIR,
    run: CommandRunner = defaultRunner
): BuildOutcome {
    const binary = join(import.meta.dir, '..', 'node_modules', '.bin', 'vite')
    if (!existsSync(binary)) {
        return {
            ok: false,
            output: '',
            error: 'vite is not installed — run `bun install`',
        }
    }
    const result = run([binary, 'build', appDir], {})
    return {
        ok: result.exitCode === 0,
        output: `${result.stdout}${result.stderr}`,
        ...(result.exitCode === 0 ? {} : { error: `vite exited ${result.exitCode}` }),
    }
}

/**
 * Create the Pages project once (wrangler does not auto-create when its stdin
 * is not a terminal, so `next --app` cannot do it implicitly). Uses the same
 * pinned binary and the same credential passing as `deployDist`.
 */
export function createPagesProject(
    config: PublishConfig,
    run: CommandRunner = defaultRunner
): { ok: boolean; output: string; error?: string } {
    const binary = wranglerBinary()
    if (!existsSync(binary)) {
        return { ok: false, output: '', error: 'wrangler is not installed — run `bun install`' }
    }
    const result = run(
        [binary, 'pages', 'project', 'create', config.project, '--production-branch', 'main'],
        {
            CLOUDFLARE_API_TOKEN: config.apiToken,
            CLOUDFLARE_ACCOUNT_ID: config.accountId,
        }
    )
    return {
        ok: result.exitCode === 0,
        output: `${result.stdout}${result.stderr}`,
        ...(result.exitCode === 0 ? {} : { error: `wrangler exited ${result.exitCode}` }),
    }
}

/**
 * The two URLs a publish has: the project's stable production alias — the one
 * to bookmark — and the immutable per-deployment URL wrangler reports. They
 * serve the same build; the alias is what moves when you publish again.
 */
export function formatPublishedUrls(project: string, deploymentUrl: string | null): string[] {
    const stable = `https://${project}.pages.dev`
    const lines = [`Published: ${stable}`]
    if (deploymentUrl !== null && deploymentUrl !== stable) {
        lines.push(`  this deployment: ${deploymentUrl}`)
    }
    return lines
}

/**
 * Upload the built static directory (snapshot plus the app shell) to the Pages
 * project. `--commit-dirty=true` keeps wrangler from prompting about jj's
 * working-copy state.
 */
export function deployDist(
    config: PublishConfig,
    distDir: string,
    run: CommandRunner = defaultRunner
): DeployOutcome {
    if (!existsSync(join(distDir, SNAPSHOT_FILENAME))) {
        return {
            ok: false,
            url: null,
            output: '',
            error: `no ${SNAPSHOT_FILENAME} in ${distDir} — write the snapshot first`,
        }
    }

    const binary = wranglerBinary()
    if (!existsSync(binary)) {
        return {
            ok: false,
            url: null,
            output: '',
            error: 'wrangler is not installed — run `bun install`',
        }
    }

    const result = run(
        [
            binary,
            'pages',
            'deploy',
            distDir,
            '--project-name',
            config.project,
            '--branch',
            'main',
            '--commit-dirty=true',
        ],
        {
            CLOUDFLARE_API_TOKEN: config.apiToken,
            CLOUDFLARE_ACCOUNT_ID: config.accountId,
        }
    )
    const output = `${result.stdout}${result.stderr}`
    return {
        ok: result.exitCode === 0,
        url: extractDeployUrl(output, config.project),
        output,
        ...(result.exitCode === 0 ? {} : { error: `wrangler exited ${result.exitCode}` }),
    }
}
