'use strict'

// The reasoning is in components/TaskListView/OpenTasksView/calendarSectionGrouping.js.

/**
 * Flatten `[[goalId, tasks], …]` into chronologically-ordered runs of consecutive same-goal tasks.
 *
 * Returns `[{ goalId, taskList, goalIndex, occurrence, key }]`. Pure and allocation-only — safe to
 * call on every render. `compareTasksByCalendarPlacement` is passed in because the app and the server
 * each have their own copy of it (utils/CalendarTaskOrder.js, ../calendarTaskOrder.js).
 */
const buildChronologicalCalendarRuns = (calendarEvents, compareTasksByCalendarPlacement) => {
    if (!Array.isArray(calendarEvents)) return []

    const entries = []
    calendarEvents.forEach((goalTasksData, goalIndex) => {
        if (!Array.isArray(goalTasksData)) return
        const goalId = goalTasksData[0]
        const taskList = goalTasksData[1]
        if (!Array.isArray(taskList)) return

        taskList.forEach(task => {
            if (!task) return
            entries.push({ goalId, goalIndex, task, arrivalIndex: entries.length })
        })
    })

    entries.sort(
        (a, b) =>
            compareTasksByCalendarPlacement(a.task, b.task) ||
            a.goalIndex - b.goalIndex ||
            a.arrivalIndex - b.arrivalIndex
    )

    const runs = []
    // How many runs of each goal have been emitted so far. A Map, not an object literal: a goal id
    // is arbitrary user-facing data and `__proto__` as a key would corrupt a plain object.
    const runsPerGoalId = new Map()

    entries.forEach(({ goalId, goalIndex, task }) => {
        const currentRun = runs[runs.length - 1]
        if (currentRun && currentRun.goalId === goalId) {
            currentRun.taskList.push(task)
            return
        }

        const occurrence = runsPerGoalId.has(goalId) ? runsPerGoalId.get(goalId) + 1 : 0
        runsPerGoalId.set(goalId, occurrence)

        runs.push({
            goalId,
            goalIndex,
            occurrence,
            // Stable across renders while the goal keeps the same number of runs, so React does not
            // remount a goal card (and re-open its goal watcher) on every calendar snapshot.
            key: `${goalId}#${occurrence}`,
            taskList: [task],
        })
    })

    return runs
}

module.exports = { buildChronologicalCalendarRuns }
