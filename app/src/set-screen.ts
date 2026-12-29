import type { RemainingBlock } from './session.ts'
import type { AdhocCandidate, JogControlModel, SetViewModel } from './view.ts'

/**
 * Variant A, "Focused Stack" (the prototype verdict): one dominant screen per
 * set — did-last strip, oversized exercise name, dimmed last-session line,
 * weight and reps steppers (or treadmill distance/time fields for Jog),
 * full-width Confirm, up-next strip — with exceptions and the completed log
 * behind an actions drawer.
 *
 * Templates only; every interaction is delegated through `data-action` and
 * handled by the controller in `main.ts`.
 */

export type Overlay = 'actions' | 'substitute' | 'adhoc' | 'history' | 'keypad' | 'reorder' | null

export interface RenderOptions {
    overlay: Overlay
    /** Candidate exercises for substitute. */
    catalog: string[]
    /** State and candidates for the ad-hoc exercise picker. */
    adhoc?: {
        query: string
        sets: number
        candidates: readonly AdhocCandidate[]
    }
    /** Remaining blocks for the mid-session reorder sheet. */
    reorder?: RemainingBlock[]
    /** Keypad prefill and heading. */
    keypad?: { title: string; value: string; numeric: boolean }
}

function esc(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
}

function topbar(view: SetViewModel): string {
    if (view.isJogSession) {
        return `
            <header class="topbar">
                <span class="topbar-mode">Jogging Session</span>
                <button class="hold" type="button" id="done">
                    <span class="hold-fill" id="done-fill"></span>
                    <span class="hold-label">Hold: Done</span>
                </button>
            </header>
        `
    }
    return `
        <header class="topbar">
            <div class="clock-cluster">
                <span class="clock ${view.paused ? 'paused' : ''}" id="clock">${view.clock}</span>
                <button class="pill ${view.paused ? 'active' : ''}" type="button" data-action="pause">
                    ${view.paused ? '▶ Resume' : '⏸ Pause'}
                </button>
            </div>
            <span class="topbar-ctx">W${view.week ?? ''} · ${esc(view.routine ?? '')}</span>
            <button class="hold" type="button" id="done">
                <span class="hold-fill" id="done-fill"></span>
                <span class="hold-label">Hold: Done</span>
            </button>
        </header>
    `
}

function restbar(view: SetViewModel): string {
    if (view.rest === null) return ''
    return `
        <div class="restbar ${view.rest.done ? 'done' : ''}">
            <span>${view.rest.done ? '✓ Rest complete — go when ready' : 'Rest countdown'}</span>
            <span class="rest-actions">
                <span class="rest-time" id="rest-time">${view.rest.remaining}</span>
                <button class="rest-btn" type="button" data-action="rest+15">+15s</button>
                <button class="rest-btn" type="button" data-action="rest-skip">Skip</button>
            </span>
        </div>
    `
}

function holdBlock(view: SetViewModel): string {
    const hold = view.holdTimer
    if (hold === null) return ''
    return `
        <div class="hold-control" id="hold-control" data-phase="${hold.phase}">
            <div class="hold-head">
                <div class="control-label">Hold</div>
                <div class="control-sub">${esc(hold.status)}</div>
            </div>
            <div class="hold-time" id="hold-time">${esc(hold.display)}</div>
            <button class="hold-toggle" type="button" data-action="${hold.action}">${esc(hold.actionLabel)}</button>
        </div>
    `
}

function weightBlock(view: SetViewModel): string {
    if (view.kind === 'bodyweight') {
        return `
            <div class="control">
                <div>
                    <div class="control-label">Load</div>
                    <div class="control-sub">no weight recorded</div>
                </div>
                <div class="bodyweight">bw</div>
            </div>
        `
    }
    const unit = view.weightUnit === 's' ? 'sec' : 'lb'
    return `
        <div class="control">
            <div>
                <div class="control-label">${view.kind === 'hold' ? 'Hold' : 'Weight'}</div>
                <div class="control-sub">tap to edit</div>
            </div>
            <div class="stepper">
                <button class="step" type="button" data-action="weight-down">−${view.incrementDown}</button>
                <button class="value" type="button" data-action="edit-weight" title="Tap to type a weight">
                    ${view.weight ?? '—'}<small>${unit}</small>
                </button>
                <button class="step" type="button" data-action="weight-up">+${view.incrementUp}</button>
            </div>
        </div>
    `
}

