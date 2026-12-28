'use strict'

const { NOT_PARENT_GOAL_INDEX, sortGoalTasksGorups } = require('../dailyPlan/goalTaskGroupOrder')
const { buildChronologicalCalendarRuns } = require('./calendarRuns')
const { buildWorkflowTaskGroups } = require('./workflowTaskGroups')

/**
 * Today's tasks under their projects, sections and goals: the preview under the task pill in assistant
 * mode (components/Anna/todayTasksPreview.js) and the iOS widget (functions/IosWidget/). One code for
 * both, so that they cannot show different lists.
 *
 * The app imports this file: no npm packages here. The three rules that the app and the server each
 * have their own copy of are passed in; __tests__/todayTasksPreviewParity.test.js compares the results.
 */

/** How many tasks the preview shows after the focus task, or from the top when there is none. */
const PREVIEW_TASKS = 5

const SECTION_MAIN = 'main'
const SECTION_MENTION = 'mention'
const SECTION_SUGGESTED = 'suggested'
const SECTION_WORKFLOW = 'workflow'
const SECTION_CALENDAR = 'calendar'

const goalKey = task => task.parentGoalId || NOT_PARENT_GOAL_INDEX
// As lodash's orderBy(tasks, 'sortIndex', 'desc'): stable, and a task without an index comes first.
const byList = tasks => {
    const rank = task => (typeof task.sortIndex === 'number' ? task.sortIndex : Infinity)
    return [...tasks].sort((a, b) => (rank(a) === rank(b) ? 0 : rank(b) - rank(a)))
}

const groupBy = (tasks, getKey) => {
    const groups = {}
    tasks.forEach(task => {
        const key = getKey(task)
        if (!groups[key]) groups[key] = []
        groups[key].push(task)
    })
    return groups
}

/**
 * Tasks under their goals in the list's order (`sortGoalTasksGorups`: milestone, goals board, own goals
 * first, general tasks last). Like MainSection, a goal without a position (goals not loaded, goal gone)
 * leaves its tasks to the general ones. `pinnedTaskId`: that task's group goes to the top.
 */
const groupByGoal = ({ projectId, tasks, assigneeId, goalData, sortTasks, pinnedTaskId = null }) => {
    const { openMilestones, doneMilestones, goalsById } = goalData || {}
    const groups = Object.entries(groupBy(byList(tasks), goalKey))
    const positions = sortGoalTasksGorups(projectId, openMilestones, doneMilestones, goalsById, assigneeId, groups) || {
        [NOT_PARENT_GOAL_INDEX]: 0,
    }

    const placed = groups.filter(([goalId]) => goalId !== NOT_PARENT_GOAL_INDEX && positions[goalId] !== undefined)
    placed.sort((a, b) => positions[a[0]] - positions[b[0]])
    const general = [
        ...groups.filter(([goalId]) => goalId === NOT_PARENT_GOAL_INDEX),
        ...groups.filter(([goalId]) => goalId !== NOT_PARENT_GOAL_INDEX && positions[goalId] === undefined),
    ].flatMap(([, goalTasks]) => goalTasks)
    if (general.length > 0) placed.push([NOT_PARENT_GOAL_INDEX, general])

    const pinned = pinnedTaskId && placed.find(([, goalTasks]) => goalTasks.some(task => task.id === pinnedTaskId))
    if (pinned) placed.unshift(...placed.splice(placed.indexOf(pinned), 1))

    return placed.map(([goalId, goalTasks]) => ({
        key: goalId,
        goal: goalsById?.[goalId] || null,
        tasks: sortTasks(goalTasks),
    }))
}

/**
 * `sectionOf(task)`: one of the SECTION_ constants. `sortTasksByPriority(tasks, focusTaskId)` and
 * `compareTasksByCalendarPlacement(a, b)`: the task list's order.
 */
