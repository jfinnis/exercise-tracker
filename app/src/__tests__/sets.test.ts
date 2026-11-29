import { describe, expect, test } from 'bun:test'
import { formatDuration, formatSetToken, parseSetToken } from '../sets.ts'

describe('parseSetToken', () => {
    test('weighted: WxR, and W means a single rep', () => {
        expect(parseSetToken('135x10', 'weighted')).toEqual({ weight: 135, reps: 10 })
        expect(parseSetToken('135.5x8', 'weighted')).toEqual({ weight: 135.5, reps: 8 })
        expect(parseSetToken('225', 'weighted')).toEqual({ weight: 225, reps: 1 })
        expect(parseSetToken(' 50x10 ', 'weighted')).toEqual({ weight: 50, reps: 10 })
    })

    test('bodyweight: bw and bwxN', () => {
        expect(parseSetToken('bw', 'bodyweight')).toEqual({ weight: null, reps: 1 })
        expect(parseSetToken('bwx12', 'bodyweight')).toEqual({ weight: null, reps: 12 })
        expect(parseSetToken('BWX9', 'bodyweight')).toEqual({ weight: null, reps: 9 })
    })

    test('a bodyweight token inside a weighted exercise still parses as bodyweight', () => {
        expect(parseSetToken('bwx8', 'weighted')).toEqual({ weight: null, reps: 8 })
    })

    test('holds: bare seconds are the weight column', () => {
        expect(parseSetToken('60', 'hold')).toEqual({ weight: 60, reps: 1 })
    })

    test('rejects junk', () => {
        expect(parseSetToken('', 'weighted')).toBeNull()
        expect(parseSetToken('abc', 'weighted')).toBeNull()
        expect(parseSetToken('135x0', 'weighted')).toBeNull()
        expect(parseSetToken('bwx', 'bodyweight')).toBeNull()
    })
})

describe('formatSetToken', () => {
    test('round-trips the capture grammar', () => {
        expect(formatSetToken({ weight: 135, isBodyweight: false, isHold: false, reps: 10 })).toBe(
            '135x10'
        )
        expect(formatSetToken({ weight: null, isBodyweight: true, isHold: false, reps: 8 })).toBe(
            'bwx8'
        )
        expect(formatSetToken({ weight: null, isBodyweight: true, isHold: false, reps: 1 })).toBe(
            'bw'
        )
        expect(formatSetToken({ weight: 60, isBodyweight: false, isHold: true, reps: 1 })).toBe(
            '60'
        )
    })
})

describe('formatDuration', () => {
    test('MM:SS under an hour, H:MM:SS past it', () => {
        expect(formatDuration(0)).toBe('00:00')
        expect(formatDuration(59)).toBe('00:59')
        expect(formatDuration(3090)).toBe('51:30')
        expect(formatDuration(3600)).toBe('1:00:00')
        expect(formatDuration(3900)).toBe('1:05:00')
    })

    test('never formats negative time', () => {
        expect(formatDuration(-5)).toBe('00:00')
    })
})
