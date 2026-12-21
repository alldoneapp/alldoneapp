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
import { RULE_YOU, groupRowsByProject, isMilestoneImminent } from './dailyPlanModel'

const PREDICTED_POSTPONE = ['postpone', 'someday']

/** `{ [key]: { confidence, preselect } }` of the sure tasks in an inbox-day document; null without one. */
export const readPredictions = inboxDay => {
    if (!inboxDay || !Array.isArray(inboxDay.tasks)) return null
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

/** Keys the proposal must not fill the day with: what is ticked to be postponed. */
export const getHeldKeys = (suggested, ticks = {}) =>
    new Set([...suggested.keys()].filter(key => isTickedKey(key, suggested, ticks)))

/**
 * The first step's list, per project in display order; without rows the user has put on today's plan
 * (coming back from the review). `{ projects: [{ projectId, rows, tickedCount, preselected }], rows, ticked }`.
 */
export const buildSuggestionView = (summary, projectIds, suggested, ticks = {}) => {
    const rows = summary.rows.filter(row => suggested.has(row.key) && !(row.selected && row.rule === RULE_YOU))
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
