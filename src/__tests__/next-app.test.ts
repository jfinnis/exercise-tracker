import type { Database } from 'bun:sqlite'
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runNextApp } from '../cli.ts'
import { initSchema, openDatabase } from '../db.ts'
import { type DeployOutcome, type PublishConfig, SNAPSHOT_FILENAME } from '../publish.ts'
import type { Snapshot } from '../snapshot.ts'

function freshDb(): Database {
    const db = openDatabase(':memory:')
    initSchema(db)
    return db
}

function seedSession(
    db: Database,
    date: string,
    { week = null, routine = null }: { week?: number | null; routine?: string | null } = {}
): number {
    return Number(
        db
            .query('INSERT INTO sessions (date, week, routine) VALUES (?1, ?2, ?3)')
            .run(date, week, routine).lastInsertRowid
    )
}

function seedSet(db: Database, sessionId: number, name: string, weight: number): void {
    const existing = db.query('SELECT id FROM exercises WHERE name = ?1').get(name) as {
        id: number
    } | null
    const exerciseId =
        existing?.id ??
        Number(db.query('INSERT INTO exercises (name) VALUES (?1)').run(name).lastInsertRowid)
    db.query(
        'INSERT INTO sets (session_id, exercise_id, position, weight, is_bodyweight, reps) VALUES (?1, ?2, 1, ?3, 0, 10)'
    ).run(sessionId, exerciseId, weight)
}

const OK_BUILD = () => ({ ok: true, output: '' })

const ENV = {
    CLOUDFLARE_API_TOKEN: 'token',
    CLOUDFLARE_ACCOUNT_ID: 'account',
    PAGES_PROJECT: 'w-7f3k9q',
}

