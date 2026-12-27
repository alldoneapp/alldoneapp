'use strict'

/**
 * AT-3142 — "Plan my day": Anna proposes today's Must tasks, the user changes them with one tap per task.
 *
 * One implementation for the dialog and for the assistant and MCP tools (AT-3354): the app takes it through
 * `utils/dailyPlan/dailyPlanModel.js`, the server through `functions/Tasks/dayPlanProposal.js`. Plain CommonJS
 * without moment: every function that needs a calendar day takes `toLocal` (ms → a moment in the user's time
 * zone; `moment` itself in the app).
 *
 * Pure, no Firestore and no React (`utils/dailyPlan/dailyPlanModel.test.js`). The modal (`components/TaskListView/DailyPlan/`)
 * feeds it a FROZEN snapshot of the Today tasks taken when it opens, so the list never re-flows under the
 * user while they review; the server (`functions/Tasks/dailyPlanService.js`) re-checks every task.
 *
 * Rules (product owner, 2026-12-21; docs/claude/daily-plan.md):
 *   - Your own Must tasks and the focus task are always in. Anna fills up to MUST_COUNT with milestones
 *     at risk first, then at most CONTINUED_COUNT tasks of goals the user worked on yesterday, then in the
 *     user's project-list order (sidebar, `sortIndexByUser`); inside a project: Should → Could → none,
 *     then the nearer goal milestone, then FEWER postpones, then the list order. No time budget and no
 *     estimates.
 *   - Do later tasks, observed tasks (their priority is the owner's) and what is ticked to be postponed
 *     are never proposed.
 *   - Meetings (calendar tasks) are neither listed nor counted.
 *   - Postponing what is left happens in the normal lists; only the tasks Anna is sure about are offered
 *     as a first step (dailyPlanSuggestions.js).
 */

const { hasPostponeStep } = require('../postponeLadder')
const { sortGoalTasksGorups } = require('./goalTaskGroupOrder')

// The stored values, as in utils/TaskPriority.js.
const TASK_PRIORITY_NONE = 'none'
const TASK_PRIORITY_DO_LATER = 'do_later'
const TASK_PRIORITY_COULD_DO = 'could_do'
const TASK_PRIORITY_SHOULD_DO = 'should_do'
const TASK_PRIORITY_MUST_DO = 'must_do'
const LIST_PRIORITIES = [
    TASK_PRIORITY_NONE,
    TASK_PRIORITY_DO_LATER,
    TASK_PRIORITY_COULD_DO,
    TASK_PRIORITY_SHOULD_DO,
    TASK_PRIORITY_MUST_DO,
]
const getTaskPriorityRank = priority => Math.max(0, LIST_PRIORITIES.indexOf(priority))

const MUST_COUNT = 3 // Anna fills up to this many; more only when the user has more Must tasks
const CONTINUED_COUNT = 2 // of those, tasks of yesterday's goals: one busy day must not take the whole plan
const UNKNOWN_ESTIMATE_MINUTES = 30
// Milestone urgency (agreed with the product owner 2026-11-24).
const MILESTONE_AT_RISK_WORKDAYS = 3 // today + the next 2 workdays (Mon–Fri)
const MILESTONE_OVERDUE_GRACE_DAYS = 14 // older open milestones are treated as stale
const BACKLOG_DATE = Number.MAX_SAFE_INTEGER
const DYNAMIC_PERCENT = 'DYNAMIC_PERCENT' // GoalsHelper.DYNAMIC_PERCENT
const GOAL_SCHEDULE_MODE_DYNAMIC = 'dynamic' // GoalMilestonesHelper
const OPEN_STEP = -1
const RECURRENCE_NEVER = 'never' // TasksHelper.RECURRENCE_NEVER

// Why a task is a Must (shown behind its name). The same names as PROPOSAL_RULES in dailyPlanService.js.
const RULE_YOUR_MUST = 'yourMust'
const RULE_FOCUS = 'focus'
const RULE_MILESTONE_AT_RISK = 'milestoneAtRisk'
const RULE_WORKED_ON_YESTERDAY = 'workedOnYesterday'
const RULE_RANKED = 'ranked'

