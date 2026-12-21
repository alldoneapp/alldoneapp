/**
 * In-memory stand-in for the plan record, its undo record and applyDailyPlanSecondGen.
 * `window.__planMode`: 'none' (no plan today), 'active' (5 planned, 2 still open), 'loading' (the
 * record never answers), 'delayed' (no answer for 800 ms, then an active plan).
 */
export const PLAN = {
    actionId: 'action-1',
    planned: ['a', 'b', 'c', 'd', 'e'].map(id => ({
        key: `p-product:${id}`,
        projectId: 'p-product',
        priority: 'must_do',
    })),
}
window.__applyCalls = []
window.__undoCalls = 0

export const getLocalPlanDateKey = () => 'harness-day'

// No prediction, no suggestions step, no statistics.
export const loadTodayInboxDay = async () => null
export const loadDoneTasksByDay = async () => ({})
export const applyPostponeSuggestions = async () => ({ success: true, skipped: [] })

export const applyDailyPlan = async tasks => {
    window.__applyCalls.push(tasks)
    return { success: true, actionId: 'action-1', skipped: [] }
}

export const watchDailyPlan = (userId, dateKey, callback) => {
    const mode = window.__planMode || 'none'
    let timer = null
    if (mode === 'none') callback(null)
    else if (mode === 'active') callback(PLAN)
    else if (mode === 'delayed') timer = setTimeout(() => callback(PLAN), 800)
    return () => clearTimeout(timer)
}

export const watchDailyPlanUndoStatus = (userId, actionId, callback) => {
    callback('applied')
    return () => {}
}

export const undoDailyPlan = async () => {
    window.__undoCalls++
    return { success: true, status: 'undone', skippedOperationCount: 0 }
}
