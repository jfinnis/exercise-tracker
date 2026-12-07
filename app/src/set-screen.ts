import type { RemainingBlock } from './session.ts'
import type { SetViewModel } from './view.ts'

/**
 * Variant A, "Focused Stack" (the prototype verdict): one dominant screen per
 * set — did-last strip, oversized exercise name, dimmed last-session line,
 * weight and reps steppers, full-width Confirm, up-next strip — with the
 * exceptions and the completed-set log behind an actions drawer.
 *
 * Templates only; every interaction is delegated through `data-action` and
 * handled by the controller in `main.ts`.
 */

export type Overlay = 'actions' | 'substitute' | 'adhoc' | 'history' | 'keypad' | 'reorder' | null

export interface RenderOptions {
    overlay: Overlay
    /** Candidate exercises for substitute / ad-hoc. */
    catalog: string[]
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
    return `
        <header class="topbar">
            <div class="clock-cluster">
                <span class="clock ${view.paused ? 'paused' : ''}" id="clock">${view.clock}</span>
                <button class="pill ${view.paused ? 'active' : ''}" type="button" data-action="pause">
                    ${view.paused ? '▶ Resume' : '⏸ Pause'}
                </button>
            </div>
            <span class="topbar-ctx">W${view.week} · ${esc(view.routine)}</span>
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
                        ✎ Completed sets (${view.completedCount})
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
        return `
            <div class="backdrop top" data-action="overlay-close">
                <div class="sheet" data-action="noop">
                    <h3>Insert a one-off exercise</h3>
                    <input id="adhoc-name" class="keypad-input" inputmode="text"
                        enterkeyhint="done" autocomplete="off" placeholder="Exercise name" />
                    <div class="adhoc-row">
                        <button class="pill" type="button" data-action="overlay-close">Cancel</button>
                        <button class="primary" type="button" data-action="adhoc-submit">Insert 3 sets</button>
                    </div>
                    <div class="drawer-sub">Or pick a recent one:</div>
                    ${drawerButtons(['Plank', 'Crunches', 'Leg Raise', 'Situp'], 'adhoc')}
                </div>
            </div>
        `
    }

    // history
    return `
        <div class="backdrop" data-action="overlay-close">
            <div class="sheet" data-action="noop">
                <h3>Completed sets (${view.completedCount})</h3>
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
                ${view.history.length > 0 ? '<button class="drawer-btn warn" type="button" data-action="undo">↶ Undo last confirmed set</button>' : ''}
                <button class="pill wide" type="button" data-action="overlay-close">Close</button>
            </div>
        </div>
    `
}

export function setScreenHtml(view: SetViewModel, options: RenderOptions): string {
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
                    <span>Block ${view.block} · Set <strong>${view.setNum} of ${view.totalSets}</strong></span>
                </div>

                <div class="name-row">
                    <h1 class="name">${esc(view.exercise)}</h1>
                    <button class="pill" type="button" data-action="actions">Actions ⋯</button>
                </div>

                <div class="last">
                    ${view.lastSession === null ? 'No recent history' : `Last session: ${esc(view.lastSession)}`}
                </div>
                ${view.dropNotice === null ? '' : `<div class="drop">↓ ${esc(view.dropNotice)}</div>`}

                ${weightBlock(view)}
                ${repsBlock(view)}

                <button class="confirm" type="button" data-action="confirm" ${view.confirmDisabled ? 'disabled' : ''}>
                    ${view.confirmLabel}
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
