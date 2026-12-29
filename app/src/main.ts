import type { Period, Routine } from '../../src/program/program.ts'
import type { Snapshot } from '../../src/snapshot.ts'
import { type ClockAnchor, resetClock, wholeSecondsSince } from './clock.ts'
import { buildCaptureEmail, buildMailtoHref, noteText } from './email.ts'
import {
    clearRestNotification,
    primeNotifications,
    showRestDoneNotification,
    showRestNotification,
} from './notify.ts'
import {
    browserStore,
    clearSession,
    type KeyValueStore,
    loadAddress,
    loadSession,
    type StoredSession,
    saveAddress,
    saveSession,
} from './persistence.ts'
import {
    adjustRest,
    cancelHoldTimer,
    clearRest,
    completedJogs,
    confirm,
    currentStep,
    editCompleted,
    editCompletedJog,
    finish,
    holdTimerFor,
    insertAdhocExercise,
    isJogRecord,
    isJogStep,
    moveBlock,
    normalizeBlockOrder,
    remainingBlocks,
    reorderRemainingBlocks,
    resume,
    type SessionState,
    setJogInputs,
    setReps,
    setWeight,
    skipExercise,
    startHoldTimer,
    startJogSession,
    startSession,
    stepRepsBy,
    stepWeightBy,
    stopHoldTimer,
    substituteExercise,
    tick,
    togglePause,
    undoLastSet,
} from './session.ts'
import { adhocListHtml, type Overlay, setScreenHtml } from './set-screen.ts'
import {
    formatDuration,
    formatJogPace,
    formatJogToken,
    formatSetToken,
    parseJogToken,
    parseSetToken,
} from './sets.ts'
import { adhocCandidates, setScreenModel, setsSummary } from './view.ts'
import './styles.css'

/**
 * Controller for the Guided session: loads the published Snapshot, owns the
 * session state, renders the Variant A screen, turns taps into state
 * transitions, and keeps the in-flight session in localStorage until the user
 * says the email is away.
 */

const SNAPSHOT_URL = './snapshot.json'
const STALE_AFTER_MS = 24 * 60 * 60 * 1000
const HOLD_TO_FINISH_MS = 1400

type LoadResult = { ok: true; snapshot: Snapshot } | { ok: false; error: string }

type Editing =
    | { field: 'weight'; value: string }
    | { field: 'reps'; value: string }
    | { field: 'set'; index: number; value: string }
    | { field: 'jog'; index: number; value: string }

const store: KeyValueStore = browserStore()

let snapshot: Snapshot | null = null
let session: SessionState | null = null
/** A session from a previous visit, waiting for resume / copy / discard. */
let stored: StoredSession | null = null
let address = ''
let awaitingSend = false
let overlay: Overlay = null
let editing: Editing | null = null
let adhocSets = 3
let adhocQuery = ''
let editingAddress = false
let previewOpen = false
/** Today's block order (0-based group indices), chosen on the preview screen. */
let blockOrder: number[] | null = null
let flash: string | null = null
let flashTimer: ReturnType<typeof setTimeout> | null = null
/** Whole seconds of session clock since the last time-based save (every 5s, not every tick). */
let secondsSinceSave = 0
let wakeLock: WakeLockSentinel | null = null
let audio: AudioContext | null = null

const root = document.querySelector<HTMLElement>('#app')
if (root === null) throw new Error('missing #app root')
const app: HTMLElement = root

// ---------------------------------------------------------------- snapshot

