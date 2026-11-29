import { describe, expect, test } from 'bun:test'
import { checkPagesProject } from '../cloudflare.ts'
import type { PublishConfig } from '../publish.ts'

const config: PublishConfig = {
    apiToken: 'token-123',
    accountId: 'account-456',
    project: 'w-7f3k9q',
}

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
    })
}

function fakeFetch(body: unknown, status = 200): typeof fetch {
    return ((..._args: Parameters<typeof fetch>) =>
        Promise.resolve(json(body, status))) as unknown as typeof fetch
}

describe('checkPagesProject', () => {
    test('requests the project scoped to the account with the bearer token', async () => {
        let seenUrl = ''
        let seenAuth = ''
        const fake = ((url: string, init: RequestInit) => {
            seenUrl = url
            seenAuth = String((init.headers as Record<string, string>).Authorization)
            return Promise.resolve(
                json({
                    success: true,
                    result: {
                        name: 'w-7f3k9q',
                        subdomain: 'w-7f3k9q.pages.dev',
                        domains: ['w-7f3k9q.pages.dev'],
                        created_on: '2026-11-20T00:00:00Z',
                        canonical_deployment: { url: 'https://abc123.w-7f3k9q.pages.dev' },
                    },
                })
            )
        }) as unknown as typeof fetch

        const result = await checkPagesProject(config, fake)
        expect(seenUrl).toBe(
            'https://api.cloudflare.com/client/v4/accounts/account-456/pages/projects/w-7f3k9q'
        )
        expect(seenAuth).toBe('Bearer token-123')
        expect(result.ok).toBe(true)
        if (!result.ok) throw new Error('expected success')
        expect(result.project.subdomain).toBe('w-7f3k9q.pages.dev')
        expect(result.project.latestDeploymentUrl).toBe('https://abc123.w-7f3k9q.pages.dev')
    })

    test('maps a rejected token to unauthorized', async () => {
        const result = await checkPagesProject(
            config,
            fakeFetch({ success: false, errors: [{ message: 'Authentication error' }] }, 401)
        )
        expect(result.ok).toBe(false)
        if (result.ok) throw new Error('expected failure')
        expect(result.kind).toBe('unauthorized')
        expect(result.message).toContain('Authentication error')
    })

    test('maps a missing project to not-found', async () => {
        const result = await checkPagesProject(config, fakeFetch({ success: false }, 404))
        expect(result.ok).toBe(false)
        if (result.ok) throw new Error('expected failure')
        expect(result.kind).toBe('not-found')
        expect(result.message).toContain('w-7f3k9q')
    })

    test('reports an unreachable API instead of throwing', async () => {
        const failing = (() =>
            Promise.reject(new Error('getaddrinfo ENOTFOUND'))) as unknown as typeof fetch
        const result = await checkPagesProject(config, failing)
        expect(result.ok).toBe(false)
        if (result.ok) throw new Error('expected failure')
        expect(result.kind).toBe('unreachable')
        expect(result.message).toContain('ENOTFOUND')
    })
})
