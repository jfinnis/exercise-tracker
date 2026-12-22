import { describe, expect, test } from 'bun:test'
import {
    daysBetweenIso,
    formatLocalTimestamp,
    isIsoDate,
    localIsoDate,
    shiftIsoDate,
} from '../date.ts'

describe('isIsoDate', () => {
    test('accepts real calendar dates', () => {
        expect(isIsoDate('2026-10-27')).toBe(true)
        expect(isIsoDate('2024-02-29')).toBe(true)
    })

    test('rejects malformed or impossible dates', () => {
        expect(isIsoDate('2026-2-3')).toBe(false)
        expect(isIsoDate('2026-02-30')).toBe(false)
        expect(isIsoDate('2023-02-29')).toBe(false)
        expect(isIsoDate('yesterday')).toBe(false)
        expect(isIsoDate('')).toBe(false)
    })
})

describe('localIsoDate', () => {
    test('uses the local calendar date, not the UTC date', () => {
        // 11pm on the 27th locally; in UTC this instant is already the 28th.
        const localLateEvening = new Date(2026, 9, 27, 23, 0, 0)
        expect(localIsoDate(localLateEvening)).toBe('2026-10-27')
    })

    test('pads single-digit months and days', () => {
        expect(localIsoDate(new Date(2026, 0, 5, 12, 0, 0))).toBe('2026-01-05')
    })
})

describe('shiftIsoDate', () => {
    test('subtracts days across a month boundary', () => {
        expect(shiftIsoDate('2026-10-27', -28)).toBe('2026-09-29')
    })

    test('adds days across a year boundary', () => {
        expect(shiftIsoDate('2026-12-30', 5)).toBe('2027-01-04')
    })

    test('handles leap days', () => {
        expect(shiftIsoDate('2024-03-01', -1)).toBe('2024-02-29')
    })
})

describe('formatLocalTimestamp', () => {
    test('renders an ISO instant on the local clock, not the UTC one', () => {
        const local = new Date(2026, 10, 22, 19, 50, 57)
        expect(formatLocalTimestamp(local.toISOString())).toBe('2026-11-22 19:50')
    })

    test('leaves junk alone', () => {
        expect(formatLocalTimestamp('not a date')).toBe('not a date')
    })
})

describe('daysBetweenIso', () => {
    test('counts whole calendar days forward and backward', () => {
        expect(daysBetweenIso('2026-12-15', '2026-12-15')).toBe(0)
        expect(daysBetweenIso('2026-12-15', '2026-12-21')).toBe(6)
        expect(daysBetweenIso('2026-12-21', '2026-12-15')).toBe(-6)
    })

    test('crosses month and year boundaries', () => {
        expect(daysBetweenIso('2026-12-28', '2027-01-03')).toBe(6)
        expect(daysBetweenIso('2028-02-28', '2028-03-01')).toBe(2)
    })
})
