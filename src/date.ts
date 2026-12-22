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

/**
 * An ISO timestamp rendered in the machine's local time as `YYYY-MM-DD HH:MM`.
 * Console output is for the human at the laptop, so a snapshot generated at
 * 00:50 UTC should read 19:50 the previous evening, not the UTC clock.
 */
export function formatLocalTimestamp(iso: string): string {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return iso
    const pad = (value: number) => String(value).padStart(2, '0')
    const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * Whole calendar days from `from` to `to` (both strict `YYYY-MM-DD`), positive
 * when `to` is later. Date-only values have no timezone, so the arithmetic is
 * done in UTC, matching `shiftIsoDate`.
 */
export function daysBetweenIso(from: string, to: string): number {
    const fromMs = Date.parse(`${from}T00:00:00Z`)
    const toMs = Date.parse(`${to}T00:00:00Z`)
    return Math.round((toMs - fromMs) / 86_400_000)
}
