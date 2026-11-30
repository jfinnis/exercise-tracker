import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
    version: string
}

/**
 * In `app:dev`, serve the snapshot `next --app` last wrote to `app/dist` (or a
 * hand-written fixture there) so the shell can be developed without running a
 * full build. A missing file falls through to Vite, which 404s — the same
 * "run next --app" screen the deployed app shows.
 */
function devSnapshot(): Plugin {
    return {
        name: 'dev-snapshot',
        apply: 'serve',
        configureServer(server) {
            server.middlewares.use('/snapshot.json', (_request, response) => {
                const file = join(import.meta.dirname, 'dist', 'snapshot.json')
                if (!existsSync(file)) {
                    response.statusCode = 404
                    response.setHeader('Content-Type', 'application/json')
                    response.end('{"error":"no snapshot — run bun run app:snapshot"}')
                    return
                }
                response.setHeader('Content-Type', 'application/json')
                response.setHeader('Cache-Control', 'no-store')
                response.end(readFileSync(file))
            })
        },
    }
}

/**
 * The Guided session PWA (ADR-0013): a static, framework-free app that reads
 * `snapshot.json` published by `next --app` and writes a capture email at the
 * end. Relative base so the same build works at a Pages project root and from a
 * subpath; `public/` carries the manifest, icons and service worker verbatim.
 */
export default defineConfig({
    root: import.meta.dirname,
    base: './',
    plugins: [devSnapshot()],
    define: {
        __APP_VERSION__: JSON.stringify(pkg.version),
    },
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        target: 'es2022',
    },
})