function repsBlock(view: SetViewModel): string {
    if (view.kind === 'hold') return ''
    return `
        <div class="control">
            <div>
                <div class="control-label">Reps</div>
                <div class="control-sub">aim ${view.repsMin}–${view.repsMax}</div>
            </div>
            <div class="stepper">
                <button class="step" type="button" data-action="reps-down">−1</button>
                <button class="value" type="button" data-action="edit-reps" title="Tap to type reps">${view.reps}</button>
                <button class="step" type="button" data-action="reps-up">+1</button>
            </div>
        </div>
    `
}

function drawerButtons(names: string[], action: string, limit = 80): string {
    return names
        .slice(0, limit)
        .map(
            name => `
            <button class="drawer-btn" type="button" data-action="${action}" data-name="${esc(name)}">
                ${esc(name)}
            </button>`
        )
        .join('')
}

export function adhocListHtml(candidates: readonly AdhocCandidate[], limit = 40): string {
    if (candidates.length === 0) {
        return '<div class="drawer-sub">No matching catalog exercises — tap Insert to add as typed.</div>'
    }
    return candidates
        .slice(0, limit)
        .map(
            item => `
            <button class="drawer-btn" type="button" data-action="adhoc" data-name="${esc(item.name)}">
                <span>${esc(item.name)}</span>
                ${item.lastSession === null ? '' : `<small class="mono">${esc(item.lastSession)}</small>`}
            </button>`
        )
        .join('')
}

function jogControls(jog: JogControlModel): string {
    return `
        <label class="control" for="jog-distance">
            <div>
                <div class="control-label">Distance</div>
                <div class="control-sub">miles from treadmill</div>
            </div>
            <div class="jog-field">
                <input id="jog-distance" class="jog-input" type="text" inputmode="decimal"
                    enterkeyhint="next" autocomplete="off" placeholder="0.00"
                    value="${esc(jog.distanceInput)}" />
                <span class="jog-unit">mi</span>
            </div>
        </label>
        <div class="control">
            <label for="jog-minutes">
                <div class="control-label">Time</div>
                <div class="control-sub">mm : ss from treadmill</div>
            </label>
            <div class="jog-time">
                <input id="jog-minutes" class="jog-input jog-time-part" type="text"
                    inputmode="numeric" enterkeyhint="next" autocomplete="off" placeholder="00"
                    aria-label="Minutes" value="${esc(jog.minutesInput)}" />
                <span class="jog-colon">:</span>
                <input id="jog-seconds" class="jog-input jog-time-part" type="text"
                    inputmode="numeric" enterkeyhint="done" autocomplete="off" placeholder="00"
                    aria-label="Seconds" value="${esc(jog.secondsInput)}" />
            </div>
        </div>
        <div class="jog-pace ${jog.pace === null ? 'empty' : ''}" id="jog-pace">
            ${jog.pace === null ? 'Enter distance and time from treadmill' : `Pace · ${esc(jog.pace)}`}
        </div>
    `
}

