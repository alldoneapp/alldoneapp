import moment from 'moment'

import { toDayNumber } from '../../utils/dailyPlan/dailyThroughput'
import store from './store'

/**
 * In-memory stand-in for applyDailyPlanSecondGen (mode 'must') + the plan record + the undo record. It
 * applies the decisions to the fixture's openTasksMap the way the server writes them (Must and Should set, a Must
 * taken away, a Should only with `priority: 'none'`, everything else untouched) so the Today pill and a second
 * opening can be checked after Apply. A choice that changes no task has no undo record, as on the server.
 */
let plan = null
let status = null
const planListeners = new Set()
const statusListeners = new Set()
const notify = () => {
    planListeners.forEach(listener => listener(plan))
    statusListeners.forEach(listener => listener(status))
}
window.__applyCalls = []

export const getLocalPlanDateKey = () => 'harness-day'

export const applyDailyPlan = async tasks => {
    window.__applyCalls.push(tasks)
    const map = store.getState().openTasksMap
    const next = {}
    Object.keys(map).forEach(projectId => {
        next[projectId] = { ...map[projectId] }
    })
    let changed = 0
    tasks.forEach(item => {
        const task = next[item.projectId][item.taskId]
        const takenAway = task.priority === 'must_do' || (task.priority === 'should_do' && item.priority === 'none')
        const priority = item.decision === 'plan' ? item.priority : takenAway ? 'none' : task.priority
        if (priority === task.priority) return
        next[item.projectId][item.taskId] = { ...task, priority }
        changed++
    })
    store.dispatch({ type: 'harness/openTasksMap', openTasksMap: next })
    const planned = tasks
        .filter(item => item.decision === 'plan')
        .map(item => ({
            key: `${item.projectId}:${item.taskId}`,
            projectId: item.projectId,
            priority: item.priority,
            minutes: item.estimateMinutes,
        }))
    const actionId = changed > 0 ? 'action-1' : null
    plan = {
        localDateKey: getLocalPlanDateKey(),
        actionId,
        planned,
        plannedMinutes: planned.reduce((total, item) => total + item.minutes, 0),
    }
    status = 'applied'
    setTimeout(notify, 50)
    return { success: true, actionId, skipped: [], plannedCount: planned.length }
}

// ?scenario=suggestions (AT-3177): what the nightly prediction left for today. Product and home are
// reliable (ticked), client is not.
export const loadTodayInboxDay = async () => {
    const params = new URLSearchParams(window.location.search)
    if (params.has('measured')) return { tasks: [], predictionDays: Number(params.get('measured')) }
    // ?slow: longer than the dialog once waited (4 s). ?broken: the first read fails.
    if (params.has('slow')) await new Promise(resolve => setTimeout(resolve, 5500))
    if (params.get('scenario') !== 'suggestions') return null
    if (params.has('broken') && !window.__readFailed) {
        window.__readFailed = true
        throw new Error('unavailable')
    }
    const sure = (projectId, index, preselect) => ({
        key: `${projectId}:${projectId}-${index}`,
        prediction: { rec: 'postpone', pTriage: 0.95 - index / 100, preselect, hardLimits: [] },
    })
    return {
        predictionDays: 24,
        tasks: [
            ...[3, 5, 6, 11, 12].map(index => sure('product', index, true)),
            ...[1, 2, 3].map(index => sure('client', index, false)),
            ...[2, 4].map(index => sure('home', index, true)),
            // Shown unticked from 50 %; ticked once "Ticked from" goes down to 60 %.
            ...[7, 8].map(index => ({
                key: `product:product-${index}`,
                prediction: { rec: 'keep', pTriage: 0.6, preselect: false, hardLimits: [] },
            })),
        ],
    }
}

// Finished tasks per day: 30 or 35 on every past day (so any weekday shows 30–35); ?done=12 for today.
// ?nostats: a new user without statistics.
export const loadDoneTasksByDay = async () => {
    const params = new URLSearchParams(window.location.search)
    if (params.has('nostats')) return {}
    const days = { [toDayNumber(moment())]: Number(params.get('done')) || 0 }
    for (let back = 1; back <= 28; back++) days[toDayNumber(moment().subtract(back, 'days'))] = back <= 14 ? 30 : 35
    return days
}

// ?yesterday (AT-3152): two tasks finished for the goal "goal-1" of the product project.
export const loadYesterdaysGoalWork = async () =>
    new URLSearchParams(window.location.search).has('yesterday') ? { 'product:goal-1': 2 } : {}

window.__suggestionCalls = []
export const applyPostponeSuggestions = async request => {
    window.__suggestionCalls.push(request)
    const next = { ...store.getState().openTasksMap }
    request.tasks.forEach(({ projectId, taskId }) => {
        next[projectId] = { ...next[projectId] }
        delete next[projectId][taskId]
    })
    store.dispatch({ type: 'harness/openTasksMap', openTasksMap: next })
    return { success: true, skipped: [] }
}

export const watchDailyPlan = (userId, dateKey, callback) => {
    planListeners.add(callback)
    callback(plan)
    return () => planListeners.delete(callback)
}

export const watchDailyPlanUndoStatus = (userId, actionId, callback) => {
    statusListeners.add(callback)
    callback(status)
    return () => statusListeners.delete(callback)
}