async function loadSnapshot(): Promise<LoadResult> {
    try {
        const response = await fetch(SNAPSHOT_URL, { cache: 'no-store' })
        if (!response.ok) {
            return { ok: false, error: `snapshot.json returned HTTP ${response.status}` }
        }
        return { ok: true, snapshot: (await response.json()) as Snapshot }
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
}

function isStale(generatedAt: string, now: Date): boolean {
    const generated = Date.parse(generatedAt)
    return Number.isNaN(generated) || now.getTime() - generated > STALE_AFTER_MS
}

function formatWhen(iso: string): string {
    const parsed = new Date(iso)
    if (Number.isNaN(parsed.getTime())) return 'earlier'
    return parsed.toLocaleString(undefined, {
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
    })
}

function esc(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
}

/** The Routine and Period the start screen is about to run. */
function currentPlan(): { routine: Routine; period: Period } | null {
    if (snapshot === null) return null
    const routine = snapshot.program.find(candidate => candidate.name === snapshot?.derived.routine)
    return routine === undefined ? null : { routine, period: snapshot.derived.period }
}

/** Today's block order, falling back to Program order when nothing was chosen. */
function orderedBlockIndices(plan: { routine: Routine; period: Period }): number[] {
    const count = plan.routine.periodGroups[plan.period].length
    return normalizeBlockOrder(count, blockOrder ?? undefined)
}

/** Build version in the corner of the shell screens (injected from package.json). */
function versionHtml(): string {
    return `<p class="app-version">v${esc(__APP_VERSION__)}</p>`
}

// ---------------------------------------------------------------- persistence

function persist(): void {
    if (session === null) return
    saveSession(store, session, awaitingSend, new Date().toISOString())
}

function setFlash(message: string): void {
    flash = message
    if (flashTimer !== null) clearTimeout(flashTimer)
    flashTimer = globalThis.setTimeout(() => {
        flash = null
        render()
    }, 2600)
}

async function copyText(text: string, message: string): Promise<void> {
    try {
        await navigator.clipboard.writeText(text)
        setFlash(message)
    } catch {
        setFlash('Copy failed — select the preview text instead')
    }
    render()
}

// ---------------------------------------------------------------- clock

/**
 * Timers are a request, not a schedule: a hidden or frozen tab gets throttled
 * to roughly one callback a minute, or none at all when the phone's screen is
 * off. So the clocks advance by measured wall-clock time rather than one
 * second per callback (see clock.ts); a throttled gap is repaid in full the
 * next time any callback runs, usually the visibility wake-up.
 */
const CLOCK_INTERVAL_MS = 250
const SAVE_EVERY_S = 5
const clockAnchor: ClockAnchor = { lastTickAtMs: performance.now() }

globalThis.setInterval(advanceSessionClock, CLOCK_INTERVAL_MS)

/** Catch the session clocks up to the real world, and ring if rest expired unseen. */
function advanceSessionClock(): void {
    if (session === null || session.finished || session.paused) {
        resetClock(clockAnchor, performance.now())
        return
    }
    const seconds = wholeSecondsSince(clockAnchor, performance.now())
    if (seconds === 0) return

    const beforeRest = session.restRemainingS
    const beforeHoldPhase = holdTimerFor(session).phase
    session = tick(session, seconds)
    const holdGo = beforeHoldPhase === 'countdown' && holdTimerFor(session).phase === 'running'
    if (holdGo) signalHoldGo()
    if (session.restRemainingS === 0 && beforeRest !== 0) {
        signalRestDone()
        void showRestDoneNotification(nextLabel())
        render()
        return
    }
    if (holdGo) {
        render()
        return
    }

    updateClocks()
    secondsSinceSave += seconds
    if (secondsSinceSave >= SAVE_EVERY_S) {
        secondsSinceSave = 0
        persist()
    }
}

/** `DB Lying Leg Curl (set 2/3)` or `Jog` for a notification body, or null at the end. */
function nextLabel(): string | null {
    if (session === null) return null
    const step = currentStep(session)
    if (step === undefined) return null
    return isJogStep(step) ? 'Jog' : `${step.exercise} (set ${step.setNum}/${step.totalSets})`
}

function updateClocks(): void {
    if (session === null) return
    const clock = document.querySelector<HTMLElement>('#clock')
    if (clock !== null) clock.textContent = formatDuration(session.elapsedS)
    const rest = document.querySelector<HTMLElement>('#rest-time')
    if (rest !== null && session.restRemainingS !== null) {
        rest.textContent = formatDuration(session.restRemainingS)
    }
    const holdTime = document.querySelector<HTMLElement>('#hold-time')
    if (holdTime !== null) {
        const timer = holdTimerFor(session)
        holdTime.textContent = formatDuration(
            timer.phase === 'countdown' ? timer.countdownS : timer.elapsedS
        )
    }
}

function ensureAudio(): void {
    if (audio === null && typeof AudioContext !== 'undefined') {
        audio = new AudioContext()
    }
    if (audio !== null && audio.state === 'suspended') void audio.resume()
}

/**
 * One note of the rest chime: a soft sine with a fast attack and a clean decay
 * at half scale — plenty of headroom, and the phone's media volume is the other
 * half of how loud this ends up.
 */
function chimeNote(
    audioContext: AudioContext,
    startAt: number,
    frequency: number,
    duration: number
): void {
    const oscillator = audioContext.createOscillator()
    const gain = audioContext.createGain()
    oscillator.type = 'sine'
    oscillator.frequency.value = frequency
    gain.gain.setValueAtTime(0.0001, startAt)
    gain.gain.exponentialRampToValueAtTime(0.5, startAt + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration)
    oscillator.connect(gain).connect(audioContext.destination)
    oscillator.start(startAt)
    oscillator.stop(startAt + duration + 0.02)
}

/**
 * Rest is over: a two-note "ding-dong" played twice (~1.2s) so it carries
 * across a gym floor, plus a buzz long enough to feel through a pocket.
 */
function signalRestDone(): void {
    navigator.vibrate?.([250, 100, 250, 100, 450])
    if (audio === null) return
    const now = audio.currentTime
    chimeNote(audio, now, 1046.5, 0.22)
    chimeNote(audio, now + 0.26, 783.99, 0.3)
    chimeNote(audio, now + 0.62, 1046.5, 0.22)
    chimeNote(audio, now + 0.88, 783.99, 0.34)
}

/** Prep countdown reached zero: a short rising "go" cue plus a buzz. */
function signalHoldGo(): void {
    navigator.vibrate?.(180)
    if (audio === null) return
    const now = audio.currentTime
    chimeNote(audio, now, 880, 0.16)
    chimeNote(audio, now + 0.17, 1174.66, 0.26)
}

// ---------------------------------------------------------------- wake lock

async function acquireWakeLock(): Promise<void> {
    if (session === null || session.finished) return
    if (!('wakeLock' in navigator)) return
    try {
        wakeLock = await navigator.wakeLock.request('screen')
    } catch {
        // Not fatal: the session still works, the screen may just dim.
    }
}

async function releaseWakeLock(): Promise<void> {
    if (wakeLock === null) return
    try {
        await wakeLock.release()
    } catch {
        // Already released by the system.
    }
    wakeLock = null
}

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    // The page may have been throttled or frozen while hidden: settle the
    // clocks first so the screen does not show stale rest time.
    advanceSessionClock()
    if (session !== null && !session.finished) void acquireWakeLock()
})

