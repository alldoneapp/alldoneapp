/**
 * AT-3177 — the first step of "Plan my day": the tasks Anna is sure the user would postpone.
 *
 * Pure (`dailyPlanSuggestions.test.js`). The prediction is made once a night on the server
 * (functions/Tasks/inboxDayPrediction.js) from what the user did with similar tasks on earlier days,
 * and read from today's `users/{uid}/inboxDays/{date}`. It covers the list as it was at midnight, so
 * everything that would keep a task on Today is checked again here against its current state.
 *
 * Two sliders (owner 2026-12-22): from which certainty a task starts ticked (80 % at first) and from which it is still
 * shown, unticked, as a candidate the user can add (50 % at first). `preselect`: in projects where sure
 * predictions rarely hid a task the user then did, the sure rows start ticked, elsewhere unticked. A task of a goal the
 * user worked on yesterday starts unticked everywhere (`continued`). Nothing moves until the user confirms the block.
 */

import { TASK_PRIORITY_MUST_DO, TASK_PRIORITY_SHOULD_DO } from '../TaskPriority'
import { getGoalWork, groupRowsByProject, isForToday, isMilestoneImminent } from './dailyPlanModel'

const PREDICTED_POSTPONE = ['postpone', 'someday']

/** The slider: the least probability (in %) that the user postpones a task anyway. */
export const CERTAINTY_LEVELS = [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]
export const DEFAULT_CERTAINTY = 80 // TRIAGE_THRESHOLD in inboxDayPrediction.js
/** The second slider: from which certainty a task is still shown, unticked. */
export const DEFAULT_SHOW_FROM = CERTAINTY_LEVELS[0]

/** Days that must be measured before anything is suggested; until then the review explains the wait. */
export const MIN_MEASURED_DAYS = 7

/** How many closed days the prediction learned from (at most 28); null when that is not known. */
export const readMeasuredDays = inboxDay => {
    if (!inboxDay || !Array.isArray(inboxDay.tasks) || !Number.isFinite(inboxDay.predictionDays)) return null
    // The night's prediction failed: its 0 does not mean that nothing was measured.
    if (inboxDay.tasks.some(entry => !entry?.prediction)) return null
    return inboxDay.predictionDays
}

/**
 * Whether a project's rows start ticked, as decided by the server at midnight for its sure predictions. A project
 * without a sure one follows the others. Days recorded without the decision (before 2026-12-22) start ticked.
 */
const getProjectPreselect = tasks => {
    const byProject = {}
    let recorded = false
    tasks.forEach(({ key, prediction }) => {
        if (typeof prediction.preselect !== 'boolean') return
        recorded = true
        if (PREDICTED_POSTPONE.includes(prediction.rec)) byProject[key.split(':')[0]] = prediction.preselect
    })
    const fallback = !recorded || Object.values(byProject).some(Boolean)
    return projectId => byProject[projectId] ?? fallback
}

/** `{ [key]: { confidence, preselect } }` of every task from the slider's lowest level on in an inbox-day
 * document; null without one or while too few days are measured. */
export const readPredictions = inboxDay => {
    if (!(readMeasuredDays(inboxDay) >= MIN_MEASURED_DAYS)) return null
    const isPreselected = getProjectPreselect(inboxDay.tasks)
    const predictions = {}
    inboxDay.tasks.forEach(({ key, prediction }) => {
        const confidence = Number(prediction.pTriage) || 0
        if (confidence * 100 < CERTAINTY_LEVELS[0]) return
        if (Array.isArray(prediction.hardLimits) && prediction.hardLimits.length > 0) return
        predictions[key] = { confidence, preselect: isPreselected(key.split(':')[0]) }
    })
    return predictions
}

const isProtectedNow = candidate =>
    candidate.priority === TASK_PRIORITY_MUST_DO ||
    candidate.priority === TASK_PRIORITY_SHOULD_DO ||
    candidate.isFocus ||
    isMilestoneImminent(candidate.milestone)

/**
 * The candidates shown from this certainty (in %): `Map(key → { confidence, preselect, continued, sure })`.
 * `goalWork`: what the user finished yesterday per goal (`countGoalWork`). `sure`: it reaches `tickFrom`, so it may
 * start ticked; below it the task is a candidate the user can add.
 */
export const getSuggestedCandidates = (
    candidates,
    predictions,
    showFrom = DEFAULT_CERTAINTY,
    goalWork = null,
    tickFrom = Math.max(showFrom, DEFAULT_CERTAINTY)
) => {
    const suggested = new Map()
    if (!predictions) return suggested
    candidates.forEach(candidate => {
        const prediction = predictions[candidate.key]
        const percent = prediction ? prediction.confidence * 100 : 0
        if (prediction && percent >= showFrom && !isProtectedNow(candidate))
            suggested.set(candidate.key, {
                ...prediction,
                continued: getGoalWork(candidate, goalWork) > 0,
                sure: percent >= tickFrom,
            })
    })
    return suggested
}

const startsTicked = suggestion => !!suggestion?.sure && !!suggestion.preselect && !suggestion.continued

/** A tick the user set wins; otherwise how the row starts. */
const isTickedKey = (key, suggested, ticks) =>
    Object.prototype.hasOwnProperty.call(ticks, key) ? !!ticks[key] : startsTicked(suggested.get(key))
export const isSuggestionTicked = (row, suggested, ticks = {}) => isTickedKey(row.key, suggested, ticks)

/** What is ticked to be postponed: never proposed as a Must. */
export const getHeldKeys = (suggested, ticks = {}) =>
    new Set([...suggested.keys()].filter(key => isTickedKey(key, suggested, ticks)))

/**
 * The first step's list, per project in display order; without the tasks the user made a Must or a Should
 * (`priorities`: key → priority, coming back from the plan). `{ projects: [{ projectId, rows, tickedCount, preselected }], rows, ticked }`.
 */
export const buildSuggestionView = (
    candidates,
    projectIds,
    suggested,
    { ticks = {}, destinations = {}, priorities = {} } = {}
) => {
    const rows = candidates
        .filter(candidate => suggested.has(candidate.key) && !isForToday(priorities[candidate.key]))
        .map(candidate => ({
            key: candidate.key,
            candidate,
            destinationKey: destinations[candidate.key] || candidate.destinationKey,
        }))
    const isTicked = row => isSuggestionTicked(row, suggested, ticks)
    const projects = groupRowsByProject(rows, projectIds, isTicked).map(project => ({
        ...project,
        preselected: project.rows.some(row => suggested.get(row.key).preselect),
    }))
    return { projects, rows, ticked: rows.filter(isTicked) }
}

/** The callable payload: the ticked rows as postpones, and every offered row for the inbox dataset. */
export const buildSuggestionRequest = (view, suggested) => ({
    tasks: view.ticked.map(row => ({
        projectId: row.candidate.projectId,
        taskId: row.candidate.taskId,
        isObservedTask: row.candidate.isObservedTask,
        decision: 'postpone',
        destinationKey: row.destinationKey,
        confirmSomeday: row.destinationKey === 'someday',
    })),
    offered: view.rows.map(row => ({
        projectId: row.candidate.projectId,
        taskId: row.candidate.taskId,
        preselected: startsTicked(suggested.get(row.key)),
        confidence: suggested.get(row.key).confidence,
        suggestedDestination: row.candidate.destinationKey,
    })),
})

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
