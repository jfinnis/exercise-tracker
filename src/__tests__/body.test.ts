import { describe, expect, test } from 'bun:test'
import {
    formatHeight,
    formatProfile,
    formatProfiles,
    formatRecordedWaist,
    formatRfm,
    formatWaistHistory,
    formatWaistReminder,
    parseHeight,
    parseProfileArgs,
    parseWaistArgs,
    recordProfile,
    recordWaist,
    resolveProfile,
    rfmPercent,
    WAIST_REMINDER_DAYS,
    waistReminder,
} from '../body.ts'
import {
    initSchema,
    listProfiles,
    listWaistMeasurements,
    openDatabase,
    saveProfile,
    saveWaistMeasurement,
} from '../db.ts'

const TODAY = '2026-10-27'

function freshDb() {
    const db = openDatabase(':memory:')
    initSchema(db)
    return db
}

const MALE = { id: 1, name: 'default', heightIn: 75, sex: 'male' } as const

describe('parseHeight', () => {
    test('accepts feet/inches and total inches', () => {
        expect(parseHeight(`6'3`)).toEqual({ heightIn: 75 })
        expect(parseHeight(`6'3"`)).toEqual({ heightIn: 75 })
        expect(parseHeight(` 6' 3" `)).toEqual({ heightIn: 75 })
        expect(parseHeight('6ft3').error).toContain('not a height')
        expect(parseHeight('75')).toEqual({ heightIn: 75 })
        expect(parseHeight('75.5')).toEqual({ heightIn: 75.5 })
    })

    test('rejects inches of 12 or more and implausible values', () => {
        expect(parseHeight(`6'12`)?.error).toContain('less than 12')
        expect(parseHeight('12')?.error).toContain('plausible range')
        expect(parseHeight('100')?.error).toContain('plausible range')
        expect(parseHeight('tall').error).toContain('not a height')
    })

    test('formats feet and inches', () => {
        expect(formatHeight(75)).toBe(`6'3"`)
        expect(formatHeight(75.5)).toBe(`6'3.5"`)
        expect(formatHeight(72)).toBe(`6'0"`)
        expect(formatHeight(71.999)).toBe(`6'0"`)
    })
})

describe('parseProfileArgs', () => {
    test('no arguments means show profile', () => {
        expect(parseProfileArgs([])).toEqual({
            name: undefined,
            heightIn: undefined,
            sex: undefined,
        })
    })

    test('sets height and sex, with an optional name', () => {
        expect(parseProfileArgs(['--height', `6'3`, '--sex', 'male'])).toEqual({
            name: undefined,
            heightIn: 75,
            sex: 'male',
        })
        expect(parseProfileArgs(['--name', 'alex', '--sex', 'female', '--height', '65'])).toEqual({
            name: 'alex',
            heightIn: 65,
            sex: 'female',
        })
    })

    test('rejects partial or invalid profile flags', () => {
        expect(parseProfileArgs(['--height', '75']).error).toContain('both --height and --sex')
        expect(parseProfileArgs(['--sex', 'male']).error).toContain('both --height and --sex')
        expect(parseProfileArgs(['--height', '75', '--sex', 'other']).error).toContain(
            'male or female'
        )
        expect(parseProfileArgs(['--nope']).error).toContain('unknown option')
        expect(parseProfileArgs(['--name']).error).toContain('requires a value')
        expect(parseProfileArgs(['something']).error).toContain('unexpected argument')
    })
})