// Back/forward-cache restores can skip visibilitychange.
globalThis.addEventListener('pageshow', () => advanceSessionClock())

// ---------------------------------------------------------------- rendering

function render(): void {
    if (snapshot === null) return
    if (session === null) {
        renderStart()
        return
    }
    persist()
    if (session.finished) {
        renderFinished()
        return
    }

    const model = setScreenModel(session)
    if (model === null) {
        renderFinished()
        return
    }

    const active = document.activeElement
    const activeJogInput =
        active instanceof HTMLInputElement &&
        (active.id === 'jog-distance' || active.id === 'jog-minutes' || active.id === 'jog-seconds')
            ? {
                  id: active.id,
                  start: active.selectionStart,
                  end: active.selectionEnd,
              }
            : null

    const catalog = snapshot.catalog.map(entry => entry.name)
    app.innerHTML = setScreenHtml(model, {
        overlay,
        catalog,
        reorder: remainingBlocks(session),
        ...(overlay !== 'adhoc'
            ? {}
            : {
                  adhoc: {
                      query: adhocQuery,
                      sets: adhocSets,
                      candidates: adhocCandidates(catalog, session.anchors, adhocQuery),
                  },
              }),
        ...(editing === null
            ? {}
            : {
                  keypad: {
                      title:
                          editing.field === 'jog'
                              ? 'Edit jog (3.1m in 27:44)'
                              : editing.field === 'set'
                                ? 'Edit set (weightxreps)'
                                : editing.field === 'weight'
                                  ? 'Weight'
                                  : 'Reps',
                      value: editing.value,
                      numeric: editing.field === 'weight' || editing.field === 'reps',
                  },
              }),
    })
    attachHoldToFinish()
    focusKeypad()
    if (activeJogInput !== null && overlay === null) {
        const restored = document.querySelector<HTMLInputElement>(`#${activeJogInput.id}`)
        if (restored !== null) {
            restored.focus()
            if (activeJogInput.start !== null && activeJogInput.end !== null) {
                restored.setSelectionRange(activeJogInput.start, activeJogInput.end)
            }
        }
    }
}

function focusKeypad(): void {
    if (editing === null) return
    const input = document.querySelector<HTMLInputElement>('#keypad-input')
    if (input === null) return
    input.focus()
    input.select()
}

function attachHoldToFinish(): void {
    const button = document.querySelector<HTMLElement>('#done')
    const fill = document.querySelector<HTMLElement>('#done-fill')
    if (button === null || fill === null) return

    let frame = 0
    let startedAt = 0

    const cancel = () => {
        cancelAnimationFrame(frame)
        fill.style.width = '0%'
    }

    const step = () => {
        const percent = Math.min(100, ((performance.now() - startedAt) / HOLD_TO_FINISH_MS) * 100)
        fill.style.width = `${percent}%`
        if (percent >= 100) {
            cancel()
            if (session !== null) {
                session = finish(session)
                void releaseWakeLock()
                void clearRestNotification()
                render()
            }
            return
        }
        frame = requestAnimationFrame(step)
    }

    button.addEventListener('pointerdown', () => {
        startedAt = performance.now()
        frame = requestAnimationFrame(step)
    })
    for (const event of ['pointerup', 'pointercancel', 'pointerleave']) {
        button.addEventListener(event, cancel)
    }
    button.addEventListener('contextmenu', event => event.preventDefault())
}

function flashHtml(): string {
    return flash === null ? '' : `<div class="flash">${esc(flash)}</div>`
}

function addressCard(): string {
    if (editingAddress || address === '') {
        return `
            <section class="card">
                <span class="card-label">Capture address</span>
                <span class="meta-line">Where the finished email goes. Stored on this phone only.</span>
                <input id="address-input" class="text-input" type="email" inputmode="email"
                    autocomplete="email" value="${esc(address)}" placeholder="you@gmail.com" />
                <button class="pill wide" type="button" data-action="save-address">Save address</button>
            </section>
        `
    }
    return `
        <section class="card">
            <span class="card-label">Capture address</span>
            <span class="meta-line">${esc(address)}</span>
            <button class="pill" type="button" data-action="change-address">Change</button>
        </section>
    `
}