const tempDirs: string[] = []
function tempDist(): string {
    const dir = mkdtempSync(join(tmpdir(), 'exercise-next-app-'))
    tempDirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function readSnapshot(distDir: string): Snapshot {
    return JSON.parse(readFileSync(join(distDir, SNAPSHOT_FILENAME), 'utf8')) as Snapshot
}

/** A labeled Arms D session means the derived next workout is Legs B. */
function seededDb(): Database {
    const db = freshDb()
    const session = seedSession(db, '2026-11-18', { week: 6, routine: 'Arms D' })
    seedSet(db, session, 'DB Incline Curl', 35)
    return db
}

function deployStub(outcome: Partial<DeployOutcome> = {}) {
    const calls: { config: PublishConfig; distDir: string }[] = []
    const deploy = (config: PublishConfig, distDir: string): DeployOutcome => {
        calls.push({ config, distDir })
        return {
            ok: true,
            url: 'https://w-7f3k9q.pages.dev',
            output: 'Deployed to https://w-7f3k9q.pages.dev\n',
            ...outcome,
        }
    }
    return Object.assign(deploy, { calls })
}

describe('runNextApp', () => {
    test('writes the snapshot and deploys it', () => {
        const distDir = tempDist()
        const deploy = deployStub()
        const code = runNextApp(seededDb(), [], {
            env: ENV,
            distDir,
            build: OK_BUILD,
            deploy,
            now: () => new Date('2026-11-19T09:00:00.000Z'),
        })

        expect(code).toBe(0)
        const snapshot = readSnapshot(distDir)
        expect(snapshot.generatedAt).toBe('2026-11-19T09:00:00.000Z')
        expect(snapshot.derived.routine).toBe('Legs B')
        expect(snapshot.derived.week).toBe(6)
        expect(snapshot.derived.period).toBe('C')
        expect(snapshot.anchors['db incline curl']?.sets).toEqual(['35x10'])

        expect(deploy.calls).toHaveLength(1)
        expect(deploy.calls[0]?.config.project).toBe('w-7f3k9q')
        expect(deploy.calls[0]?.distDir).toBe(distDir)
    })

    test('announces the build and upload steps before each one runs', () => {
        const distDir = tempDist()
        const out: string[] = []
        const stdoutWrite = process.stdout.write.bind(process.stdout)
        process.stdout.write = ((chunk: Uint8Array | string) => {
            out.push(chunk.toString())
            return true
        }) as typeof process.stdout.write
        try {
            const seenAtBuild: string[] = []
            const seenAtDeploy: string[] = []
            const code = runNextApp(seededDb(), [], {
                env: ENV,
                distDir,
                build: () => {
                    seenAtBuild.push(out.join(''))
                    return { ok: true, output: '' }
                },
                deploy: () => {
                    seenAtDeploy.push(out.join(''))
                    return { ok: true, url: 'https://w-7f3k9q.pages.dev', output: '' }
                },
            })

            expect(code).toBe(0)
            expect(seenAtBuild[0]).toContain('Building the app')
            expect(seenAtDeploy[0]).toContain('Uploading to Cloudflare Pages')
        } finally {
            process.stdout.write = stdoutWrite
        }
    })

    test('honours the same overrides as next, including --routine with --week', () => {
        const distDir = tempDist()
        const deploy = deployStub()
        const code = runNextApp(seededDb(), ['--routine', 'legs a', '--week', '5'], {
            env: ENV,
            distDir,
            build: OK_BUILD,
            deploy,
        })
        expect(code).toBe(0)
        const snapshot = readSnapshot(distDir)
        expect(snapshot.derived).toMatchObject({
            routine: 'Legs A',
            week: 5,
            period: 'C',
            origin: 'forced',
        })
    })

    test('leaves the snapshot on disk when Cloudflare env is missing, and does not deploy', () => {
        const distDir = tempDist()
        const deploy = deployStub()
        const code = runNextApp(seededDb(), [], {
            env: {},
            distDir,
            build: OK_BUILD,
            deploy,
            now: () => new Date('2026-11-19T09:00:00.000Z'),
        })
        expect(code).toBe(1)
        expect(readSnapshot(distDir).derived.routine).toBe('Legs B')
        expect(deploy.calls).toHaveLength(0)
    })

    test('publishes nothing when the position cannot be derived', () => {
        const distDir = tempDist()
        const deploy = deployStub()
        const code = runNextApp(freshDb(), [], { env: ENV, distDir, deploy })
        expect(code).toBe(1)
        expect(deploy.calls).toHaveLength(0)
        expect(() => readFileSync(join(distDir, SNAPSHOT_FILENAME))).toThrow()
    })

    test('--no-deploy writes the snapshot and skips the upload entirely', () => {
        const distDir = tempDist()
        const deploy = deployStub()
        const code = runNextApp(seededDb(), [], {
            env: {},
            distDir,
            build: OK_BUILD,
            deploy,
            skipDeploy: true,
        })
        expect(code).toBe(0)
        expect(readSnapshot(distDir).derived.routine).toBe('Legs B')
        expect(deploy.calls).toHaveLength(0)
    })

    test('a failing build writes nothing and does not deploy', () => {
        const distDir = tempDist()
        const deploy = deployStub()
        const code = runNextApp(seededDb(), [], {
            env: ENV,
            distDir,
            build: () => ({ ok: false, output: 'boom', error: 'vite exited 1' }),
            deploy,
        })
        expect(code).toBe(1)
        expect(deploy.calls).toHaveLength(0)
        expect(() => readFileSync(join(distDir, SNAPSHOT_FILENAME))).toThrow()
    })

    test('reports a failed deploy as a failure', () => {
        const distDir = tempDist()
        const deploy = deployStub({ ok: false, url: null, error: 'wrangler exited 1' })
        const code = runNextApp(seededDb(), [], { env: ENV, distDir, build: OK_BUILD, deploy })
        expect(code).toBe(1)
    })

    test('rejects a stray flag instead of publishing something unintended', () => {
        const distDir = tempDist()
        const deploy = deployStub()
        const code = runNextApp(seededDb(), ['--app'], { env: ENV, distDir, deploy })
        expect(code).toBe(1)
        expect(deploy.calls).toHaveLength(0)
    })
})
