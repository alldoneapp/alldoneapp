'use strict'

const { compareTasksByCalendarPlacement, orderCalendarTasksLast } = require('../shared/calendarTaskOrder')
const { resolveTaskSortIndex } = require('../shared/calendarTaskSortIndex')
const { isTaskOnUserPlate } = require('../shared/focusTaskEligibility')
const {
    SECTION_CALENDAR,
    SECTION_MAIN,
    SECTION_MENTION,
    SECTION_SUGGESTED,
    SECTION_WORKFLOW,
    createTodayTasksPreview,
    slicePreview,
} = require('../shared/todayTasks/todayTasksPreview')

// The server's copies of three rules of the app (functions cannot import app code). The app's are
// getTaskTypeIndex (utils/backends/openTasks.js), sortTasksByPriority (utils/TaskPriority.js) and
// mapTaskData's sort index; __tests__/todayTasksPreviewParity.test.js compares the two.

const PRIORITY_RANK = { must_do: 4, should_do: 3, could_do: 2, do_later: 1 }

function sectionOf(task) {
    if (task.genericData) return SECTION_MENTION
    if ((task.userIds || []).length > 1) return SECTION_WORKFLOW
    if (task.suggestedBy) return SECTION_SUGGESTED
    if (task.calendarData) return SECTION_CALENDAR
    return SECTION_MAIN
}

function sortTasksByPriority(tasks, focusTaskId = null) {
    const rank = task => PRIORITY_RANK[task.priority] || 0
    const isFocus = task => !!focusTaskId && task.id === focusTaskId
    const sorted = [...tasks].sort((a, b) =>
        isFocus(a) !== isFocus(b) ? (isFocus(a) ? -1 : 1) : isFocus(a) ? 0 : rank(b) - rank(a)
    )
    return orderCalendarTasksLast(sorted, focusTaskId)
}

const { buildProjectSections, pickPreviewProjects } = createTodayTasksPreview({
    sectionOf,
    sortTasksByPriority,
    compareTasksByCalendarPlacement,
})

/** The user's own tasks of the "today" query, as the preview under the task pill takes them. */
const toListedTasks = (tasks, userId) =>
    tasks
        .filter(task => !task.inDone && isTaskOnUserPlate(task, userId))
        .map(task => ({ ...task, sortIndex: resolveTaskSortIndex(task.sortIndex, task.calendarData, task.created) }))

/**
 * The tasks of the preview under the task pill in assistant mode, with room for `amount` tasks after
 * the focus task: `[{ projectId, sections: [{ type, hasGoals, goals: [{ goal, tasks }] }] }]`.
 * `projects`: `[{ projectId, tasks }]` in the order of the task list. `loadGoals(projectId)` is only
 * called for projects that are shown and have a task with a goal.
 */
async function buildTodayTaskList({ projects, userId, focusTaskId, amount, loadGoals }) {
    const { needed } = pickPreviewProjects(projects, focusTaskId, amount)
    const built = await Promise.all(
        needed.map(async ({ projectId, tasks }) => ({
            projectId,
            sections: buildProjectSections({
                projectId,
                tasks,
                userId,
                focusTaskId,
                goalData: tasks.some(task => task.parentGoalId) ? await loadGoals(projectId) : null,
            }),
        }))
    )
    return slicePreview(built, focusTaskId, amount)
}

module.exports = { SECTION_MAIN, buildProjectSections, buildTodayTaskList, toListedTasks }