function storedBanner(record: StoredSession): string {
    const summary = setsSummary(record.state)
    const isJogSession = record.state.routine === null
    const jogs = completedJogs(record.state)
    const firstJog = jogs[0]
    const details = isJogSession
        ? [
              esc(formatWhen(record.savedAt)),
              firstJog === undefined ? 'Jogging session' : `Jog ${esc(formatJogToken(firstJog))}`,
              ...(summary.planned > 0 ? [`${summary.recorded}/${summary.planned} sets`] : []),
          ].join(' · ')
        : `${esc(formatWhen(record.savedAt))} · ${summary.recorded}/${summary.planned} sets · ${formatDuration(record.state.elapsedS)}`

    return `
        <section class="card banner">
            <span class="card-label">${record.awaitingSend ? 'Waiting for Gmail' : 'Unsent session'}</span>
            <span class="meta-line">
                ${details}
            </span>
            <div class="row">
                <button class="pill" type="button" data-action="resume">Resume</button>
                <button class="pill" type="button" data-action="copy-stored">Copy email</button>
                <button class="pill danger-text" type="button" data-action="discard-stored">Discard</button>
            </div>
        </section>
    `
}

function restCopy(group: { restBetweenExercises: number; restBetweenRounds: number }): string {
    const between =
        group.restBetweenExercises === 0
            ? 'no rest between exercises'
            : `rest ${group.restBetweenExercises}s between exercises`
    const rounds =
        group.restBetweenRounds === 0
            ? 'no rest between rounds'
            : `rest ${group.restBetweenRounds}s between rounds`
    return `${between}, ${rounds}`
}

/**
 * Preview and pre-session block order. Blocks are the unit of reordering — the
 * arrows move a whole superset together — because the circuit only makes sense
 * with its exercises in the Program's order.
 */
function previewSheet(): string {
    if (!previewOpen || snapshot === null) return ''
    const plan = currentPlan()
    if (plan === null) return ''
    const { routine, period } = plan
    const groups = routine.periodGroups[period]
    const order = orderedBlockIndices(plan)
    const rearranged = order.some((groupIndex, position) => groupIndex !== position)

    return `
        <div class="backdrop" data-action="overlay-close">
            <div class="sheet" data-action="noop">
                <h3>${esc(routine.name)} · Week ${snapshot.derived.week} · Period ${period}</h3>
                <span class="meta-line">Move blocks with the arrows to set today's order. Exercises within a block stay together.</span>
                ${order
                    .map((groupIndex, position) => {
                        const group = groups[groupIndex]
                        if (group === undefined) return ''
                        return `
                    <div class="preview-block" data-block-pos="${position}" data-block-index="${groupIndex}">
                        <div class="preview-head">
                            <span>Block ${position + 1} · ${group.sets} × ${group.repsMin}–${group.reps}</span>
                            <span class="preview-controls">
                                <button class="preview-move" type="button" data-action="block-up"
                                    data-block-pos="${position}" aria-label="Move block ${position + 1} earlier"
                                    ${position === 0 ? 'disabled' : ''}>↑</button>
                                <button class="preview-move" type="button" data-action="block-down"
                                    data-block-pos="${position}" aria-label="Move block ${position + 1} later"
                                    ${position === order.length - 1 ? 'disabled' : ''}>↓</button>
                            </span>
                        </div>
                        ${group.exercises.map(exercise => `<div class="preview-ex">${esc(exercise)}</div>`).join('')}
                        <div class="preview-rest">${restCopy(group)}</div>
                    </div>
                `
                    })
                    .join('')}
                ${rearranged ? '<button class="pill" type="button" data-action="block-order-reset">Reset to Program order</button>' : ''}
                <button class="pill wide" type="button" data-action="overlay-close">Done</button>
            </div>
        </div>
    `
}