function overlay(view: SetViewModel, options: RenderOptions): string {
    if (options.overlay === null) return ''

    if (options.overlay === 'keypad' && options.keypad !== undefined) {
        return `
            <div class="backdrop top" data-action="overlay-close">
                <div class="sheet keypad" data-action="noop">
                    <h3>${esc(options.keypad.title)}</h3>
                    <input id="keypad-input" class="keypad-input"
                        inputmode="${options.keypad.numeric ? 'numeric' : 'text'}"
                        enterkeyhint="done" autocomplete="off" value="${esc(options.keypad.value)}" />
                    <div class="keypad-actions">
                        <button class="pill" type="button" data-action="overlay-close">Cancel</button>
                        <button class="primary" type="button" data-action="keypad-ok">Set</button>
                    </div>
                </div>
            </div>
        `
    }

    if (options.overlay === 'actions') {
        if (view.jog !== null) {
            return `
                <div class="backdrop" data-action="overlay-close">
                    <div class="sheet" data-action="noop">
                        <h3>Actions for Jog</h3>
                        <button class="drawer-btn" type="button" data-action="open-adhoc">＋ Insert ad-hoc exercise</button>
                        <button class="drawer-btn" type="button" data-action="history">
                            ✎ Completed (${view.completedCount})
                        </button>
                        <button class="drawer-btn danger" type="button" data-action="skip">✕ Skip Jog today</button>
                        <button class="pill wide" type="button" data-action="overlay-close">Cancel</button>
                    </div>
                </div>
            `
        }
        return `
            <div class="backdrop" data-action="overlay-close">
                <div class="sheet" data-action="noop">
                    <h3>Actions for ${esc(view.exercise)}</h3>
                    <button class="drawer-btn" type="button" data-action="open-substitute">⇄ Substitute exercise</button>
                    ${
                        (options.reorder?.length ?? 0) > 1
                            ? '<button class="drawer-btn" type="button" data-action="open-reorder">↕ Reorder remaining blocks</button>'
                            : ''
                    }
                    <button class="drawer-btn" type="button" data-action="open-adhoc">＋ Insert ad-hoc exercise</button>
                    <button class="drawer-btn danger" type="button" data-action="skip">✕ Skip ${esc(view.exercise)} today</button>
                    <button class="drawer-btn" type="button" data-action="history">
                        ✎ Completed (${view.completedCount})
                    </button>
                    <button class="pill wide" type="button" data-action="overlay-close">Cancel</button>
                </div>
            </div>
        `
    }

    if (options.overlay === 'reorder') {
        const blocks = options.reorder ?? []
        return `
            <div class="backdrop" data-action="overlay-close">
                <div class="sheet" data-action="noop">
                    <h3>Reorder remaining blocks</h3>
                    <span class="meta-line">Move whole blocks with the arrows. Exercises within a block stay together.</span>
                    ${
                        blocks.length === 0
                            ? '<span class="drawer-sub">No blocks left.</span>'
                            : blocks
                                  .map(
                                      (block, position) => `
                        <div class="preview-block">
                            <div class="preview-head">
                                <span>Block ${block.block} · ${block.sets} × ${block.repsMin}–${block.repsMax}${
                                    block.inProgress ? ' · in progress' : ''
                                }</span>
                                <span class="preview-controls">
                                    <button class="preview-move" type="button" data-action="session-block-up"
                                        data-block-pos="${position}" aria-label="Move block ${block.block} earlier"
                                        ${position === 0 ? 'disabled' : ''}>↑</button>
                                    <button class="preview-move" type="button" data-action="session-block-down"
                                        data-block-pos="${position}" aria-label="Move block ${block.block} later"
                                        ${position === blocks.length - 1 ? 'disabled' : ''}>↓</button>
                                </span>
                            </div>
                            ${block.exercises.map(exercise => `<div class="preview-ex">${esc(exercise)}</div>`).join('')}
                        </div>
                    `
                                  )
                                  .join('')
                    }
                    <button class="pill wide" type="button" data-action="overlay-close">Done</button>
                </div>
            </div>
        `
    }

    if (options.overlay === 'substitute') {
        const candidates = options.catalog.filter(name => name !== view.exercise)
        return `
            <div class="backdrop" data-action="overlay-close">
                <div class="sheet" data-action="noop">
                    <h3>Substitute ${esc(view.exercise)} with…</h3>
                    ${drawerButtons(candidates, 'substitute')}
                    <button class="pill wide" type="button" data-action="overlay-close">Cancel</button>
                </div>
            </div>
        `
    }

    if (options.overlay === 'adhoc') {
        const adhoc = options.adhoc ?? { query: '', sets: 3, candidates: [] }
        return `
            <div class="backdrop top" data-action="overlay-close">
                <div class="sheet" data-action="noop">
                    <h3>Insert a one-off exercise</h3>
                    <input id="adhoc-name" class="keypad-input adhoc-input" inputmode="text"
                        enterkeyhint="done" autocomplete="off"
                        placeholder="Filter or type exercise name"
                        value="${esc(adhoc.query)}" />
                    <div class="adhoc-sets-row">
                        <span class="drawer-sub">Sets:</span>
                        <div class="adhoc-sets-pills">
                            ${[2, 3, 4, 5]
                                .map(
                                    count => `
                                <button class="pill ${adhoc.sets === count ? 'selected' : ''}" type="button"
                                    data-action="adhoc-sets" data-sets="${count}">${count}</button>`
                                )
                                .join('')}
                        </div>
                    </div>
                    <div class="adhoc-row">
                        <button class="pill" type="button" data-action="overlay-close">Cancel</button>
                        <button class="primary" id="adhoc-submit" type="button" data-action="adhoc-submit"
                            ${adhoc.query.trim() === '' ? 'disabled' : ''}>
                            Insert ${adhoc.sets} sets
                        </button>
                    </div>
                    <div class="drawer-sub" id="adhoc-pick-label">Or pick an exercise (${adhoc.sets} sets):</div>
                    <div class="adhoc-list" id="adhoc-list">
                        ${adhocListHtml(adhoc.candidates)}
                    </div>
                </div>
            </div>
        `
    }

    // history
    return `
        <div class="backdrop" data-action="overlay-close">
            <div class="sheet" data-action="noop">
                <h3>Completed (${view.completedCount})</h3>
                ${
                    view.history.length === 0
                        ? '<div class="drawer-sub">Nothing confirmed yet.</div>'
                        : view.history
                              .map(
                                  entry => `
                        <button class="drawer-btn" type="button" data-action="edit-set" data-index="${entry.index}">
                            <span>${esc(entry.label)}</span>
                            <small class="mono">${esc(entry.token)} ✎</small>
                        </button>`
                              )
                              .join('')
                }
                ${view.history.length > 0 ? '<button class="drawer-btn warn" type="button" data-action="undo">↶ Undo last confirmed</button>' : ''}
                <button class="pill wide" type="button" data-action="overlay-close">Close</button>
            </div>
        </div>
    `
}

