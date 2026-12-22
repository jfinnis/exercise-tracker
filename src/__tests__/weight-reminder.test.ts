import { describe, expect, test } from 'bun:test'
import { runWeight } from '../cli.ts'
import { initSchema, openDatabase, saveProfile, saveWaistMeasurement } from '../db.ts'

function freshDb() {
    const db = openDatabase(':memory:')
    initSchema(db)
    return db
}

/** Capture what runWeight prints so the reminder line can be asserted on. */
function captureStdout<T>(fn: () => T): { result: T; output: string } {
    const chunks: string[] = []
    const write = process.stdout.write.bind(process.stdout)
    process.stdout.write = ((chunk: Uint8Array | string) => {
        chunks.push(chunk.toString())
        return true
    }) as typeof process.stdout.write
    try {
        return { result: fn(), output: chunks.join('') }
    } finally {
        process.stdout.write = write
    }
}

const TODAY = '2026-12-22'

function dbWithWaist(date: string) {
    const db = freshDb()
    const profile = saveProfile(db, 'default', 75, 'male')
    saveWaistMeasurement(db, profile.id, date, 44)
    return db
}

describe('runWeight waist reminder', () => {
    test('adds the reminder at the bottom when no waist measurement exists', () => {
        const db = freshDb()
        const { result, output } = captureStdout(() => runWeight(db, ['248'], TODAY))

        expect(result).toBe(0)
        expect(output).toContain('Recorded 248.0 lb for 2026-12-22.')
        expect(output.endsWith('Record one with: bun run waist <inches>\n')).toBe(true)
        expect(output).toContain('Waist measurement due: none on record yet')
    })

    test('reminds when the last waist measurement is six or more days old', () => {
        const db = dbWithWaist('2026-12-15')
        const { output } = captureStdout(() => runWeight(db, ['248'], TODAY))

        expect(output).toContain(
            'Waist measurement due: last one 2026-12-15 (7 days ago). Record one with: bun run waist <inches>'
        )
    })

    test('stays quiet while the last measurement is recent', () => {
        const db = dbWithWaist('2026-12-18')
        const { output } = captureStdout(() => runWeight(db, ['248'], TODAY))

        expect(output).toContain('Recorded 248.0 lb')
        expect(output).not.toContain('Waist measurement due')
    })

    test('the reminder is not part of the history view', () => {
        const db = dbWithWaist('2026-12-01')
        const { output } = captureStdout(() => runWeight(db, [], TODAY))

        expect(output).not.toContain('Waist measurement due')
    })
})
