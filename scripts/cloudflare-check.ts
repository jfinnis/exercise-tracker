/**
 * Verify the Cloudflare credentials and Pages project the Guided session app
 * deploys to (ADR-0013). Read-only except with `--create`, which creates the
 * project itself. Run: bun run cf:check [--create]
 *
 * Bun auto-loads `.env`, so the same three keys `next --app` reads are used:
 * CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, PAGES_PROJECT.
 */
import { checkPagesProject } from '../src/cloudflare.ts'
import { createPagesProject, publishConfigFromEnv, PUBLISH_ENV_KEYS } from '../src/publish.ts'

async function main() {
    const env: Record<string, string | undefined> = {
        CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN,
        CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
        PAGES_PROJECT: process.env.PAGES_PROJECT,
    }
    const config = publishConfigFromEnv(env)
    if (config.error !== undefined) {
        process.stderr.write(`Cloudflare check: ${config.error}\n\n`)
        process.stderr.write(`Add these to .env (gitignored):\n  ${PUBLISH_ENV_KEYS.join('\n  ')}\n`)
        process.stderr.write('\nSee "Cloudflare setup" in README.md for where each value comes from.\n')
        process.exit(1)
    }

    const shouldCreate = process.argv.includes('--create')
    let check = await checkPagesProject(config.config)

    if (!check.ok && check.kind === 'not-found' && shouldCreate) {
        process.stdout.write(`No project "${config.config.project}" — creating it...\n`)
        const created = createPagesProject(config.config)
        if (!created.ok) {
            process.stderr.write(`Project creation failed: ${created.error ?? 'unknown error'}\n`)
            if (created.output.trim() !== '') process.stderr.write(`${created.output.trim()}\n`)
            process.exit(1)
        }
        check = await checkPagesProject(config.config)
    }

    if (!check.ok) {
        process.stderr.write(`Cloudflare check failed: ${check.message}\n`)
        if (check.kind === 'not-found') {
            process.stderr.write(
                `Re-run \`bun run cf:check --create\` to create "${config.config.project}".\n`
            )
        }
        if (check.kind === 'unauthorized') {
            process.stderr.write(
                'Create a token with permission Account → Cloudflare Pages → Edit, scoped to this account.\n'
            )
        }
        process.exit(1)
    }

    const { project } = check
    process.stdout.write(`✓ Token and account valid; project "${project.name}" exists.\n`)
    process.stdout.write(`  URL: https://${project.subdomain}\n`)
    if (project.latestDeploymentUrl !== null) {
        process.stdout.write(`  Latest deployment: ${project.latestDeploymentUrl}\n`)
    } else {
        process.stdout.write('  No deployment yet — run `bun run src/cli.ts next --app`.\n')
    }
    process.stdout.write('\nFree plan is enough: static Pages requests and bandwidth are unmetered.\n')
}

main().catch(error => {
    process.stderr.write(
        `Cloudflare check failed: ${error instanceof Error ? error.message : String(error)}\n`
    )
    process.exit(1)
})
