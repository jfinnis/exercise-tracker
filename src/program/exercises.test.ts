import { describe, expect, test } from 'bun:test'
import { incrementFor, loadKindFor } from './exercises.ts'

describe('loadKindFor', () => {
    test('defaults unknown and ordinary exercises to weighted', () => {
        expect(loadKindFor('BB Squat')).toBe('weighted')
        expect(loadKindFor('DB Row 2A')).toBe('weighted')
        expect(loadKindFor('Something Nobody Has Done')).toBe('weighted')
    })

    test('recognizes bodyweight exercises, case- and whitespace-insensitively', () => {
        expect(loadKindFor('Pushup')).toBe('bodyweight')
        expect(loadKindFor('  pushup ')).toBe('bodyweight')
        expect(loadKindFor('CRUNCHES')).toBe('bodyweight')
        expect(loadKindFor('Leg Raise')).toBe('bodyweight')
        expect(loadKindFor('Donkey Calf Raise')).toBe('bodyweight')
    })

    test('recognizes timed holds', () => {
        expect(loadKindFor('Plank')).toBe('hold')
        expect(loadKindFor(' plank  ')).toBe('hold')
    })

    test('a weighted exercise whose name merely contains a bodyweight word stays weighted', () => {
        expect(loadKindFor('DB Pullover')).toBe('weighted')
        expect(loadKindFor('Pullup')).toBe('bodyweight')
    })
})

describe('incrementFor', () => {
    test('defaults to 5 lb', () => {
        expect(incrementFor('BB Squat')).toBe(5)
        expect(incrementFor('DB Incline Press')).toBe(5)
        expect(incrementFor('Unknown Movement')).toBe(5)
    })

    test('uses the equipment override where the stack does not move in 5s', () => {
        expect(incrementFor('Stand Leg Curl')).toBe(10)
        expect(incrementFor('Tricep Pushdown')).toBe(10)
        expect(incrementFor('WG Pulldown')).toBe(10)
        expect(incrementFor('Seated Low Row')).toBe(15)
        expect(incrementFor('Calf Press')).toBe(15)
        expect(incrementFor('Leg Press')).toBe(15)
    })

    test('matches case- and whitespace-insensitively', () => {
        expect(incrementFor('stand leg curl')).toBe(10)
        expect(incrementFor('  LEG PRESS ')).toBe(15)
    })
})
