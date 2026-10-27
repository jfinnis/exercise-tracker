/** True when `value` is a real calendar date in strict `YYYY-MM-DD` form. */
export function isIsoDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const parsed = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

/**
 * The local calendar date as `YYYY-MM-DD`. Weigh-ins use this rather than the
 * UTC slice: an 8pm measurement must be filed under today, not tomorrow.
 */
export function localIsoDate(date: Date = new Date()): string {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
}

/**
 * Shift a strict ISO date by whole days. Date-only values have no timezone, so
 * this is plain calendar arithmetic done in UTC to avoid DST edges.
 */
export function shiftIsoDate(date: string, days: number): string {
    const shifted = new Date(`${date}T00:00:00Z`)
    shifted.setUTCDate(shifted.getUTCDate() + days)
    return shifted.toISOString().slice(0, 10)
}