// Milestone of a goal-linked task (candidate.milestone.status).
const MILESTONE_NONE = 'none' // no goal, goal in Backlog, goal complete, milestone closed
const MILESTONE_UNKNOWN = 'unknown' // goal data not loaded / not readable: neutral
const MILESTONE_UPCOMING = 'upcoming'
const MILESTONE_OVERDUE = 'overdue' // ≤ MILESTONE_OVERDUE_GRACE_DAYS past: counts as due today
const MILESTONE_STALE = 'stale' // longer overdue: neutral
// candidate.milestone.kind
const MILESTONE_KIND_DATED = 'dated' // fixed goal schedule: a real date, may override project order
const MILESTONE_KIND_PERIOD = 'period' // dynamic goal schedule (e.g. "1 Nov – 30 Nov"): ranks inside its project only

// Where a task can be postponed to, nearest first. Keep in step with DESTINATION_OFFSETS in
// functions/Tasks/dailyPlanService.js.
const DESTINATIONS = [
    { key: '1d', amount: 1, unit: 'day' },
    { key: '3d', amount: 3, unit: 'days' },
    { key: '1w', amount: 1, unit: 'week' },
    { key: '1m', amount: 1, unit: 'month' },
    { key: '3m', amount: 3, unit: 'months' },
    { key: '6m', amount: 6, unit: 'months' },
    { key: '1y', amount: 1, unit: 'year' },
    { key: 'someday', amount: null, unit: null },
]
const DESTINATION_SOMEDAY = 'someday'

// The ladder option (utils/postponeLadder.js) as a destination. The plan stops at one year: Someday is
// only ever the user's own pick here.
const LADDER_DESTINATIONS = ['3d', '1w', '1m', '3m', '6m', '1y', '1y']

/**
 * The proposed destination: what the ladder offers next, which follows the task's last real postpone
 * (moved by 7 days → 1 month). A task last moved before that was recorded only has its postpone count, which
 * says nothing about the distance, so it gets 3 days (never postponed) or one week.
 */
const getDefaultDestinationKey = task => {
    if (task.isObservedTask) return '3d'
    if (hasPostponeStep(task)) return LADDER_DESTINATIONS[task.postponeStep]
    return task.timesPostponed ? '1w' : '3d'
}

// A date the user picked in the postpone popup that is none of the DESTINATIONS.
const isDateKey = key => /^\d{4}-\d{2}-\d{2}$/.test(key)

/** The date a destination resolves to from `nowMs` (local time), or BACKLOG for Someday. */
const getDestinationDate = (key, nowMs, toLocal) => {
    if (isDateKey(key)) {
        const [year, month, date] = key.split('-').map(Number)
        return toLocal(nowMs)
            .set({ year, month: month - 1, date })
            .valueOf()
    }
    const destination = DESTINATIONS.find(item => item.key === key)
    if (!destination || !destination.unit) return BACKLOG_DATE
    return toLocal(nowMs).add(destination.amount, destination.unit).valueOf()
}

// ---------------------------------------------------------------- today tasks

const getEffectiveDueDate = (task, userId) =>
    task.isObservedTask ? task.dueDateByObserversIds?.[userId] : task.dueDate

const isPlanTodayTask = (task, userId, endOfDay) => {
    if (!task || task.done || task.inDone || task.parentId) return false
    const dueDate = getEffectiveDueDate(task, userId)
    return typeof dueDate === 'number' && Number.isFinite(dueDate) && dueDate < BACKLOG_DATE && dueDate <= endOfDay
}

const getStoredEstimateMinutes = task => {
    const value = Number(task?.estimations?.[OPEN_STEP])
    return Number.isFinite(value) && value > 0 ? Math.round(value) : 0
}

// ---------------------------------------------------------------- milestones

/** Workdays (Mon–Fri) from today through the milestone's day; today always counts as 1. */
const countWorkdaysLeft = (milestoneDate, nowMs, toLocal) => {
    const today = toLocal(nowMs).startOf('day')
    const target = toLocal(milestoneDate).startOf('day')
    let workdays = 1
    const day = today.clone().add(1, 'day')
    while (!day.isAfter(target)) {
        const weekday = day.isoWeekday()
        if (weekday <= 5) workdays++
        day.add(1, 'day')
    }
    return workdays
}

const isGoalComplete = goal =>
    goal.progress === 100 || (goal.progress === DYNAMIC_PERCENT && Number(goal.dynamicProgress) === 100)

const NO_MILESTONE = { status: MILESTONE_NONE }