function renderStart(): void {
    if (snapshot === null) return
    const { derived, generatedAt } = snapshot
    const stale = isStale(generatedAt, new Date())
    const routine = snapshot.program.find(candidate => candidate.name === derived.routine)
    const groups = routine?.periodGroups[derived.period] ?? []
    const volume = [
        ...new Set(groups.map(group => `${group.sets}×${group.repsMin}–${group.reps}`)),
    ].join(' + ')
    const exerciseCount = groups.reduce((sum, group) => sum + group.exercises.length, 0)
    const blocked = stored !== null

    app.innerHTML = `
        <div class="shell">
            ${flashHtml()}
            <header class="shell-header">
                <span class="shell-title">Guided Session</span>
                <span class="shell-time ${stale ? 'stale-text' : ''}">${stale ? 'stale snapshot' : 'fresh snapshot'}</span>
            </header>

            ${stored === null ? '' : storedBanner(stored)}

            <section class="card">
                <div class="card-head">
                    <span class="card-label">Next workout</span>
                    <button class="icon-btn" type="button" data-action="reload"
                        aria-label="Reload snapshot" title="Reload snapshot">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none"
                            stroke="currentColor" stroke-width="2" stroke-linecap="round"
                            stroke-linejoin="round" aria-hidden="true">
                            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                            <polyline points="21 3 21 9 15 9" />
                        </svg>
                    </button>
                </div>
                <div class="routine-row">
                    <h1 class="routine-name">${esc(derived.routine)}</h1>
                    <button class="icon-btn" type="button" data-action="preview"
                        aria-label="Preview or reorder blocks" title="Preview or reorder blocks">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none"
                            stroke="currentColor" stroke-width="2" stroke-linecap="round"
                            stroke-linejoin="round" aria-hidden="true">
                            <line x1="9" y1="6" x2="21" y2="6" />
                            <line x1="9" y1="12" x2="21" y2="12" />
                            <line x1="9" y1="18" x2="21" y2="18" />
                            <line x1="4" y1="6" x2="4.01" y2="6" />
                            <line x1="4" y1="12" x2="4.01" y2="12" />
                            <line x1="4" y1="18" x2="4.01" y2="18" />
                        </svg>
                    </button>
                </div>
                <span class="meta-line">Week ${derived.week} · Period ${derived.period} · ${esc(volume)}</span>
                <span class="meta-line">${groups.length} blocks · ${exerciseCount} exercises</span>
            </section>

            ${
                routine === undefined
                    ? '<section class="card error"><span class="card-label">No plan data</span><span class="meta-line">The snapshot names a Routine the app does not have. Re-publish with app:publish.</span></section>'
                    : ''
            }

            ${
                blocked
                    ? ''
                    : `
                    <button class="primary" type="button" data-action="start" ${routine === undefined ? 'disabled' : ''}>Start session</button>
                    <button class="secondary" type="button" data-action="start-jog">
                        <svg class="secondary-icon" width="18" height="18" viewBox="0 0 24 24" fill="none"
                            stroke="currentColor" stroke-width="2" stroke-linecap="round"
                            stroke-linejoin="round" aria-hidden="true">
                            <circle cx="15" cy="4" r="1.5" />
                            <path d="M10.5 8.5 13 7l3 2 2.5 3.5" />
                            <path d="m7.5 11.5 3-3" />
                            <path d="m13 7-2 5.5 3.5 3 1 5" />
                            <path d="m11 12.5-3.5 3-3 1.5" />
                        </svg>
                        <span>Jogging session</span>
                    </button>
                `
            }

            <div class="shell-bottom">
                ${addressCard()}
                ${versionHtml()}
            </div>
            ${previewSheet()}
        </div>
    `
}

function renderFinished(): void {
    if (session === null) return
    const summary = setsSummary(session)
    const isJogSession = session.routine === null
    const canResume = session.index < session.queue.length
    const email = buildCaptureEmail(session)

    const jogs = completedJogs(session)
    const firstJog = jogs[0]
    const heading = isJogSession
        ? firstJog !== undefined
            ? esc(formatJogToken(firstJog))
            : summary.recorded > 0
              ? `${summary.recorded} ${summary.recorded === 1 ? 'set' : 'sets'}`
              : 'Jogging session'
        : formatDuration(session.elapsedS)

    const statsHtml = isJogSession
        ? firstJog !== undefined
            ? `
                <div class="stat">
                    <div class="lbl">Pace</div>
                    <div class="val stat-val-sm">${esc(formatJogPace(firstJog.distanceMi, firstJog.durationS) ?? '—')}</div>
                </div>
                <div class="stat">
                    <div class="lbl">Sets</div>
                    <div class="val">${summary.recorded} / ${summary.planned}</div>
                </div>
            `
            : `
                <div class="stat">
                    <div class="lbl">Sets</div>
                    <div class="val">${summary.recorded} / ${summary.planned}</div>
                </div>
                <div class="stat">
                    <div class="lbl">Jog</div>
                    <div class="val">Skipped</div>
                </div>
            `
        : `
            <div class="stat">
                <div class="lbl">Sets</div>
                <div class="val">${summary.recorded} / ${summary.planned}</div>
            </div>
            <div class="stat">
                <div class="lbl">Week</div>
                <div class="val">${session.week ?? ''} · ${session.period ?? ''}</div>
            </div>
        `

    app.innerHTML = `
        <div class="finished">
            ${flashHtml()}
            <header class="shell-header">
                <span class="shell-title">Session complete</span>
                <span class="shell-time">${isJogSession ? 'Jogging session' : esc(session.routine ?? '')}</span>
            </header>
            <h1>${heading}</h1>
            <div class="stat-row">
                ${statsHtml}
            </div>

            ${
                awaitingSend
                    ? `<section class="card banner">
                        <span class="card-label">Waiting for Gmail</span>
                        <span class="meta-line">If it is away, clear this session. If not, copy the email and try again.</span>
                    </section>`
                    : ''
            }

            <label class="field">
                <span class="card-label">Note</span>
                <textarea id="note" class="text-input note" rows="2"
                    placeholder="optional">${esc(noteText(session))}</textarea>
            </label>

            <pre class="email-preview" id="email-preview">${esc(email)}</pre>

            <button class="primary" type="button" data-action="send" ${address === '' ? 'disabled' : ''}>
                Open in Gmail
            </button>
            ${
                address === ''
                    ? '<p class="shell-note">Add the capture address on the start screen to enable sending.</p>'
                    : ''
            }
            <div class="row">
                <button class="pill" type="button" data-action="copy">Copy email text</button>
                ${canResume ? `<button class="pill" type="button" data-action="back">${isJogSession ? 'Back to session' : 'Back to sets'}</button>` : ''}
            </div>
            <button class="ghost" type="button" data-action="mark-sent">Mark sent &amp; clear</button>
            <button class="ghost danger-text" type="button" data-action="discard">Discard session</button>
        </div>
    `
}