function createTodayTasksPreview({ sectionOf, sortTasksByPriority, compareTasksByCalendarPlacement }) {
    /**
     * One project's tasks for today as the task list shows them: `[{ type, key, goals: [{ key, goal, tasks }] }]`.
     * Sections in the order of TasksSections, goals and tasks inside them with the list's own rules; a
     * section's tasks without a goal have `goal: null`.
     */
    function buildProjectSections({ projectId, tasks, userId, focusTaskId = null, goalData = null }) {
        const byType = groupBy(tasks, sectionOf)
        const byPriority = list => sortTasksByPriority(list, focusTaskId)
        const sections = []
        const add = (type, key, sectionTasks, options = {}) =>
            sections.push({
                type,
                key,
                goals: groupByGoal({
                    projectId,
                    tasks: sectionTasks,
                    assigneeId: userId,
                    goalData,
                    sortTasks: byPriority,
                    ...options,
                }),
            })

        if (byType[SECTION_MAIN]) add(SECTION_MAIN, 'main', byType[SECTION_MAIN], { pinnedTaskId: focusTaskId })
        if (byType[SECTION_MENTION]) add(SECTION_MENTION, 'mention', byType[SECTION_MENTION])
        Object.entries(groupBy(byList(byType[SECTION_SUGGESTED] || []), task => task.suggestedBy)).forEach(
            ([suggestedBy, suggested]) => add(SECTION_SUGGESTED, `suggested-${suggestedBy}`, suggested)
        )

        // One group per workflow step, in the list's order of the steps; its tasks are not sorted by priority.
        const byStep = groupBy(byType[SECTION_WORKFLOW] || [], task => String((task.stepHistory || []).slice(-1)[0]))
        const steps = Object.fromEntries(
            Object.entries(byStep).map(([stepId, stepTasks]) => [stepId, groupBy(byList(stepTasks), goalKey)])
        )
        buildWorkflowTaskGroups(steps).forEach(([assigneeId, goals], index) =>
            add(
                SECTION_WORKFLOW,
                `workflow-${index}`,
                goals.flatMap(([, goalTasks]) => goalTasks),
                { assigneeId, sortTasks: list => list }
            )
        )

        // Meetings follow the clock, so a goal can head more than one run of them.
        const meetings = Object.entries(groupBy(byList(byType[SECTION_CALENDAR] || []), goalKey))
        if (meetings.length > 0) {
            sections.push({
                type: SECTION_CALENDAR,
                key: 'calendar',
                goals: buildChronologicalCalendarRuns(meetings, compareTasksByCalendarPlacement).map(
                    ({ key, goalId, taskList }) => ({
                        key,
                        goal: goalData?.goalsById?.[goalId] || null,
                        tasks: taskList,
                    })
                ),
            })
        }
        return sections
    }

    /**
     * How many of the ordered projects (`[{ projectId, tasks }]`, `tasks: null` while loading) the preview
     * needs, so that it reads goals only for those. `complete` is false while one of them is still loading.
     */
    function pickPreviewProjects(projects, focusTaskId = null, amount = PREVIEW_TASKS) {
        const needed = []
        let found = 0
        for (const { projectId, tasks } of projects) {
            if (found > amount) break
            if (!tasks) return { needed, complete: false }
            if (tasks.length === 0) continue
            needed.push({ projectId, tasks })
            // Only in the main section does the focus task lead the project. Elsewhere (a meeting, a workflow
            // task) any number of tasks can stand before it, so this project alone may not be enough.
            const focus = tasks.find(task => task.id === focusTaskId)
            found += focus && sectionOf(focus) !== SECTION_MAIN ? 1 : tasks.length
        }
        return { needed, complete: true }
    }

    return { buildProjectSections, pickPreviewProjects }
}

/**
 * The part of the list the preview shows: the focus task and the PREVIEW_TASKS after it, or the first
 * ones without a focus task. Close to the end of the list it starts earlier, so it still fills up.
 * Returns the same nesting with only those tasks; `hasGoals` tells whether the whole section has goals
 * (the list heads its general tasks only then).
 */
function slicePreview(projects, focusTaskId = null, amount = PREVIEW_TASKS) {
    const ids = projects.flatMap(({ projectId, sections }) =>
        sections.flatMap(({ goals }) => goals.flatMap(({ tasks }) => tasks.map(task => `${projectId}:${task.id}`)))
    )
    const focusIndex = focusTaskId ? ids.findIndex(id => id.endsWith(`:${focusTaskId}`)) : -1
    const size = focusIndex < 0 ? amount : amount + 1
    const start = focusIndex < 0 ? 0 : Math.max(0, Math.min(focusIndex, ids.length - size))
    const shown = new Set(ids.slice(start, start + size))

    return projects
        .map(({ projectId, sections }) => ({
            projectId,
            sections: sections
                .map(section => ({
                    ...section,
                    hasGoals: section.goals.some(({ goal }) => goal),
                    goals: section.goals
                        .map(group => ({
                            ...group,
                            tasks: group.tasks.filter(task => shown.has(`${projectId}:${task.id}`)),
                        }))
                        .filter(({ tasks }) => tasks.length > 0),
                }))
                .filter(({ goals }) => goals.length > 0),
        }))
        .filter(({ sections }) => sections.length > 0)
}

module.exports = {
    PREVIEW_TASKS,
    SECTION_CALENDAR,
    SECTION_MAIN,
    SECTION_MENTION,
    SECTION_SUGGESTED,
    SECTION_WORKFLOW,
    createTodayTasksPreview,
    slicePreview,
}