/**
 * The milestone a goal-linked task works towards, from the real data: the task's `parentGoalId`
 * goal (`goals/{projectId}/items`, redux `goalsByProjectInTasks`) and that goal's
 * `completionMilestoneDate` — the milestone the goal is due at. A goal with a fixed schedule has a
 * dated milestone; a dynamic one sits in a rolling period milestone (e.g. "1 Nov – 30 Nov"). When the
 * project's open milestones are loaded (`openMilestonesByProjectInTasks`) and none is on that date,
 * the milestone was closed and the task is neutral. Tasks never get a deadline of their own here.
 */
const resolveTaskMilestone = ({ goalId, goalsById, openMilestones, nowMs, toLocal }) => {
    if (!goalId) return NO_MILESTONE
    if (!goalsById) return { status: MILESTONE_UNKNOWN }
    const goal = goalsById[goalId]
    if (!goal) return { status: MILESTONE_UNKNOWN }
    const date = Number(goal.completionMilestoneDate)
    if (!Number.isFinite(date) || date <= 0 || date >= BACKLOG_DATE || isGoalComplete(goal)) return NO_MILESTONE
    if (Array.isArray(openMilestones) && !openMilestones.some(milestone => milestone && milestone.date === date)) {
        return NO_MILESTONE
    }
    const kind = goal.scheduleMode === GOAL_SCHEDULE_MODE_DYNAMIC ? MILESTONE_KIND_PERIOD : MILESTONE_KIND_DATED
    const overdueDays = toLocal(nowMs).startOf('day').diff(toLocal(date).startOf('day'), 'days')
    if (overdueDays > MILESTONE_OVERDUE_GRACE_DAYS) return { status: MILESTONE_STALE, kind, date, overdueDays }
    if (overdueDays > 0) return { status: MILESTONE_OVERDUE, kind, date, overdueDays, workdaysLeft: 1 }
    return {
        status: MILESTONE_UPCOMING,
        kind,
        date,
        overdueDays: 0,
        workdaysLeft: countWorkdaysLeft(date, nowMs, toLocal),
    }
}

const hasActiveMilestone = candidate =>
    candidate.milestone?.status === MILESTONE_UPCOMING || candidate.milestone?.status === MILESTONE_OVERDUE

/** Dated milestone today … in 2 more workdays, or up to 14 days overdue: may override project order. */
const isMilestoneImminent = milestone =>
    !!milestone &&
    milestone.kind === MILESTONE_KIND_DATED &&
    (milestone.status === MILESTONE_OVERDUE ||
        (milestone.status === MILESTONE_UPCOMING && milestone.workdaysLeft <= MILESTONE_AT_RISK_WORKDAYS))

// ---------------------------------------------------------------- candidates

/**
 * Puts a project's candidates into the goal groups of its task list: `goal` (what the goal line shows, null for the
 * general tasks) and `goalRank`. As there, the group of the focus task comes first, and a task whose goal has no
 * position (goals or milestones not loaded, no access) is a general one.
 */
const setGoalGroups = (candidates, getGoal, positions) => {
    candidates.forEach(candidate => {
        const position = candidate.goalId ? positions?.[candidate.goalId] : undefined
        const goal = position === undefined ? null : getGoal(candidate.goalId)
        candidate.goal = goal && {
            id: goal.id,
            name: goal.extendedName || goal.name || '',
            progress: Number(goal.progress === DYNAMIC_PERCENT ? goal.dynamicProgress : goal.progress) || 0,
            dynamic: goal.progress === DYNAMIC_PERCENT,
        }
        candidate.goalRank = goal ? position : Number.MAX_SAFE_INTEGER
    })
    const focus = candidates.find(candidate => candidate.isFocus)
    if (!focus) return
    const focusRank = focus.goalRank
    candidates.filter(({ goalRank }) => goalRank === focusRank).forEach(candidate => (candidate.goalRank = -1))
}

/**
 * The Today tasks of all projects, frozen into plan candidates. `openTasksMap` is the redux map
 * `{ [projectId]: { [taskId]: task } }` the task lists already load (the same source as the
 * existing Auto-postpone modal). `projectOrder` is the sidebar's project order, for the
 * lists and for the ranking. `goalsByProject` / `openMilestonesByProject` are the redux maps the Today list
 * loads per project; a project without them simply has no milestone data (neutral).
 */
