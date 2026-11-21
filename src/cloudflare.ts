import type { PublishConfig } from './publish.ts'

/**
 * Credential/account check for the deployed Guided session app (ADR-0013),
 * used by `bun run cf:check` so a missing or under-scoped Cloudflare token is
 * diagnosed before a deploy attempt. Read-only: one API call, no writes.
 */

export interface PagesProject {
    name: string
    /** `<project>.pages.dev`, the unguessable public hostname. */
    subdomain: string
    domains: string[]
    latestDeploymentUrl: string | null
    createdOn: string | null
}

export type ProjectCheck =
    | { ok: true; project: PagesProject }
    | {
          ok: false
          /**
           * `unauthorized` — token rejected or missing the Pages permission;
           * `not-found` — account is reachable but the project does not exist;
           * `unreachable` — the API could not be read at all.
           */
          kind: 'unauthorized' | 'not-found' | 'unreachable'
          message: string
      }

interface ProjectApiResult {
    name?: string
    subdomain?: string
    domains?: string[]
    created_on?: string
    canonical_deployment?: { url?: string } | null
    latest_deployment?: { url?: string } | null
}

interface ApiError {
    code?: number
    message?: string
}

interface ApiResponse {
    success?: boolean
    errors?: ApiError[]
    result?: ProjectApiResult
}

function apiMessage(body: ApiResponse | null, fallback: string): string {
    const first = body?.errors?.[0]?.message
    return first === undefined || first === '' ? fallback : first
}

/**
 * `GET /accounts/:id/pages/projects/:project` — the cheapest way to prove the
 * token can see the account and that the project exists. `fetchImpl` is
 * injectable so tests never leave the machine.
 */
export async function checkPagesProject(
    config: PublishConfig,
    fetchImpl: typeof fetch = fetch
): Promise<ProjectCheck> {
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
        config.accountId
    )}/pages/projects/${encodeURIComponent(config.project)}`

    let response: Response
    try {
        response = await fetchImpl(url, {
            headers: {
                Authorization: `Bearer ${config.apiToken}`,
                Accept: 'application/json',
            },
        })
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        return {
            ok: false,
            kind: 'unreachable',
            message: `could not reach the Cloudflare API: ${detail}`,
        }
    }

    let body: ApiResponse | null = null
    try {
        body = (await response.json()) as ApiResponse
    } catch {
        body = null
    }

    if (response.status === 401 || response.status === 403) {
        return {
            ok: false,
            kind: 'unauthorized',
            message: apiMessage(
                body,
                'token rejected — it needs Account · Cloudflare Pages · Edit for this account'
            ),
        }
    }

    if (response.status === 404) {
        return {
            ok: false,
            kind: 'not-found',
            message: apiMessage(
                body,
                `no Pages project "${config.project}" in account ${config.accountId}`
            ),
        }
    }

    if (!response.ok || body?.result === undefined) {
        return {
            ok: false,
            kind: 'unreachable',
            message: apiMessage(body, `Cloudflare API returned HTTP ${response.status}`),
        }
    }

    const result = body.result
    const latestDeploymentUrl =
        result.canonical_deployment?.url ?? result.latest_deployment?.url ?? null
    return {
        ok: true,
        project: {
            name: result.name ?? config.project,
            subdomain: result.subdomain ?? `${config.project}.pages.dev`,
            domains: result.domains ?? [],
            latestDeploymentUrl,
            createdOn: result.created_on ?? null,
        },
    }
}
