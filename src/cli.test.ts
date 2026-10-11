import { describe, expect, test } from 'bun:test'
import { run } from './cli.ts'
import { usage } from './usage.ts'

describe('cli', () => {
    test('usage mentions the ingest command', () => {
        expect(usage()).toContain('ingest')
    })

    test('no command exits 0 (prints usage)', () => {
        expect(run([])).toBe(0)
    })

    test('help exits 0', () => {
        expect(run(['help'])).toBe(0)
    })

    test('ingest stub exits 0', () => {
        expect(run(['ingest'])).toBe(0)
    })

    test('unknown command exits 1', () => {
        expect(run(['nope'])).toBe(1)
    })
})