describe('parseWaistArgs', () => {
    test('no arguments means history', () => {
        expect(parseWaistArgs([], TODAY)).toEqual({
            waistIn: undefined,
            date: undefined,
            all: false,
            profile: undefined,
        })
    })

    test('a lone number records for today', () => {
        expect(parseWaistArgs(['38'], TODAY)).toEqual({
            waistIn: 38,
            date: undefined,
            all: false,
            profile: undefined,
        })
    })

    test('accepts decimals, --date, --profile, and --all in any order', () => {
        expect(
            parseWaistArgs(['38.5', '--profile', 'alex', '--date', '2026-10-20'], TODAY)
        ).toEqual({
            waistIn: 38.5,
            date: '2026-10-20',
            all: false,
            profile: 'alex',
        })
        expect(parseWaistArgs(['--all'], TODAY)).toEqual({
            waistIn: undefined,
            date: undefined,
            all: true,
            profile: undefined,
        })
    })

    test('rejects future dates, bad dates, and bad option pairings', () => {
        expect(parseWaistArgs(['38', '--date', '2026-10-28'], TODAY).error).toContain(
            'cannot be in the future'
        )
        expect(parseWaistArgs(['38', '--date', '10/20/2026'], TODAY).error).toContain('YYYY-MM-DD')
        expect(parseWaistArgs(['38', '--date'], TODAY).error).toContain('requires')
        expect(parseWaistArgs(['--date', '2026-10-20'], TODAY).error).toContain(
            'only makes sense when recording'
        )
        expect(parseWaistArgs(['38', '--all'], TODAY).error).toContain('only applies to history')
        expect(parseWaistArgs(['38', '--profile'], TODAY).error).toContain('requires a name')
    })

    test('rejects malformed and implausible values', () => {
        expect(parseWaistArgs(['wide'], TODAY).error).toContain('number of inches')
        expect(parseWaistArgs(['10'], TODAY).error).toContain('plausible range')
        expect(parseWaistArgs(['101'], TODAY).error).toContain('plausible range')
        expect(parseWaistArgs(['38', '40'], TODAY).error).toContain('extra waist measurement')
        expect(parseWaistArgs(['--nope'], TODAY).error).toContain('unknown option')
    })
})

describe('profiles and RFM', () => {
    test('saves, updates by name, and keeps multiple profiles separate', () => {
        const db = freshDb()

        recordProfile(db, undefined, 75, 'male')
        expect(listProfiles(db)).toEqual([MALE])

        recordProfile(db, undefined, 76, 'female')
        expect(listProfiles(db)).toEqual([{ ...MALE, heightIn: 76, sex: 'female' }])

        recordProfile(db, 'alex', 65, 'female')
        expect(listProfiles(db).map(profile => profile.name)).toEqual(['default', 'alex'])

        db.close()
    })

    test('resolves the sole profile or a named one, and refuses ambiguity', () => {
        const db = freshDb()
        const none = resolveProfile(db)
        expect('error' in none && none.error).toContain('no body profile')

        saveProfile(db, 'default', 75, 'male')
        expect(resolveProfile(db)).toEqual({ profile: MALE })
        expect(resolveProfile(db, 'Default')).toEqual({ profile: MALE })
        const missing = resolveProfile(db, 'alex')
        expect('error' in missing && missing.error).toContain('no profile named')

        saveProfile(db, 'alex', 65, 'female')
        const ambiguous = resolveProfile(db)
        expect('error' in ambiguous && ambiguous.error).toContain('multiple profiles')
        expect(resolveProfile(db, 'alex')).toMatchObject({
            profile: { name: 'alex', heightIn: 65, sex: 'female' },
        })
        db.close()
    })

    test('computes and formats RFM for each sex', () => {
        expect(rfmPercent(MALE, 38)).toBeCloseTo(64 - 20 * (75 / 38), 10)
        expect(formatRfm(rfmPercent(MALE, 38))).toBe('24.5%')
        expect(rfmPercent({ heightIn: 65, sex: 'female' }, 30)).toBeCloseTo(76 - 20 * (65 / 30), 10)
        expect(formatRfm(rfmPercent({ heightIn: 65, sex: 'female' }, 30))).toBe('32.7%')
    })

    test('formats profiles', () => {
        expect(formatProfile(MALE)).toBe(`default: 6'3" (75 in), male`)
        expect(formatProfiles([])).toContain('No body profiles stored yet.')
        expect(formatProfiles([MALE])).toBe(formatProfile(MALE))
    })
})