// ---------------------------------------------------------------- actions

function startSessionFromSnapshot(): void {
    if (snapshot === null || session !== null) return
    const plan = currentPlan()
    if (plan === null) return
    session = startSession({
        routine: plan.routine,
        week: snapshot.derived.week,
        period: plan.period,
        anchors: snapshot.anchors,
        blockOrder: orderedBlockIndices(plan),
    })
    awaitingSend = false
    overlay = null
    editing = null
    resetClock(clockAnchor, performance.now())
    void primeNotifications()
    void acquireWakeLock()
    render()
}

function startJogSessionFromSnapshot(): void {
    if (snapshot === null || session !== null) return
    session = startJogSession({
        anchors: snapshot.anchors,
        lastJog: snapshot.lastJog ?? null,
    })
    awaitingSend = false
    overlay = null
    editing = null
    resetClock(clockAnchor, performance.now())
    void primeNotifications()
    void acquireWakeLock()
    render()
}

function applyKeypad(raw: string): void {
    if (session === null || editing === null) return
    if (editing.field === 'weight') {
        const value = Number(raw)
        if (Number.isFinite(value)) session = setWeight(session, value)
    } else if (editing.field === 'reps') {
        const value = Number(raw)
        if (Number.isFinite(value)) session = setReps(session, value)
    } else if (editing.field === 'jog') {
        const parsed = parseJogToken(raw)
        if (parsed !== null) {
            session = editCompletedJog(session, editing.index, parsed)
        }
    } else {
        const record = session.completed[editing.index]
        if (record !== undefined && !isJogRecord(record)) {
            const kind = record.isHold ? 'hold' : record.isBodyweight ? 'bodyweight' : 'weighted'
            const parsed = parseSetToken(raw, kind)
            if (parsed !== null) {
                session = editCompleted(session, editing.index, {
                    weight: parsed.weight,
                    reps: parsed.reps,
                })
            }
        }
    }
    editing = null
    overlay = null
    render()
}

function clearLiveSession(message: string): void {
    clearSession(store)
    session = null
    stored = null
    awaitingSend = false
    void releaseWakeLock()
    void clearRestNotification()
    setFlash(message)
    render()
}

