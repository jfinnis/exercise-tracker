import { describe, expect, test } from 'bun:test'
import {
    decrementFor,
    equipmentFor,
    incrementFor,
    loadKindFor,
    repRangeFor,
    stepWeight,
} from '../exercises.ts'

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
        expect(loadKindFor('Ab Rollout')).toBe('bodyweight')
        expect(loadKindFor('Hanging Leg Raise')).toBe('bodyweight')
    })

    test('recognizes timed holds', () => {
        expect(loadKindFor('Plank')).toBe('hold')
        expect(loadKindFor(' plank  ')).toBe('hold')
        expect(loadKindFor('Side Plank')).toBe('hold')
        expect(loadKindFor(' side plank ')).toBe('hold')
    })

    test('a weighted exercise whose name merely contains a bodyweight word stays weighted', () => {
        expect(loadKindFor('DB Pullover')).toBe('weighted')
        expect(loadKindFor('Pullup')).toBe('bodyweight')
    })
})

describe('repRangeFor', () => {
    test('Calf Press overrides the Period prescription', () => {
        expect(repRangeFor('Calf Press')).toEqual({ min: 30, max: 50 })
        expect(repRangeFor(' calf press ')).toEqual({ min: 30, max: 50 })
    })

    test('ab moves carry their own rep ranges across Periods', () => {
        expect(repRangeFor('Ab Rollout')).toEqual({ min: 5, max: 10 })
        expect(repRangeFor('Hanging Leg Raise')).toEqual({ min: 5, max: 10 })
        expect(repRangeFor('Side Plank')).toBeNull()
    })

    test('everything else follows the Period', () => {
        expect(repRangeFor('BB Squat')).toBeNull()
        expect(repRangeFor('Unknown Movement')).toBeNull()
    })
})

describe('equipmentFor', () => {
    test('defaults to the 5 lb grid with no bounds', () => {
        expect(equipmentFor('BB Squat')).toEqual({ bands: [{ step: 5 }] })
        expect(equipmentFor('DB Incline Press')).toEqual({ bands: [{ step: 5 }] })
        expect(equipmentFor('Unknown Movement')).toEqual({ bands: [{ step: 5 }] })
    })

    test('the cable stack is 5s up to 50 and 10s above, bounded 15–200', () => {
        expect(equipmentFor('Cable Curl')).toEqual({
            min: 15,
            max: 200,
            bands: [{ upTo: 50, step: 5 }, { step: 10 }],
        })
        expect(equipmentFor('Tricep Pushdown')).toEqual(equipmentFor('Cable Curl'))
        expect(equipmentFor('Stand Leg Curl')).toEqual(equipmentFor('Cable Curl'))
        // A cable bar, not a barbell, despite the recorded name.
        expect(equipmentFor('BB Reverse Curl')).toEqual(equipmentFor('Cable Curl'))
    })

    test('the leg press machine is 15s throughout, bounded 25–295', () => {
        expect(equipmentFor('Leg Press')).toEqual({
            min: 25,
            max: 295,
            bands: [{ step: 15 }],
        })
        expect(equipmentFor('Calf Press')).toEqual(equipmentFor('Leg Press'))
        expect(equipmentFor(' calf press ')).toEqual(equipmentFor('Leg Press'))
    })

    test('the pulldown/row machine is 15s throughout, bounded 25–240', () => {
        expect(equipmentFor('Seated Low Row')).toEqual({
            min: 25,
            max: 240,
            bands: [{ step: 15 }],
        })
        expect(equipmentFor('WG Pulldown')).toEqual(equipmentFor('Seated Low Row'))
    })

    test('an untracked machine falls back to the default grid', () => {
        expect(equipmentFor('Machine Press')).toEqual({ bands: [{ step: 5 }] })
    })
})

describe('incrementFor (upward)', () => {
    test('uses the 5 lb grid by default', () => {
        expect(incrementFor('BB Squat')).toBe(5)
        expect(incrementFor('BB Squat', 135)).toBe(5)
    })

    test('cable: 5s at the bottom, 10s above, with 50 stepping to 60', () => {
        expect(incrementFor('Cable Curl', 20)).toBe(5)
        expect(incrementFor('Cable Curl', 45)).toBe(5)
        expect(incrementFor('Cable Curl', 50)).toBe(10)
        expect(incrementFor('Cable Curl', 60)).toBe(10)
        expect(incrementFor('Cable Curl', 190)).toBe(10)
    })

    test('leg press machine moves 15 at any weight', () => {
        expect(incrementFor('Leg Press', 25)).toBe(15)
        expect(incrementFor('Leg Press', 250)).toBe(15)
    })
})

describe('decrementFor (downward)', () => {
    test('cable: 50 still drops by 5, 60 drops by 10', () => {
        expect(decrementFor('Cable Curl', 50)).toBe(5)
        expect(decrementFor('Cable Curl', 60)).toBe(10)
        expect(decrementFor('Cable Curl', 45)).toBe(5)
    })

    test('other machines match their grid', () => {
        expect(decrementFor('Leg Press', 250)).toBe(15)
        expect(decrementFor('Stand Leg Curl', 110)).toBe(10)
        expect(decrementFor('Seated Low Row', 130)).toBe(15)
    })
})

describe('stepWeight', () => {
    test('steps along the cable grid in both directions', () => {
        expect(stepWeight('Cable Curl', 45, 1)).toBe(50)
        expect(stepWeight('Cable Curl', 50, 1)).toBe(60)
        expect(stepWeight('Cable Curl', 60, 1)).toBe(70)
        expect(stepWeight('Cable Curl', 60, -1)).toBe(50)
        expect(stepWeight('Cable Curl', 50, -1)).toBe(45)
    })

    test('clamps to the equipment bounds', () => {
        expect(stepWeight('Cable Curl', 15, -1)).toBe(15)
        expect(stepWeight('Cable Curl', 200, 1)).toBe(200)
        expect(stepWeight('Leg Press', 25, -1)).toBe(25)
        expect(stepWeight('Leg Press', 290, 1)).toBe(295)
    })

    test('the pulldown/row machine clamps at 240', () => {
        expect(stepWeight('WG Pulldown', 240, 1)).toBe(240)
        expect(stepWeight('WG Pulldown', 25, -1)).toBe(25)
        expect(stepWeight('WG Pulldown', 145, 1)).toBe(160)
    })

    test('unbounded grids move freely in 5s', () => {
        expect(stepWeight('BB Squat', 135, 1)).toBe(140)
        expect(stepWeight('BB Squat', 135, -1)).toBe(130)
        expect(stepWeight('Unknown Movement', 100, 1)).toBe(105)
    })
})