const buildPlanCandidates = ({
    openTasksMap,
    projectOrder = [],
    userId,
    endOfDay,
    nowMs,
    toLocal,
    focusTaskId = null,
    focusProjectId = null,
    goalsByProject = {},
    openMilestonesByProject = {},
    doneMilestonesByProject = {},
}) => {
    const rank = new Map(projectOrder.map((projectId, index) => [projectId, index]))
    const candidates = []
    Object.keys(openTasksMap || {}).forEach(projectId => {
        Object.values(openTasksMap[projectId] || {}).forEach(task => {
            if (!task || !task.id || !isPlanTodayTask(task, userId, endOfDay)) return
            if (task.calendarData) return
            const storedEstimate = getStoredEstimateMinutes(task)
            const timesPostponed = Number(task.timesPostponed) || 0
            const goalId = task.parentGoalId || null
            candidates.push({
                key: `${projectId}:${task.id}`,
                projectId,
                taskId: task.id,
                // As the task lists show it: `extendedName` still has the links and mentions.
                name: task.extendedName || task.name || '',
                task,
                priority: task.priority || 'none',
                isObservedTask: !!task.isObservedTask,
                storedEstimate,
                timesPostponed,
                goalId,
                goalLinked: !!goalId,
                goalKey: goalId ? `${projectId}:${goalId}` : null,
                milestone: resolveTaskMilestone({
                    goalId,
                    goalsById: goalsByProject?.[projectId],
                    openMilestones: openMilestonesByProject?.[projectId],
                    nowMs,
                    toLocal,
                }),
                projectRank: rank.has(projectId) ? rank.get(projectId) : Number.MAX_SAFE_INTEGER,
                isFocus: task.id === focusTaskId && (!focusProjectId || focusProjectId === projectId),
                dueDate: getEffectiveDueDate(task, userId),
                sortIndex: Number(task.sortIndex) || 0,
                destinationKey: getDefaultDestinationKey(task),
            })
        })
    })
    // Goal effort (stored estimates) for the order inside a project.
    const effort = computeGoalEffort(candidates)
    candidates.forEach(candidate => {
        candidate.goalEffortMinutes = candidate.goalKey ? effort.get(candidate.goalKey) || 0 : 0
    })
    const projectRank = projectId => (rank.has(projectId) ? rank.get(projectId) : Number.MAX_SAFE_INTEGER)
    const projectIds = [...new Set(candidates.map(candidate => candidate.projectId))].sort(
        (a, b) => projectRank(a) - projectRank(b) || a.localeCompare(b)
    )
    projectIds.forEach(projectId =>
        setGoalGroups(
            candidates.filter(candidate => candidate.projectId === projectId),
            goalId => goalsByProject?.[projectId]?.[goalId],
            sortGoalTasksGorups(
                projectId,
                openMilestonesByProject?.[projectId],
                doneMilestonesByProject?.[projectId],
                goalsByProject?.[projectId],
                userId,
                [...new Set(candidates.filter(({ goalId }) => goalId).map(({ goalId }) => goalId))].map(id => [id])
            )
        )
    )
    return { candidates, projectIds }
}

// ---------------------------------------------------------------- proposal

const PROPOSAL_PRIORITY_RANK = {
    [TASK_PRIORITY_MUST_DO]: 5,
    [TASK_PRIORITY_SHOULD_DO]: 4,
    [TASK_PRIORITY_COULD_DO]: 3,
    none: 2,
    [TASK_PRIORITY_DO_LATER]: 1,
}
const priorityRank = priority => PROPOSAL_PRIORITY_RANK[priority] || PROPOSAL_PRIORITY_RANK.none

/** Minutes of due work per goal (Do later excluded): `Map(goalKey → minutes)`. */
const computeGoalEffort = candidates => {
    const effort = new Map()
    candidates.forEach(candidate => {
        if (!candidate.goalKey || candidate.priority === TASK_PRIORITY_DO_LATER) return
        const minutes = candidate.storedEstimate || UNKNOWN_ESTIMATE_MINUTES
        effort.set(candidate.goalKey, (effort.get(candidate.goalKey) || 0) + minutes)
    })
    return effort
}