function handleAction(event: MouseEvent): void {
    const target =
        (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]') ?? null
    if (target === null) return
    const action = target.dataset.action
    if (action === undefined) return

    if (action === 'noop') return
    if (action === 'reload') {
        void boot()
        return
    }

    // Start-screen actions (no live session).
    if (action === 'start') {
        startSessionFromSnapshot()
        return
    }
    if (action === 'start-jog') {
        startJogSessionFromSnapshot()
        return
    }
    if (action === 'preview') {
        previewOpen = true
        render()
        return
    }
    if (action === 'block-up' || action === 'block-down') {
        const plan = currentPlan()
        const position = Number(target.dataset.blockPos)
        if (plan === null || !Number.isInteger(position)) return
        const order = orderedBlockIndices(plan)
        blockOrder =
            action === 'block-up'
                ? moveBlock(order, position, position - 1, false)
                : moveBlock(order, position, position + 1, true)
        render()
        return
    }
    if (action === 'block-order-reset') {
        blockOrder = null
        render()
        return
    }
    if (action === 'overlay-close') {
        overlay = null
        editing = null
        previewOpen = false
        render()
        return
    }
    if (action === 'save-address') {
        const input = document.querySelector<HTMLInputElement>('#address-input')
        if (saveAddress(store, input?.value ?? '')) {
            address = loadAddress(store)
            editingAddress = false
            setFlash('Capture address saved')
        } else {
            setFlash('That does not look like an email address')
        }
        render()
        return
    }
    if (action === 'change-address') {
        editingAddress = true
        render()
        return
    }
    if (action === 'resume') {
        if (stored === null) return
        session = stored.state
        awaitingSend = stored.awaitingSend
        stored = null
        overlay = null
        editing = null
        resetClock(clockAnchor, performance.now())
        void acquireWakeLock()
        render()
        return
    }
    if (action === 'copy-stored') {
        if (stored === null) return
        void copyText(buildCaptureEmail(stored.state), 'Email copied')
        return
    }
    if (action === 'discard-stored') {
        if (stored === null) return
        if (!globalThis.confirm('Discard that unsent session? Its recorded sets will be lost.'))
            return
        clearSession(store)
        stored = null
        setFlash('Unsent session discarded')
        render()
        return
    }

    if (session === null) return

    // Finish-screen actions.
    if (action === 'send') {
        if (address === '') return
        awaitingSend = true
        persist()
        globalThis.location.href = buildMailtoHref(address, session)
        render()
        return
    }
    if (action === 'copy') {
        void copyText(buildCaptureEmail(session), 'Email copied')
        return
    }
    if (action === 'mark-sent') {
        clearLiveSession('Session cleared — the sent email is the record')
        return
    }
    if (action === 'discard') {
        if (!globalThis.confirm('Discard this session? Recorded sets will be lost.')) return
        clearLiveSession('Session discarded')
        return
    }
    if (action === 'back') {
        session = resume(session)
        resetClock(clockAnchor, performance.now())
        void acquireWakeLock()
        render()
        return
    }
    switch (action) {
        case 'hold-start':
            ensureAudio()
            session = startHoldTimer(session)
            break
        case 'hold-cancel':
            session = cancelHoldTimer(session)
            break
        case 'hold-stop':
            session = stopHoldTimer(session)
            break
        case 'confirm':
            // The first user gesture is where the audio pipeline is unlocked;
            // doing it here keeps unrelated taps (preview, address) instant.
            ensureAudio()
            session = confirm(session)
            if (session.finished) void releaseWakeLock()
            if (session.restRemainingS === null) {
                void clearRestNotification()
            } else {
                void showRestNotification(session.restRemainingS, nextLabel())
            }
            break
        case 'pause':
            session = togglePause(session)
            resetClock(clockAnchor, performance.now())
            break
        case 'weight-up':
            session = stepWeightBy(session, 1)
            break
        case 'weight-down':
            session = stepWeightBy(session, -1)
            break
        case 'reps-up':
            session = stepRepsBy(session, 1)
            break
        case 'reps-down':
            session = stepRepsBy(session, -1)
            break
        case 'edit-weight':
            editing = { field: 'weight', value: String(session.weight ?? '') }
            overlay = 'keypad'
            break
        case 'edit-reps':
            editing = { field: 'reps', value: String(session.reps) }
            overlay = 'keypad'
            break
        case 'edit-set': {
            const index = Number(target.dataset.index)
            const record = session.completed[index]
            if (record === undefined) return
            editing = isJogRecord(record)
                ? { field: 'jog', index, value: formatJogToken(record) }
                : { field: 'set', index, value: formatSetToken(record) }
            overlay = 'keypad'
            break
        }
        case 'keypad-ok': {
            const input = document.querySelector<HTMLInputElement>('#keypad-input')
            applyKeypad(input?.value ?? '')
            return
        }
        case 'rest+15':
            session = adjustRest(session, 15)
            break
        case 'rest-skip':
            session = clearRest(session)
            void clearRestNotification()
            break
        case 'actions':
            overlay = 'actions'
            break
        case 'history':
            overlay = 'history'
            break
        case 'open-substitute':
            overlay = 'substitute'
            break
        case 'open-reorder':
            overlay = 'reorder'
            break
        case 'open-adhoc':
            adhocQuery = ''
            adhocSets = 3
            overlay = 'adhoc'
            break
        case 'adhoc-sets': {
            const sets = Number(target.dataset.sets)
            if (Number.isInteger(sets) && sets >= 1 && sets <= 10) {
                adhocSets = sets
            }
            break
        }
        case 'substitute': {
            const name = target.dataset.name
            if (name !== undefined) session = substituteExercise(session, name)
            overlay = null
            break
        }
        case 'adhoc': {
            const name = target.dataset.name
            if (name !== undefined) session = insertAdhocExercise(session, name, adhocSets)
            adhocQuery = ''
            overlay = null
            break
        }
        case 'adhoc-submit': {
            const input = document.querySelector<HTMLInputElement>('#adhoc-name')
            const name = (input?.value ?? adhocQuery).trim()
            if (name !== '') session = insertAdhocExercise(session, name, adhocSets)
            adhocQuery = ''
            overlay = null
            break
        }
        case 'session-block-up':
        case 'session-block-down': {
            const position = Number(target.dataset.blockPos)
            if (!Number.isInteger(position)) return
            const order = remainingBlocks(session).map(block => block.block)
            const moved =
                action === 'session-block-up'
                    ? moveBlock(order, position, position - 1, false)
                    : moveBlock(order, position, position + 1, true)
            session = reorderRemainingBlocks(session, moved)
            break
        }
        case 'skip':
            session = skipExercise(session)
            overlay = null
            break
        case 'undo':
            session = undoLastSet(session)
            overlay = null
            break
        default:
            return
    }
    render()
}

app.addEventListener('click', handleAction)

function refreshJogLiveControls(): void {
    if (session === null) return
    const model = setScreenModel(session)
    if (model === null || model.jog === null) return

    const pace = document.querySelector<HTMLElement>('#jog-pace')
    if (pace !== null) {
        pace.textContent =
            model.jog.pace === null
                ? 'Enter distance and time from treadmill'
                : `Pace · ${model.jog.pace}`
        pace.classList.toggle('empty', model.jog.pace === null)
    }

    const confirmButton = document.querySelector<HTMLButtonElement>('#confirm-btn')
    if (confirmButton !== null) {
        confirmButton.textContent = model.confirmLabel
        confirmButton.disabled = model.confirmDisabled
    }
}