export function setScreenHtml(view: SetViewModel, options: RenderOptions): string {
    const metaLabel =
        view.jog !== null
            ? '<span>Treadmill · <strong>Distance &amp; Time</strong></span>'
            : view.isJogSession
              ? `<span>Ad-hoc · Set <strong>${view.setNum} of ${view.totalSets}</strong></span>`
              : `<span>Block ${view.block} · Set <strong>${view.setNum} of ${view.totalSets}</strong></span>`

    const lastLine =
        view.jog !== null
            ? view.jog.lastJog === null
                ? 'No recent jog history'
                : `Last jog: ${esc(view.jog.lastJog)}`
            : view.lastSession === null
              ? 'No recent history'
              : `Last session: ${esc(view.lastSession)}`

    return `
        ${topbar(view)}
        ${restbar(view)}
        <div class="screen">
            <button class="strip" type="button" data-action="history">
                <span class="strip-main">
                    <span class="tag">Did last · </span>
                    <strong>${esc(view.lastCompleted ?? 'None yet')}</strong>
                </span>
                <span class="strip-side">✎ ${view.completedCount}</span>
            </button>

            <div class="main">
                <div class="meta">
                    ${metaLabel}
                </div>

                <div class="name-row">
                    <h1 class="name">${esc(view.exercise)}</h1>
                    <button class="pill" type="button" data-action="actions">Actions ⋯</button>
                </div>

                <div class="last">
                    ${lastLine}
                </div>
                ${view.dropNotice === null ? '' : `<div class="drop">↓ ${esc(view.dropNotice)}</div>`}

                ${
                    view.jog !== null
                        ? jogControls(view.jog)
                        : view.kind === 'hold'
                          ? holdBlock(view)
                          : `${weightBlock(view)}${repsBlock(view)}`
                }

                <button class="confirm" id="confirm-btn" type="button" data-action="confirm" ${view.confirmDisabled ? 'disabled' : ''}>
                    ${esc(view.confirmLabel)}
                </button>
            </div>

            <button class="strip" type="button" data-action="actions">
                <span class="strip-main">
                    <span class="tag">Up next · </span>
                    <strong>${esc(view.upNext ?? 'Finish session')}</strong>
                </span>
                <span class="strip-side">${view.restAfterS > 0 ? `${view.restAfterS}s rest` : 'no rest'}</span>
            </button>
        </div>
        ${overlay(view, options)}
    `
}