// Inside a project: an active milestone first, the fewest workdays left first, then the goal that
// needs more work per remaining workday, then the earlier date.
const compareMilestones = (a, b) => {
    const activeA = hasActiveMilestone(a)
    const activeB = hasActiveMilestone(b)
    if (activeA !== activeB) return activeA ? -1 : 1
    if (!activeA) return 0
    return (
        a.milestone.workdaysLeft - b.milestone.workdaysLeft ||
        (b.goalEffortMinutes || 0) / b.milestone.workdaysLeft - (a.goalEffortMinutes || 0) / a.milestone.workdaysLeft ||
        a.milestone.date - b.milestone.date
    )
}

/**
 * Best fit first. Project-list order first, then priority, milestone, fewer postpones, list order.
 * The due date is deliberately not a key: being overdue longer is not a reason to rank higher.
 */
const compareByFit = (a, b) =>
    (a.projectRank ?? Number.MAX_SAFE_INTEGER) - (b.projectRank ?? Number.MAX_SAFE_INTEGER) ||
    priorityRank(b.priority) - priorityRank(a.priority) ||
    compareMilestones(a, b) ||
    a.timesPostponed - b.timesPostponed ||
    b.sortIndex - a.sortIndex ||
    a.name.localeCompare(b.name)

/** The day that counts as "yesterday" for `countGoalWork`: on a Monday the Friday before (owner 2026-12-21). */
const getGoalWorkDay = (nowMs, toLocal) => {
    const today = toLocal(nowMs).startOf('day')
    return today.subtract(today.isoWeekday() === 1 ? 3 : 1, 'days')
}

/**
 * How much the user finished yesterday per goal: `{ [projectId:goalId]: count }` (the candidates' `goalKey`).
 * Meetings, emails and recurring tasks come on their own and say nothing about what the user is working on; a
 * subtask belongs to its task. `doneTasks`: stored tasks with their `projectId`.
 */
const countGoalWork = doneTasks => {
    const goalWork = {}
    doneTasks.forEach(task => {
        if (!task.parentGoalId || task.parentId || task.calendarData || task.gmailData) return
        const recurrence = task.recurrence?.type || task.recurrence
        if (recurrence && recurrence !== RECURRENCE_NEVER) return
        const goalKey = `${task.projectId}:${task.parentGoalId}`
        goalWork[goalKey] = (goalWork[goalKey] || 0) + 1
    })
    return goalWork
}

/** Tasks the user finished yesterday for the candidate's goal, 0 when unknown. */
const getGoalWork = (candidate, goalWork) => (candidate.goalKey && goalWork?.[candidate.goalKey]) || 0

/**
 * Anna's Must tasks: `Map(key → rule)`. The user's own Must tasks and the focus task always; then up to
 * MUST_COUNT in all: milestones at risk, then the goals the user worked on yesterday (`goalWork`, most finished
 * tasks first, at most CONTINUED_COUNT), then the project order. `heldKeys` (Set) are the tasks ticked to be postponed.
 */
const proposeMust = (candidates, heldKeys = new Set(), goalWork = null) => {
    const proposal = new Map()
    candidates.forEach(candidate => {
        if (candidate.isObservedTask) return
        if (candidate.priority === TASK_PRIORITY_MUST_DO) proposal.set(candidate.key, RULE_YOUR_MUST)
        else if (candidate.isFocus) proposal.set(candidate.key, RULE_FOCUS)
    })
    const free = candidates
        .filter(
            candidate =>
                !proposal.has(candidate.key) &&
                !candidate.isObservedTask &&
                candidate.priority !== TASK_PRIORITY_DO_LATER &&
                !heldKeys.has(candidate.key)
        )
        .sort(compareByFit)
    const fill = (list, rule) =>
        list.forEach(candidate => {
            if (proposal.size < MUST_COUNT && !proposal.has(candidate.key)) proposal.set(candidate.key, rule)
        })
    fill(
        free
            .filter(candidate => isMilestoneImminent(candidate.milestone))
            .sort((a, b) => a.milestone.date - b.milestone.date || compareByFit(a, b)),
        RULE_MILESTONE_AT_RISK
    )
    fill(
        free
            .filter(candidate => !proposal.has(candidate.key) && getGoalWork(candidate, goalWork) > 0)
            .sort((a, b) => getGoalWork(b, goalWork) - getGoalWork(a, goalWork) || compareByFit(a, b))
            .slice(0, CONTINUED_COUNT),
        RULE_WORKED_ON_YESTERDAY
    )
    fill(free, RULE_RANKED)
    return proposal
}

