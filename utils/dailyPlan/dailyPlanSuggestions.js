/**
 * AT-3177 — the postpone step of "Plan my day" in the app. The rules live in
 * functions/shared/dailyPlan/dailyPlanSuggestions.js, shared with the assistant and MCP tools (AT-3354); here are only
 * the two sliders, kept per device.
 */

import {
    CERTAINTY_LEVELS,
    DEFAULT_CERTAINTY,
    DEFAULT_SHOW_FROM,
} from '../../functions/shared/dailyPlan/dailyPlanSuggestions'

export {
    CERTAINTY_LEVELS,
    DEFAULT_CERTAINTY,
    DEFAULT_SHOW_FROM,
    MIN_MEASURED_DAYS,
    readMeasuredDays,
    readPredictions,
    getSuggestedCandidates,
    isSuggestionTicked,
    getHeldKeys,
    buildSuggestionView,
    buildSuggestionRequest,
} from '../../functions/shared/dailyPlan/dailyPlanSuggestions'

const CERTAINTY_KEY = 'dailyPlanCertainty'
const SHOW_FROM_KEY = 'dailyPlanShowFrom'

const load = (key, fallback) => {
    try {
        const stored = Number(window.localStorage.getItem(key))
        return CERTAINTY_LEVELS.includes(stored) ? stored : fallback
    } catch (error) {
        return fallback
    }
}

const store = (key, value) => {
    try {
        window.localStorage.setItem(key, String(value))
    } catch (error) {
        // Private mode: the choice lasts as long as the dialog.
    }
}

/** Both sliders as chosen last on this device; "shown from" never above "ticked from". */
export const loadThresholds = () => {
    const tickFrom = load(CERTAINTY_KEY, DEFAULT_CERTAINTY)
    return { tickFrom, showFrom: Math.min(load(SHOW_FROM_KEY, DEFAULT_SHOW_FROM), tickFrom) }
}

/** One slider moved: the other follows when it would cross it. */
export const changeThreshold = (thresholds, name, value) => {
    const next = { ...thresholds, [name]: value }
    if (name === 'tickFrom' && next.showFrom > value) next.showFrom = value
    if (name === 'showFrom' && next.tickFrom < value) next.tickFrom = value
    store(CERTAINTY_KEY, next.tickFrom)
    store(SHOW_FROM_KEY, next.showFrom)
    return next
}
