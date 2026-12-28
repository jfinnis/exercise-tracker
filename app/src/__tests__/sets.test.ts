import { describe, expect, test } from 'bun:test'
import {
    formatDuration,
    formatJogDuration,
    formatJogPace,
    formatJogToken,
    formatLastJog,
    formatSetToken,
    parseJogInputs,
    parseJogToken,
    parseSetToken,
} from '../sets.ts'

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

describe('jog formatting and parsing', () => {
    test('formatJogDuration stays in MM:SS even past an hour to match the Jog grammar', () => {
        expect(formatJogDuration(0)).toBe('0:00')
        expect(formatJogDuration(1664)).toBe('27:44')
        expect(formatJogDuration(3930)).toBe('65:30')
    })

    test('formatJogToken and parseJogToken round-trip the capture grammar', () => {
        expect(formatJogToken({ distanceMi: 3.1, durationS: 1664 })).toBe('3.1m in 27:44')
        expect(formatJogToken({ distanceMi: null, durationS: 1500 })).toBe('25:00')
        expect(parseJogToken('3.1m in 27:44')).toEqual({ distanceMi: 3.1, durationS: 1664 })
        expect(parseJogToken(' 2m in 15:05 ')).toEqual({ distanceMi: 2, durationS: 905 })
        expect(parseJogToken('25:00')).toBeNull()
        expect(parseJogToken('3.1m in 27:99')).toBeNull()
    })

    test('parseJogInputs requires both positive distance and valid MM:SS time', () => {
        expect(parseJogInputs('3.10', '27', '44')).toEqual({ distanceMi: 3.1, durationS: 1664 })
        expect(parseJogInputs('2.5', '25', '')).toEqual({ distanceMi: 2.5, durationS: 1500 })
        expect(parseJogInputs('.75', '', '45')).toEqual({ distanceMi: 0.75, durationS: 45 })
        expect(parseJogInputs('6', '65', '00')).toEqual({ distanceMi: 6, durationS: 3900 })

        expect(parseJogInputs('', '27', '44')).toBeNull()
        expect(parseJogInputs('0', '27', '44')).toBeNull()
        expect(parseJogInputs('3.1', '', '')).toBeNull()
        expect(parseJogInputs('3.1', '0', '00')).toBeNull()
        expect(parseJogInputs('3.1', '27', '60')).toBeNull()
        expect(parseJogInputs('3.1', '27.5', '00')).toBeNull()
        expect(parseJogInputs('-3', '27', '00')).toBeNull()
    })

    test('formatJogPace and formatLastJog compute speed and mile pace', () => {
        expect(formatJogPace(3.1, 1664)).toBe('6.7 mph · 8:57 /mi')
        expect(formatJogPace(null, 1664)).toBeNull()
        expect(formatJogPace(3.1, 0)).toBeNull()
        expect(formatLastJog({ distanceMi: 3.1, durationS: 1664 })).toBe('3.1m in 27:44 (6.7 mph)')
        expect(formatLastJog({ distanceMi: null, durationS: 1500 })).toBe('25:00')
    })
})