/**
 * Whether the user has confirmed today's choice: `plan` is the record `users/{uid}/dailyPlans/{date}`, `undoStatus` the
 * status of its undo record. A plan that changed no task has no undo record and counts too.
 */
const isPlanConfirmed = (plan, undoStatus, dateKey) =>
    !!plan && plan.localDateKey === dateKey && (!plan.actionId || undoStatus === 'applied')

/**
 * Once the user has confirmed their choice today, it stands (owner 2026-12-27, AT-3359): only their stored Must tasks,
 * nothing filled up and no focus task, so what was confirmed empty opens empty.
 */
const keepConfirmedMust = candidates =>
    new Map(
        candidates
            .filter(candidate => !candidate.isObservedTask && candidate.priority === TASK_PRIORITY_MUST_DO)
            .map(candidate => [candidate.key, RULE_YOUR_MUST])
    )

// The task list's order (MainSection, sortTasksByPriority): the goal groups, inside one the focus task, then the
// priority, then the list order.
const compareAsListed = (a, b) =>
    a.goalRank - b.goalRank ||
    Number(b.isFocus) - Number(a.isFocus) ||
    getTaskPriorityRank(b.priority) - getTaskPriorityRank(a.priority) ||
    b.sortIndex - a.sortIndex ||
    a.name.localeCompare(b.name)

/** Sorted rows as goal groups: `[{ goal, rows }]`, `goal: null` for the tasks without one. */
const groupRowsByGoal = rows =>
    rows.reduce((groups, row) => {
        const { goal } = row.candidate
        const last = groups[groups.length - 1]
        if (last && last.goal?.id === goal?.id) last.rows.push(row)
        else groups.push({ goal, rows: [row] })
        return groups
    }, [])

/** `rows` per project and goal, as the task list shows them: `[{ projectId, rows, goals, tickedCount }]`. */
const groupRowsByProject = (rows, projectIds, isTicked) =>
    projectIds
        .map(projectId => {
            const projectRows = rows
                .filter(row => row.candidate.projectId === projectId)
                .sort((a, b) => compareAsListed(a.candidate, b.candidate))
            return {
                projectId,
                rows: projectRows,
                goals: groupRowsByGoal(projectRows),
                tickedCount: projectRows.filter(isTicked).length,
            }
        })
        .filter(project => project.rows.length > 0)

/** Is a Must or a Should: the user wants it today. */
const isForToday = priority => priority === TASK_PRIORITY_MUST_DO || priority === TASK_PRIORITY_SHOULD_DO

/**
 * The priority after a tap on a row's Must or Should button. Each button sets its priority or takes it away; a task
 * has only one. Taking away a Must that was set on a stored Should gives the Should back.
 */
const togglePriority = (row, priority) => {
    if (row.priority !== priority) return priority
    return priority === TASK_PRIORITY_MUST_DO && row.candidate.priority === TASK_PRIORITY_SHOULD_DO
        ? TASK_PRIORITY_SHOULD_DO
        : TASK_PRIORITY_NONE
}

/**
 * The user's choices after taking every Must and Should of the list away at once. Every row gets the choice, not only
 * those that are on: a proposal that changes later (other ticks in the first step) must not fill the list again. The
 * others keep their stored Could do or Do later, see `buildMustRequest`.
 */
const clearPriorities = (view, overrides) => ({
    ...overrides,
    ...Object.fromEntries(
        view.rows.filter(row => !row.candidate.isObservedTask).map(row => [row.key, TASK_PRIORITY_NONE])
    ),
})

/** There was a Must or a Should, proposed or stored, and the user took all of them away. */
const isEmptiedByUser = view =>
    view.mustCount + view.shouldCount === 0 &&
    view.rows.some(row => !row.candidate.isObservedTask && (row.rule || isForToday(row.candidate.priority)))

/**
 * Every task still open today, per project in display order, with its `priority` for today: Must, Should or none of
 * the two. The user's choice (`overrides`: key → priority) wins over the proposal, which wins over a stored Should.
 * A tap never moves a row.
 * `{ projects: [{ projectId, rows, goals, mustCount, shouldCount }], rows, mustCount, shouldCount }`.
 */
