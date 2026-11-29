import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
    type CommandOutput,
    type CommandRunner,
    createPagesProject,
    type DeployOutcome,
    deployDist,
    extractDeployUrl,
    formatPublishedUrls,
    type PublishConfig,
    publishConfigFromEnv,
    SNAPSHOT_FILENAME,
    writeSnapshot,
} from '../publish.ts'

const config: PublishConfig = {
    apiToken: 'token-123',
    accountId: 'account-456',
    project: 'w-7f3k9q',
}

const tempDirs: string[] = []
function tempDist(withSnapshot = true): string {
    const dir = mkdtempSync(join(tmpdir(), 'exercise-publish-'))
    tempDirs.push(dir)
    if (withSnapshot) writeSnapshot(dir, '{"generatedAt":"2026-11-19T09:00:00.000Z"}\n')
    return dir
}

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

interface Call {
    cmd: string[]
    env: Record<string, string>
}
function fakeRunner(output: Partial<CommandOutput> = {}): CommandRunner & { calls: Call[] } {
    const calls: Call[] = []
    const runner = (cmd: string[], env: Record<string, string>): CommandOutput => {
        calls.push({ cmd, env })
        return { exitCode: 0, stdout: '', stderr: '', ...output }
    }
    return Object.assign(runner, { calls })
}

describe('publishConfigFromEnv', () => {
    test('accepts complete env and trims values', () => {
        const parsed = publishConfigFromEnv({
            CLOUDFLARE_API_TOKEN: '  token ',
            CLOUDFLARE_ACCOUNT_ID: 'account',
            PAGES_PROJECT: ' project ',
        })
        expect(parsed.config).toEqual({
            apiToken: 'token',
            accountId: 'account',
            project: 'project',
        })
    })

    test('names every missing key, not just the first', () => {
        const parsed = publishConfigFromEnv({ CLOUDFLARE_ACCOUNT_ID: 'account' })
        expect(parsed.error).toContain('CLOUDFLARE_API_TOKEN')
        expect(parsed.error).toContain('PAGES_PROJECT')
        expect(parsed.error).not.toContain('CLOUDFLARE_ACCOUNT_ID')
    })

    test('treats blank values as missing', () => {
        const parsed = publishConfigFromEnv({
            CLOUDFLARE_API_TOKEN: '   ',
            CLOUDFLARE_ACCOUNT_ID: 'account',
            PAGES_PROJECT: 'project',
        })
        expect(parsed.error).toContain('CLOUDFLARE_API_TOKEN')
    })
})

describe('extractDeployUrl', () => {
    test('handles both the hashed deployment URL and the stable project URL', () => {
        const hashed =
            '✨ Deployment complete! Take a peek over at https://340fe4c2.w-7f3k9q.pages.dev\n'
        expect(extractDeployUrl(hashed)).toBe('https://340fe4c2.w-7f3k9q.pages.dev')

        const both =
            'Deployed to https://340fe4c2.w-7f3k9q.pages.dev\nBrowse https://w-7f3k9q.pages.dev\n'
        expect(extractDeployUrl(both, 'w-7f3k9q')).toBe('https://w-7f3k9q.pages.dev')
        expect(extractDeployUrl(both)).toBe('https://w-7f3k9q.pages.dev')
    })

    test('returns null when wrangler never got that far', () => {
        expect(extractDeployUrl('Authentication error [code: 10000]')).toBeNull()
    })
})

describe('writeSnapshot', () => {
    test('creates the directory and writes the exact contents', () => {
        const parent = tempDist(false)
        const distDir = join(parent, 'nested', 'dist')
        const path = writeSnapshot(distDir, '{}\n')
        expect(path).toBe(join(distDir, SNAPSHOT_FILENAME))
        expect(existsSync(path)).toBe(true)
        expect(readFileSync(path, 'utf8')).toBe('{}\n')
    })
})

describe('createPagesProject', () => {
    test('creates the project with the production branch and credentials', () => {
        const run = fakeRunner()
        const result = createPagesProject(config, run)
        expect(result.ok).toBe(true)
        const call = run.calls[0]
        if (call === undefined) throw new Error('runner was not called')
        expect(call.cmd.slice(1, 4)).toEqual(['pages', 'project', 'create'])
        expect(call.cmd).toContain('w-7f3k9q')
        expect(call.cmd).toContain('--production-branch')
        expect(call.env.CLOUDFLARE_API_TOKEN).toBe('token-123')
    })

    test('surfaces a failing creation', () => {
        const run = fakeRunner({ exitCode: 1, stderr: 'project already exists' })
        const result = createPagesProject(config, run)
        expect(result.ok).toBe(false)
        expect(result.error).toContain('exited 1')
        expect(result.output).toContain('already exists')
    })
})

describe('formatPublishedUrls', () => {
    test('leads with the stable production alias and names the deployment', () => {
        expect(formatPublishedUrls('w-7f3k9q', 'https://6ad1c4a8.w-7f3k9q.pages.dev')).toEqual([
            'Published: https://w-7f3k9q.pages.dev',
            '  this deployment: https://6ad1c4a8.w-7f3k9q.pages.dev',
        ])
    })

    test('does not repeat the alias when wrangler already reported it', () => {
        expect(formatPublishedUrls('w-7f3k9q', 'https://w-7f3k9q.pages.dev')).toEqual([
            'Published: https://w-7f3k9q.pages.dev',
        ])
        expect(formatPublishedUrls('w-7f3k9q', null)).toEqual([
            'Published: https://w-7f3k9q.pages.dev',
        ])
    })
})

describe('deployDist', () => {
    test('runs the pinned wrangler with the project and credentials', () => {
        const distDir = tempDist()
        const run = fakeRunner({ stdout: 'Deployed to https://w-7f3k9q.pages.dev\n' })
        const result = deployDist(config, distDir, run)

        expect(result.ok).toBe(true)
        expect(result.url).toBe('https://w-7f3k9q.pages.dev')
        expect(run.calls).toHaveLength(1)
        const call = run.calls[0]
        if (call === undefined) throw new Error('runner was not called')
        expect(call.cmd.slice(1, 3)).toEqual(['pages', 'deploy'])
        expect(call.cmd).toContain(distDir)
        expect(call.cmd).toContain('--project-name')
        expect(call.cmd).toContain('w-7f3k9q')
        expect(call.env.CLOUDFLARE_API_TOKEN).toBe('token-123')
        expect(call.env.CLOUDFLARE_ACCOUNT_ID).toBe('account-456')
    })

    test('refuses to deploy a directory with no snapshot', () => {
        const distDir = tempDist(false)
        const run = fakeRunner()
        const result = deployDist(config, distDir, run)
        expect(result.ok).toBe(false)
        expect(result.error).toContain(SNAPSHOT_FILENAME)
        expect(run.calls).toHaveLength(0)
    })

    test('surfaces a failing wrangler with its output', () => {
        const distDir = tempDist()
        const run = fakeRunner({ exitCode: 1, stderr: 'Authentication error' })
        const result: DeployOutcome = deployDist(config, distDir, run)
        expect(result.ok).toBe(false)
        expect(result.error).toContain('exited 1')
        expect(result.output).toContain('Authentication error')
    })
})
