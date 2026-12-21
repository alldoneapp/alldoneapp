/**
 * AT-3177 — the first step of "Plan my day": the tasks Anna is sure the user would postpone.
 *
 * Pure (`dailyPlanSuggestions.test.js`). The prediction is made once a night on the server
 * (functions/Tasks/inboxDayPrediction.js) from what the user did with similar tasks on earlier days,
 * and read from today's `users/{uid}/inboxDays/{date}`. It covers the list as it was at midnight, so
 * everything that would keep a task on Today is checked again here against its current state.
 *
 * `preselect` comes from the server: such predictions rarely hid a task the user then did in that
 * project. Other sure tasks are offered unticked. Nothing moves until the user confirms the block.
 */

import { TASK_PRIORITY_MUST_DO, TASK_PRIORITY_SHOULD_DO } from '../TaskPriority'
import { groupRowsByProject, isMilestoneImminent } from './dailyPlanModel'

const PREDICTED_POSTPONE = ['postpone', 'someday']

/** Days that must be measured before anything is suggested; until then the review explains the wait. */
export const MIN_MEASURED_DAYS = 7

/** How many closed days the prediction learned from (at most 28); null when that is not known. */
export const readMeasuredDays = inboxDay => {
    if (!inboxDay || !Array.isArray(inboxDay.tasks) || !Number.isFinite(inboxDay.predictionDays)) return null
    // The night's prediction failed: its 0 does not mean that nothing was measured.
    if (inboxDay.tasks.some(entry => !entry?.prediction)) return null
    return inboxDay.predictionDays
}

/** `{ [key]: { confidence, preselect } }` of the sure tasks in an inbox-day document; null without one or
 * while too few days are measured. */
export const readPredictions = inboxDay => {
    if (!(readMeasuredDays(inboxDay) >= MIN_MEASURED_DAYS)) return null
    const predictions = {}
    inboxDay.tasks.forEach(entry => {
        const prediction = entry?.prediction
        // `preselect` is missing on days recorded before the block existed: nothing to offer yet.
        if (!prediction || !PREDICTED_POSTPONE.includes(prediction.rec) || typeof prediction.preselect !== 'boolean') {
            return
        }
        if (Array.isArray(prediction.hardLimits) && prediction.hardLimits.length > 0) return
        predictions[entry.key] = { confidence: Number(prediction.conf) || 0, preselect: prediction.preselect }
    })
    return predictions
}

const isProtectedNow = candidate =>
    candidate.priority === TASK_PRIORITY_MUST_DO ||
    candidate.priority === TASK_PRIORITY_SHOULD_DO ||
    candidate.isFocus ||
    isMilestoneImminent(candidate.milestone)

/** The candidates that belong into the block right now: `Map(key → { confidence, preselect })`. */
export const getSuggestedCandidates = (candidates, predictions) => {
    const suggested = new Map()
    if (!predictions) return suggested
    candidates.forEach(candidate => {
        const prediction = predictions[candidate.key]
        if (prediction && !isProtectedNow(candidate)) suggested.set(candidate.key, prediction)
    })
    return suggested
}

/** A tick the user set wins; otherwise the preselection. */
const isTickedKey = (key, suggested, ticks) =>
    Object.prototype.hasOwnProperty.call(ticks, key) ? !!ticks[key] : !!suggested.get(key)?.preselect
export const isSuggestionTicked = (row, suggested, ticks = {}) => isTickedKey(row.key, suggested, ticks)

/** What is ticked to be postponed: never proposed as a Must. */
export const getHeldKeys = (suggested, ticks = {}) =>
    new Set([...suggested.keys()].filter(key => isTickedKey(key, suggested, ticks)))

/**
 * The first step's list, per project in display order; without the tasks the user made a Must (coming back
 * from the plan). `{ projects: [{ projectId, rows, tickedCount, preselected }], rows, ticked }`.
 */
export const buildSuggestionView = (
    candidates,
    projectIds,
    suggested,
    { ticks = {}, destinations = {}, must = {} } = {}
) => {
    const rows = candidates
        .filter(candidate => suggested.has(candidate.key) && !must[candidate.key])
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
        preselected: suggested.get(row.key).preselect,
        confidence: suggested.get(row.key).confidence,
        suggestedDestination: row.candidate.destinationKey,
    })),
})