const buildMustView = (candidates, projectIds, proposal, overrides = {}) => {
    const rows = candidates.map(candidate => ({
        key: candidate.key,
        candidate,
        rule: proposal.get(candidate.key) || null,
        priority:
            overrides[candidate.key] ??
            (proposal.has(candidate.key)
                ? TASK_PRIORITY_MUST_DO
                : isForToday(candidate.priority) && !candidate.isObservedTask
                  ? candidate.priority
                  : TASK_PRIORITY_NONE),
    }))
    const count = list => ({
        mustCount: list.filter(row => row.priority === TASK_PRIORITY_MUST_DO).length,
        shouldCount: list.filter(row => row.priority === TASK_PRIORITY_SHOULD_DO).length,
    })
    const projects = groupRowsByProject(rows, projectIds, () => false).map(project => ({
        projectId: project.projectId,
        rows: project.rows,
        goals: project.goals,
        ...count(project.rows),
    }))
    return { projects, rows, ...count(rows) }
}

const MAX_REQUEST_TASKS = 400 // below MAX_PLAN_TASKS in dailyPlanService.js

/**
 * The callable payload (`mode: 'must'`): `plan` = is a Must or a Should today, `keep` = is neither. `priority:
 * 'none'` on a `keep` takes a Should away: without it the server only takes a Must away, because clients before
 * 2026-12-21 sent every untouched Should as a plain `keep`. Rows that change something come first, so a very long list never loses one; the rest only describes the proposal.
 */
const buildMustRequest = view => {
    const matters = row => isForToday(row.priority) || isForToday(row.candidate.priority)
    return view.rows
        .filter(row => !row.candidate.isObservedTask)
        .sort((a, b) => Number(matters(b)) - Number(matters(a)))
        .slice(0, MAX_REQUEST_TASKS)
        .map(({ candidate, priority, rule }) => ({
            projectId: candidate.projectId,
            taskId: candidate.taskId,
            isObservedTask: false,
            decision: isForToday(priority) ? 'plan' : 'keep',
            ...(isForToday(priority) && { priority, estimateMinutes: candidate.storedEstimate }),
            ...(!isForToday(priority) &&
                candidate.priority === TASK_PRIORITY_SHOULD_DO && { priority: TASK_PRIORITY_NONE }),
            proposedTier: rule ? 'must' : 'later',
            ...(rule && { proposedRule: rule }),
        }))
}

/** Ticks after toggling a set of rows (a task or a project). */
const toggleTicks = (ticks, rows, value) => {
    const next = { ...ticks }
    rows.forEach(row => {
        next[row.key] = value
    })
    return next
}

module.exports = {
    TASK_PRIORITY_NONE,
    TASK_PRIORITY_DO_LATER,
    TASK_PRIORITY_COULD_DO,
    TASK_PRIORITY_SHOULD_DO,
    TASK_PRIORITY_MUST_DO,
    MUST_COUNT,
    CONTINUED_COUNT,
    UNKNOWN_ESTIMATE_MINUTES,
    MILESTONE_AT_RISK_WORKDAYS,
    MILESTONE_OVERDUE_GRACE_DAYS,
    RULE_YOUR_MUST,
    RULE_FOCUS,
    RULE_MILESTONE_AT_RISK,
    RULE_WORKED_ON_YESTERDAY,
    RULE_RANKED,
    MILESTONE_NONE,
    MILESTONE_UNKNOWN,
    MILESTONE_UPCOMING,
    MILESTONE_OVERDUE,
    MILESTONE_STALE,
    MILESTONE_KIND_DATED,
    MILESTONE_KIND_PERIOD,
    DESTINATIONS,
    DESTINATION_SOMEDAY,
    getDefaultDestinationKey,
    isDateKey,
    getDestinationDate,
    isPlanTodayTask,
    getStoredEstimateMinutes,
    countWorkdaysLeft,
    resolveTaskMilestone,
    isMilestoneImminent,
    buildPlanCandidates,
    computeGoalEffort,
    compareByFit,
    getGoalWorkDay,
    countGoalWork,
    getGoalWork,
    proposeMust,
    isPlanConfirmed,
    keepConfirmedMust,
    groupRowsByProject,
    isForToday,
    togglePriority,
    clearPriorities,
    isEmptiedByUser,
    buildMustView,
    buildMustRequest,
    toggleTicks,
}
