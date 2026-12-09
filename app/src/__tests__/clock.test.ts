import { describe, expect, test } from 'bun:test'
import { type ClockAnchor, resetClock, wholeSecondsSince } from '../clock.ts'

function anchorAt(lastTickAtMs: number): ClockAnchor {
    return { lastTickAtMs }
}

describe('wholeSecondsSince', () => {
    test('no time passed: zero seconds, anchor untouched', () => {
        const anchor = anchorAt(1000)
        expect(wholeSecondsSince(anchor, 1000)).toBe(0)
        expect(anchor.lastTickAtMs).toBe(1000)
    })

    test('sub-second time is carried, not dropped', () => {
        const anchor = anchorAt(1000)
        expect(wholeSecondsSince(anchor, 1999)).toBe(0)
        expect(anchor.lastTickAtMs).toBe(1000)
        expect(wholeSecondsSince(anchor, 2000)).toBe(1)
        expect(anchor.lastTickAtMs).toBe(2000)
    })

    test('a throttled gap comes back as every missed second at once', () => {
        const anchor = anchorAt(1000)
        expect(wholeSecondsSince(anchor, 91_000)).toBe(90)
        expect(anchor.lastTickAtMs).toBe(91_000)
    })

    test('remainders accumulate across calls', () => {
        const anchor = anchorAt(0)
        expect(wholeSecondsSince(anchor, 2400)).toBe(2)
        expect(wholeSecondsSince(anchor, 2800)).toBe(0)
        expect(wholeSecondsSince(anchor, 3000)).toBe(1)
        expect(anchor.lastTickAtMs).toBe(3000)
    })

    test('a backwards clock re-bases instead of stalling', () => {
        const anchor = anchorAt(5000)
        expect(wholeSecondsSince(anchor, 3000)).toBe(0)
        expect(anchor.lastTickAtMs).toBe(3000)
        expect(wholeSecondsSince(anchor, 4000)).toBe(1)
    })
})

describe('resetClock', () => {
    test('moves the anchor and discards the remainder', () => {
        const anchor = anchorAt(1000)
        resetClock(anchor, 1900)
        expect(anchor.lastTickAtMs).toBe(1900)
        expect(wholeSecondsSince(anchor, 2000)).toBe(0)
        expect(wholeSecondsSince(anchor, 2900)).toBe(1)
    })
})
