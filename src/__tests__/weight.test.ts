import { describe, expect, test } from 'bun:test'
import { initSchema, openDatabase, saveWeighIn } from '../db.ts'
import { formatHistory, formatRecorded, parseWeightArgs, recordWeight } from '../weight.ts'

const TODAY = '2026-10-27'

function freshDb() {
    const db = openDatabase(':memory:')
    initSchema(db)
    return db
}

describe('parseWeightArgs', () => {
    test('no arguments means history', () => {
        expect(parseWeightArgs([], TODAY)).toEqual({
            weightLb: undefined,
            date: undefined,
            all: false,
        })
    })

    test('a lone number records a weight for today', () => {
        expect(parseWeightArgs(['245'], TODAY)).toEqual({
            weightLb: 245,
            date: undefined,
            all: false,
        })
    })

    test('accepts decimals and flags in either order', () => {
        expect(parseWeightArgs(['--date', '2026-10-20', '245.5'], TODAY)).toEqual({
            weightLb: 245.5,
            date: '2026-10-20',
            all: false,
        })
        expect(parseWeightArgs(['245.5', '--date', '2026-10-20'], TODAY)).toEqual({
            weightLb: 245.5,
            date: '2026-10-20',
            all: false,
        })
    })

    test('--all asks for the full history', () => {
        expect(parseWeightArgs(['--all'], TODAY)).toEqual({
            weightLb: undefined,
            date: undefined,
            all: true,
        })
    })

    test('rejects a future date', () => {
        const result = parseWeightArgs(['245', '--date', '2026-10-28'], TODAY)
        expect(result.error).toContain('cannot be in the future')
    })

    test('rejects a date that is not strict YYYY-MM-DD', () => {
        expect(parseWeightArgs(['245', '--date', '10/20/2026'], TODAY).error).toContain(
            'YYYY-MM-DD'
        )
        expect(parseWeightArgs(['245', '--date', '2026-02-30'], TODAY).error).toContain(
            'YYYY-MM-DD'
        )
    })

    test('rejects --date without a value', () => {
        expect(parseWeightArgs(['245', '--date'], TODAY).error).toContain('requires')
    })

    test('rejects a non-numeric weight', () => {
        expect(parseWeightArgs(['heavy'], TODAY).error).toContain('number of pounds')
        expect(parseWeightArgs(['245lb'], TODAY).error).toContain('number of pounds')
    })

    test('rejects implausible values as likely typos', () => {
        expect(parseWeightArgs(['40'], TODAY).error).toContain('plausible range')
        expect(parseWeightArgs(['1001'], TODAY).error).toContain('plausible range')
        expect(parseWeightArgs(['-245'], TODAY).error).toContain('plausible range')
    })

    test('rejects a second weight', () => {
        expect(parseWeightArgs(['245', '250'], TODAY).error).toContain('extra weight')
    })

    test('rejects unknown options', () => {
        expect(parseWeightArgs(['--nope'], TODAY).error).toContain('unknown option')
    })

    test('rejects --date without a weight', () => {
        expect(parseWeightArgs(['--date', '2026-10-20'], TODAY).error).toContain(
            'only makes sense when recording'
        )
    })

    test('rejects --all together with a weight', () => {
        expect(parseWeightArgs(['245', '--all'], TODAY).error).toContain('only applies to history')
    })
})

describe('recordWeight', () => {
    test('finds the previous weigh-in and the one at or before four weeks back', () => {
        const db = freshDb()
        saveWeighIn(db, '2026-09-29', 243.7)
        saveWeighIn(db, '2026-10-20', 247.4)

        const result = recordWeight(db, '2026-10-27', 245.0)

        expect(result.entry).toMatchObject({ date: '2026-10-27', weightLb: 245.0 })
        expect(result.previous).toMatchObject({ date: '2026-10-20', weightLb: 247.4 })
        expect(result.monthAgo).toMatchObject({ date: '2026-09-29', weightLb: 243.7 })
        db.close()
    })

    test('the first weigh-in has no comparison points', () => {
        const db = freshDb()
        const result = recordWeight(db, '2026-10-27', 245.0)
        expect(result.previous).toBeNull()
        expect(result.monthAgo).toBeNull()
        db.close()
    })

    test('keeps several weigh-ins on one date, ordering by insertion', () => {
        const db = freshDb()
        const first = recordWeight(db, '2026-10-27', 245.0)
        const second = recordWeight(db, '2026-10-27', 245.4)

        expect(second.previous?.id).toBe(first.entry.id)
        expect(second.previous?.weightLb).toBe(245.0)
        db.close()
    })

    test('a backfilled weigh-in compares against its chronological neighbours', () => {
        const db = freshDb()
        saveWeighIn(db, '2026-10-10', 243.0)
        saveWeighIn(db, '2026-10-20', 247.4)

        const result = recordWeight(db, '2026-10-15', 245.0)

        expect(result.previous).toMatchObject({ date: '2026-10-10', weightLb: 243.0 })
        db.close()
    })

    test('the previous weigh-in can also be the four-week reference', () => {
        const db = freshDb()
        saveWeighIn(db, '2026-09-15', 247.4)
        const result = recordWeight(db, '2026-10-27', 245.0)
        expect(result.monthAgo?.id).toBe(result.previous?.id)
        db.close()
    })
})