describe('recordWaist', () => {
    test('finds previous and four-weeks-ago references for the same profile only', () => {
        const db = freshDb()
        const male = recordProfile(db, undefined, 75, 'male')
        const alex = recordProfile(db, 'alex', 65, 'female')
        saveWaistMeasurement(db, male.id, '2026-09-29', 40)
        saveWaistMeasurement(db, male.id, '2026-10-20', 39)
        saveWaistMeasurement(db, alex.id, '2026-10-26', 30)

        const result = recordWaist(db, male, '2026-10-27', 38)

        expect(result.entry).toMatchObject({ date: '2026-10-27', waistIn: 38 })
        expect(result.previous).toMatchObject({ date: '2026-10-20', waistIn: 39 })
        expect(result.monthAgo).toMatchObject({ date: '2026-09-29', waistIn: 40 })
        expect(listWaistMeasurements(db, male.id)).toHaveLength(3)
        expect(listWaistMeasurements(db, alex.id)).toHaveLength(1)
        db.close()
    })

    test('the first measurement has no comparison points', () => {
        const db = freshDb()
        const profile = recordProfile(db, undefined, 75, 'male')
        const result = recordWaist(db, profile, '2026-10-27', 38)
        expect(result.previous).toBeNull()
        expect(result.monthAgo).toBeNull()
        db.close()
    })

    test('same-date rows chain by insertion and backfilled rows compare chronologically', () => {
        const db = freshDb()
        const profile = recordProfile(db, undefined, 75, 'male')
        const first = recordWaist(db, profile, '2026-10-27', 38)
        const second = recordWaist(db, profile, '2026-10-27', 38.5)
        expect(second.previous?.id).toBe(first.entry.id)
        expect(second.previous?.waistIn).toBe(38)

        const backfill = recordWaist(db, profile, '2026-10-25', 39)
        // 2026-10-25 is before both 10-27 rows, so only earlier rows count as "previous".
        expect(backfill.previous).toBeNull()
        db.close()
    })
})

describe('formatRecordedWaist', () => {
    test('prints waist, derived RFM, and both comparison points', () => {
        const db = freshDb()
        const profile = recordProfile(db, undefined, 75, 'male')
        saveWaistMeasurement(db, profile.id, '2026-09-29', 40)
        saveWaistMeasurement(db, profile.id, '2026-10-20', 39)
        const result = recordWaist(db, profile, '2026-10-27', 38)

        expect(formatRecordedWaist(result)).toBe(
            [
                'Recorded 38.0 in waist for 2026-10-27.',
                `RFM body fat: 24.5% (male, 6'3").`,
                'Previous: 39.0 in on 2026-10-20  (-1.0 in)',
                '4 weeks ago: 40.0 in on 2026-09-29  (-2.0 in)',
            ].join('\n')
        )
        db.close()
    })

    test('the first measurement says so instead of inventing a delta', () => {
        const db = freshDb()
        const profile = recordProfile(db, undefined, 75, 'male')
        const result = recordWaist(db, profile, '2026-10-27', 38)
        expect(formatRecordedWaist(result)).toBe(
            [
                'Recorded 38.0 in waist for 2026-10-27.',
                `RFM body fat: 24.5% (male, 6'3").`,
                'Previous: none (first waist measurement).',
            ].join('\n')
        )
        db.close()
    })

    test('omits the four-weeks line when it would repeat the previous one', () => {
        const db = freshDb()
        const profile = recordProfile(db, undefined, 75, 'male')
        saveWaistMeasurement(db, profile.id, '2026-09-15', 38)
        const result = recordWaist(db, profile, '2026-10-27', 38)

        expect(formatRecordedWaist(result)).toBe(
            [
                'Recorded 38.0 in waist for 2026-10-27.',
                `RFM body fat: 24.5% (male, 6'3").`,
                'Previous: 38.0 in on 2026-09-15  (no change)',
            ].join('\n')
        )
        db.close()
    })
})

