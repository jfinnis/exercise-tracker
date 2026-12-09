/**
 * Wall-clock ticking (ADR-0012). `setInterval` is a request, not a guarantee:
 * a hidden or frozen tab gets its timers throttled to roughly one callback a
 * minute, or none at all when the phone's screen is off. Counting one second
 * per callback therefore makes the rest countdown and the session clock run
 * slow exactly when the user is looking at another app.
 *
 * The controller instead measures the real time since the last tick and asks
 * the session for that many whole seconds. Whatever gap the browser imposes,
 * the clocks catch up as soon as any callback runs — usually the visibility
 * wake-up.
 */

export interface ClockAnchor {
    /** Monotonic reading (`performance.now()`) of the last whole-second tick. */
    lastTickAtMs: number
}

/**
 * Whole seconds elapsed since `anchor`, advancing the anchor by exactly that
 * much so the sub-second remainder carries into the next call. A clock that
 * moves backwards (or a first call with no time passed) yields 0 and simply
 * re-bases the anchor.
 */
export function wholeSecondsSince(anchor: ClockAnchor, nowMs: number): number {
    if (nowMs < anchor.lastTickAtMs) {
        anchor.lastTickAtMs = nowMs
        return 0
    }
    const seconds = Math.floor((nowMs - anchor.lastTickAtMs) / 1000)
    if (seconds <= 0) return 0
    anchor.lastTickAtMs += seconds * 1000
    return seconds
}

/** Drop any partial second and gap: used when the clock is paused or rebased. */
export function resetClock(anchor: ClockAnchor, nowMs: number): void {
    anchor.lastTickAtMs = nowMs
}