app.addEventListener('input', event => {
    const target = event.target as HTMLElement | null
    if (target === null || session === null) return
    if (target.id === 'note' && target instanceof HTMLTextAreaElement) {
        session = { ...session, note: target.value, noteEdited: true }
        const preview = document.querySelector<HTMLElement>('#email-preview')
        if (preview !== null) preview.textContent = buildCaptureEmail(session)
        persist()
        return
    }
    if (target instanceof HTMLInputElement) {
        if (target.id === 'jog-distance') {
            session = setJogInputs(session, { distance: target.value })
            refreshJogLiveControls()
            persist()
            return
        }
        if (target.id === 'jog-minutes') {
            session = setJogInputs(session, { minutes: target.value })
            refreshJogLiveControls()
            persist()
            return
        }
        if (target.id === 'jog-seconds') {
            session = setJogInputs(session, { seconds: target.value })
            refreshJogLiveControls()
            persist()
            return
        }
        if (target.id === 'adhoc-name' && snapshot !== null) {
            adhocQuery = target.value
            const submit = document.querySelector<HTMLButtonElement>('#adhoc-submit')
            if (submit !== null) submit.disabled = adhocQuery.trim() === ''
            const list = document.querySelector<HTMLElement>('#adhoc-list')
            if (list !== null) {
                const catalog = snapshot.catalog.map(entry => entry.name)
                list.innerHTML = adhocListHtml(
                    adhocCandidates(catalog, session.anchors, adhocQuery)
                )
            }
        }
    }
})

document.addEventListener('keydown', event => {
    if (editing !== null) {
        const input = document.querySelector<HTMLInputElement>('#keypad-input')
        if (event.key === 'Enter') {
            event.preventDefault()
            applyKeypad(input?.value ?? '')
        } else if (event.key === 'Escape') {
            editing = null
            overlay = null
            render()
        }
        return
    }

    const target = event.target as HTMLElement | null
    if (overlay === 'adhoc') {
        if (event.key === 'Escape') {
            adhocQuery = ''
            overlay = null
            render()
            return
        }
        if (
            event.key === 'Enter' &&
            target instanceof HTMLInputElement &&
            target.id === 'adhoc-name'
        ) {
            event.preventDefault()
            const name = target.value.trim()
            if (name !== '' && session !== null) {
                session = insertAdhocExercise(session, name, adhocSets)
                adhocQuery = ''
                overlay = null
                render()
            }
            return
        }
    }

    if (event.key === 'Enter' && target instanceof HTMLInputElement && session !== null) {
        if (target.id === 'jog-distance') {
            event.preventDefault()
            document.querySelector<HTMLInputElement>('#jog-minutes')?.focus()
        } else if (target.id === 'jog-minutes') {
            event.preventDefault()
            document.querySelector<HTMLInputElement>('#jog-seconds')?.focus()
        } else if (target.id === 'jog-seconds') {
            event.preventDefault()
            const model = setScreenModel(session)
            if (model !== null && !model.confirmDisabled) {
                ensureAudio()
                session = confirm(session)
                if (session.finished) void releaseWakeLock()
                render()
            }
        }
    }
})

// ---------------------------------------------------------------- boot

async function registerServiceWorker(): Promise<void> {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    try {
        await navigator.serviceWorker.register('./sw.js', { scope: './' })
    } catch (error) {
        console.warn('service worker registration failed', error)
    }
}

async function requestPersistentStorage(): Promise<void> {
    try {
        await navigator.storage?.persist?.()
    } catch {
        // Best effort: a failed request only means the browser may evict us.
    }
}

async function boot(): Promise<void> {
    void clearRestNotification()
    session = null
    overlay = null
    editing = null
    previewOpen = false
    blockOrder = null
    stored = loadSession(store)
    address = loadAddress(store)
    awaitingSend = false

    const result = await loadSnapshot()
    if (!result.ok) {
        app.innerHTML = `
            <div class="shell">
                <header class="shell-header">
                    <span class="shell-title">Guided Session</span>
                    <span class="shell-time">no snapshot</span>
                </header>
                <section class="card error">
                    <span class="card-label">Snapshot unavailable</span>
                    <span class="meta-line">${esc(result.error)}</span>
                </section>
                <p class="shell-note">
                    Run <code>bun run app:publish</code> at the laptop, then reload. The app reads
                    <code>snapshot.json</code> published alongside it.
                </p>
                <button class="pill wide" type="button" data-action="reload">Retry</button>
                ${versionHtml()}
            </div>
        `
        return
    }
    snapshot = result.snapshot
    render()
    // Dev-only shortcuts for screenshots and manual poking. Stripped from
    // production builds: /?start jumps into the set screen, /?finish into the
    // summary with a started session.
    if (import.meta.env.DEV) {
        const params = new URLSearchParams(location.search)
        if (params.has('jog') && stored === null) {
            startJogSessionFromSnapshot()
            if (params.has('finish') && session !== null) {
                session = finish(session)
                render()
            }
        } else if ((params.has('start') || params.has('finish')) && stored === null) {
            startSessionFromSnapshot()
            if (params.has('finish') && session !== null) {
                session = finish(session)
                render()
            }
        }
    }
}

void boot()
void registerServiceWorker()
void requestPersistentStorage()