describe('formatWaistHistory', () => {
    test('empty history points at the recording command', () => {
        expect(formatWaistHistory([], MALE, 12)).toBe(
            ['No waist measurements recorded yet.', 'Record one with: bun run waist <inches>'].join(
                '\n'
            )
        )
    })

    test('a single measurement shows waist, RFM, and a count', () => {
        expect(
            formatWaistHistory([{ id: 1, profileId: 1, date: '2026-10-27', waistIn: 38 }], MALE, 12)
        ).toBe(['2026-10-27  38.0 in  RFM 24.5%', '', '1 waist measurement recorded.'].join('\n'))
    })

    test('shows deltas between consecutive readings and an overall summary', () => {
        const entries = [
            { id: 1, profileId: 1, date: '2026-10-20', waistIn: 39 },
            { id: 2, profileId: 1, date: '2026-10-27', waistIn: 38 },
        ]
        expect(formatWaistHistory(entries, MALE, 12)).toBe(
            [
                '2026-10-20  39.0 in  RFM 25.5%',
                '2026-10-27  38.0 in  RFM 24.5%  (-1.0 in)',
                '',
                '2 waist measurements · overall -1.0 in since 2026-10-20',
            ].join('\n')
        )
    })

    test('says no overall change when endpoints match and trims with --all off', () => {
        const entries = Array.from({ length: 13 }, (_, i) => ({
            id: i + 1,
            profileId: 1,
            date: `2026-10-${String(i + 1).padStart(2, '0')}`,
            waistIn: 40 - (i % 2),
        }))
        const lines = formatWaistHistory(entries, MALE, 12).split('\n')
        expect(lines[0]).toContain('2026-10-02')
        expect(lines[12]).toBe('')
        expect(lines[13]).toBe(
            'Showing the last 12 of 13 waist measurements (--all shows everything).'
        )
        expect(lines[14]).toBe('13 waist measurements · no overall change since 2026-10-01')
        expect(formatWaistHistory(entries, MALE, null)).not.toContain('Showing the last')
    })
})

describe('waistReminder', () => {
    const profile = { id: 1, name: 'default', heightIn: 75, sex: 'male' } as const

    function withWaist(date: string) {
        const db = freshDb()
        const stored = saveProfile(db, profile.name, profile.heightIn, profile.sex)
        saveWaistMeasurement(db, stored.id, date, 44)
        return db
    }

    test('is due when no waist measurement has ever been recorded', () => {
        const db = freshDb()
        const due = waistReminder(db, '2026-12-22')
        expect(due).toEqual({ last: null, daysSince: null })
        if (due === null) throw new Error('expected a reminder')
        expect(formatWaistReminder(due)).toContain('none on record yet')
        expect(formatWaistReminder(due)).toContain('bun run waist')
    })

    test('is not due while the last measurement is younger than the window', () => {
        const db = withWaist('2026-12-17')
        expect(waistReminder(db, '2026-12-22')).toBeNull()
    })

    test('is due exactly when the window is reached', () => {
        expect(WAIST_REMINDER_DAYS).toBe(6)
        const db = withWaist('2026-12-16')
        expect(waistReminder(db, '2026-12-22')).toMatchObject({ daysSince: 6 })
        const db5 = withWaist('2026-12-17')
        expect(waistReminder(db5, '2026-12-22')).toBeNull()
    })

    test('formats the date and age of the last measurement', () => {
        const db = withWaist('2026-12-15')
        const due = waistReminder(db, '2026-12-22')
        if (due === null) throw new Error('expected a reminder')
        expect(formatWaistReminder(due)).toBe(
            'Waist measurement due: last one 2026-12-15 (7 days ago). Record one with: bun run waist <inches>'
        )
    })

    test('singularises a one-day-old measurement (formatter edge)', () => {
        expect(
            formatWaistReminder({
                last: { id: 1, profileId: 1, date: '2026-12-21', waistIn: 44 },
                daysSince: 1,
            })
        ).toContain('(1 day ago)')
    })

    test('a measurement older than the window stays due until a new one lands', () => {
        const db = withWaist('2026-12-01')
        expect(waistReminder(db, '2026-12-22')?.daysSince).toBe(21)
    })

    test('uses the most recent measurement regardless of profile', () => {
        const db = freshDb()
        const first = saveProfile(db, 'default', 75, 'male')
        const second = saveProfile(db, 'other', 70, 'female')
        saveWaistMeasurement(db, second.id, '2026-12-20', 34)
        saveWaistMeasurement(db, first.id, '2026-12-10', 44)
        expect(waistReminder(db, '2026-12-22')).toBeNull()
        expect(waistReminder(db, '2026-12-26')).toMatchObject({ daysSince: 6 })
    })
})
