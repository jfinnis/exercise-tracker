import { describe, expect, test } from 'bun:test'
import type { Routine } from '../../../src/program/program.ts'
import {
    ADDRESS_KEY,
    clearSession,
    type KeyValueStore,
    loadAddress,
    loadSession,
    memoryStore,
    SESSION_KEY,
    saveAddress,
    saveSession,
} from '../persistence.ts'
import {
    insertAdhocExercise,
    setJogInputs,
    startHoldTimer,
    startJogSession,
    startSession,
    tick,
} from '../session.ts'

const routine: Routine = {
    name: 'Test Routine',
    periodGroups: {
        A: [],
        B: [],
        C: [
            {
                exercises: ['BB Squat'],
                sets: 2,
                repsMin: 8,
                reps: 10,
                restBetweenExercises: 0,
                restBetweenRounds: 60,
            },
        ],
    },
}

function state() {
    return startSession({
        routine,
        week: 6,
        period: 'C',
        anchors: { 'bb squat': { date: '2026-11-16', routine: 'Legs A', sets: ['150x10'] } },
    })
}

function failingStore(): KeyValueStore {
    return {
        getItem: () => {
            throw new Error('blocked')
        },
        setItem: () => {
            throw new Error('blocked')
        },
        removeItem: () => {
            throw new Error('blocked')
        },
    }
}

describe('session persistence', () => {
    test('round-trips the whole session state', () => {
        const store = memoryStore()
        const session = state()
        expect(saveSession(store, session, false, '2026-11-23T01:00:00.000Z')).toBe(true)

        const loaded = loadSession(store)
        expect(loaded?.savedAt).toBe('2026-11-23T01:00:00.000Z')
        expect(loaded?.awaitingSend).toBe(false)
        expect(loaded?.state).toEqual(session)
    })

    test('round-trips a jogging session with draft treadmill inputs and ad-hoc sets', () => {
        const store = memoryStore()
        let jogSession = startJogSession({
            anchors: {},
            lastJog: { date: '2026-12-21', distanceMi: 3.1, durationS: 1664 },
        })
        jogSession = insertAdhocExercise(jogSession, 'Hanging Leg Raise', 3)
        jogSession = setJogInputs(jogSession, { distance: '3.1', minutes: '27', seconds: '44' })
        expect(saveSession(store, jogSession, false, '2026-12-28T16:00:00.000Z')).toBe(true)
        expect(loadSession(store)?.state).toEqual(jogSession)
    })

    test('round-trips a hold stopwatch mid-countdown', () => {
        const store = memoryStore()
        const holdRoutine: Routine = {
            ...routine,
            periodGroups: {
                A: [],
                B: [],
                C: [
                    {
                        exercises: ['Plank'],
                        sets: 1,
                        repsMin: 8,
                        reps: 10,
                        restBetweenExercises: 0,
                        restBetweenRounds: 60,
                    },
                ],
            },
        }
        let holdSession = startSession({
            routine: holdRoutine,
            week: 6,
            period: 'C',
            anchors: {},
        })
        holdSession = tick(startHoldTimer(holdSession), 2)
        expect(saveSession(store, holdSession, false, '2026-12-28T16:00:00.000Z')).toBe(true)
        expect(loadSession(store)?.state).toEqual(holdSession)
    })

    test('a saved awaitingSend flag survives', () => {
        const store = memoryStore()
        saveSession(store, state(), true, '2026-11-23T01:00:00.000Z')
        expect(loadSession(store)?.awaitingSend).toBe(true)
    })

    test('ignores corrupt JSON and records from another version', () => {
        const store = memoryStore()
        store.setItem(SESSION_KEY, '{not json')
        expect(loadSession(store)).toBeNull()

        store.setItem(SESSION_KEY, JSON.stringify({ version: 99, state: state() }))
        expect(loadSession(store)).toBeNull()

        store.setItem(SESSION_KEY, JSON.stringify({ version: 1, savedAt: 'x' }))
        expect(loadSession(store)).toBeNull()
    })

    test('clear removes the record', () => {
        const store = memoryStore()
        saveSession(store, state(), false, '2026-11-23T01:00:00.000Z')
        clearSession(store)
        expect(loadSession(store)).toBeNull()
    })

    test('storage failures never throw', () => {
        const store = failingStore()
        expect(loadSession(store)).toBeNull()
        expect(saveSession(store, state(), false, 'x')).toBe(false)
        expect(() => clearSession(store)).not.toThrow()
        expect(loadAddress(store)).toBe('')
        expect(saveAddress(store, 'a@b.c')).toBe(false)
    })
})

describe('capture address', () => {
    test('stores a trimmed address and rejects obvious junk', () => {
        const store = memoryStore()
        expect(saveAddress(store, '  capture@example.com ')).toBe(true)
        expect(store.getItem(ADDRESS_KEY)).toBe('capture@example.com')
        expect(loadAddress(store)).toBe('capture@example.com')

        expect(saveAddress(store, 'not-an-address')).toBe(false)
        expect(loadAddress(store)).toBe('capture@example.com')
    })
})