describe('formatRecorded', () => {
    test('prints the weight and both comparisons', () => {
        const db = freshDb()
        saveWeighIn(db, '2026-09-29', 243.7)
        saveWeighIn(db, '2026-10-20', 247.4)
        const result = recordWeight(db, '2026-10-27', 245.0)

        expect(formatRecorded(result)).toBe(
            [
                'Recorded 245.0 lb for 2026-10-27.',
                'Previous: 247.4 lb on 2026-10-20  (-2.4 lb)',
                '4 weeks ago: 243.7 lb on 2026-09-29  (+1.3 lb)',
            ].join('\n')
        )
        db.close()
    })

    test('the first weigh-in says so instead of inventing a delta', () => {
        const db = freshDb()
        const result = recordWeight(db, '2026-10-27', 245.0)
        expect(formatRecorded(result)).toBe(
            ['Recorded 245.0 lb for 2026-10-27.', 'Previous: none (first weigh-in).'].join('\n')
        )
        db.close()
    })

    test('omits the four-weeks line when it would repeat the previous one', () => {
        const db = freshDb()
        saveWeighIn(db, '2026-09-15', 245.0)
        const result = recordWeight(db, '2026-10-27', 245.0)

        expect(formatRecorded(result)).toBe(
            [
                'Recorded 245.0 lb for 2026-10-27.',
                'Previous: 245.0 lb on 2026-09-15  (no change)',
            ].join('\n')
        )
        db.close()
    })
})

describe('formatHistory', () => {
    test('empty history points at the recording command', () => {
        expect(formatHistory([], 12)).toBe(
            ['No weigh-ins recorded yet.', 'Record one with: bun run weight <lbs>'].join('\n')
        )
    })

    test('a single weigh-in is just the entry and a count', () => {
        expect(formatHistory([{ id: 1, date: '2026-10-27', weightLb: 245.0 }], 12)).toBe(
            ['2026-10-27  245.0 lb', '', '1 weigh-in recorded.'].join('\n')
        )
    })

    test('shows deltas between consecutive weigh-ins', () => {
        const entries = [
            { id: 1, date: '2026-10-20', weightLb: 247.4 },
            { id: 2, date: '2026-10-27', weightLb: 245.0 },
        ]
        expect(formatHistory(entries, 12)).toBe(
            [
                '2026-10-20  247.4 lb',
                '2026-10-27  245.0 lb  (-2.4 lb)',
                '',
                '2 weigh-ins · overall -2.4 lb since 2026-10-20',
            ].join('\n')
        )
    })

    test('same-date weigh-ins keep their insertion order', () => {
        const entries = [
            { id: 1, date: '2026-10-27', weightLb: 245.0 },
            { id: 2, date: '2026-10-27', weightLb: 245.4 },
        ]
        expect(formatHistory(entries, 12)).toBe(
            [
                '2026-10-27  245.0 lb',
                '2026-10-27  245.4 lb  (+0.4 lb)',
                '',
                '2 weigh-ins · overall +0.4 lb since 2026-10-27',
            ].join('\n')
        )
    })

    test('says "no overall change" when the endpoints match', () => {
        const entries = [
            { id: 1, date: '2026-09-29', weightLb: 245.0 },
            { id: 2, date: '2026-10-27', weightLb: 245.0 },
        ]
        expect(formatHistory(entries, 12)).toBe(
            [
                '2026-09-29  245.0 lb',
                '2026-10-27  245.0 lb  (no change)',
                '',
                '2 weigh-ins · no overall change since 2026-09-29',
            ].join('\n')
        )
    })

    test('trims to the last N and keeps the delta from the hidden one', () => {
        const entries = Array.from({ length: 13 }, (_, i) => ({
            id: i + 1,
            date: `2026-10-${String(i + 1).padStart(2, '0')}`,
            weightLb: 200 + i,
        }))

        const lines = formatHistory(entries, 12).split('\n')
        expect(lines[0]).toBe('2026-10-02  201.0 lb  (+1.0 lb)')
        expect(lines[11]).toBe('2026-10-13  212.0 lb  (+1.0 lb)')
        expect(lines[12]).toBe('')
        expect(lines[13]).toBe('Showing the last 12 of 13 weigh-ins (--all shows everything).')
        expect(lines[14]).toBe('13 weigh-ins · overall +12.0 lb since 2026-10-01')
    })

    test('--all disables trimming', () => {
        const entries = Array.from({ length: 13 }, (_, i) => ({
            id: i + 1,
            date: `2026-10-${String(i + 1).padStart(2, '0')}`,
            weightLb: 200 + i,
        }))

        const output = formatHistory(entries, null)
        expect(output).not.toContain('Showing the last')
        expect(output.split('\n')[0]).toBe('2026-10-01  200.0 lb')
        expect(output).toContain('13 weigh-ins · overall +12.0 lb since 2026-10-01')
    })
})
