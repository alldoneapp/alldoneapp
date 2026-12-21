'use strict'

const admin = require('firebase-admin')
const moment = require('moment-timezone')

const { hasPostponeStep } = require('../shared/postponeLadder')
const { isEditOfPriorityRound } = require('./priorityRounds')
const { BACKLOG_DATE_NUMERIC, OPEN_STEP, WORKSTREAM_ID_PREFIX } = require('../Utils/HelperFunctionsCloud')

/**
 * Daily inbox dataset (AT-3167): what was on a user's Today, what they moved off it during the day and what
 * became of every task, so that the morning clean-up (100+ tasks, most of them postponed) can later
 * be learned and automated. Nothing here changes a task; it only records.
 *
 *   users/{uid}/inboxDays/{YYYY-MM-DD}
 *       The Today list at the start of the user's local day (`tasks`), taken by the hourly
 *       auto-postpone schedule on its first run of that day, after the nightly auto-postpone.
 *       The next local day the same run closes it: every entry gets its `outcome`, and tasks that
 *       came onto Today later are listed in `addedTasks`.
 *   users/{uid}/inboxDays/{YYYY-MM-DD}/events/{eventId}
 *       One document per move off Today, from any path (swipe, date picker, auto-postpone, project
 *       or goal postpone, "Plan my day", assistants), written by the task update trigger.
 *   users/{uid}/inboxDays/{YYYY-MM-DD}/priorityRounds/{requestId}
 *       One document per applied round of "Plan my day": Anna's proposal, the priority before and the
 *       user's Must/Should choice (priorityRounds.js, written by dailyPlanService.js).
 *   users/{uid}/inboxDays/{YYYY-MM-DD}/priorityChanges/{eventId}
 *       One document per Must or Should set or taken away outside "Plan my day" on a task that is on
 *       Today, written by the task update trigger.
 *
 * All are server-owned and owner-readable (`isServerOwnedUserCollection` in firestore.rules).
 * Task keys are `${projectId}:${taskId}`, the same keys as `users/{uid}/dailyPlans/{YYYY-MM-DD}`,
 * so a day's plan (Anna's proposal and the user's choice) joins its inbox day directly.
 *
 * Schema 2 (AT-3185) adds who else is involved (`observerCount`, `othersWaiting`, a corrected
 * `waitingForOther`), the last edit, the project's place in the user's sidebar and the goal's
 * milestone. The project and milestone features need the snapshot's project and goal reads, so a
 * postpone event's task (written by the trigger) carries them as unknown (`projectRank: null`,
 * `milestoneStatus: 'unknown'`).
 *
 * Schema 3 (AT-3168/AT-3169) adds each entry's silent `prediction` and, when the day is closed, the
 * day's `predictionScore` (inboxDayPrediction.js).
 */

const INBOX_DAYS_COLLECTION = 'inboxDays'
const INBOX_DAY_SCHEMA_VERSION = 4
const INBOX_DAY_SUGGESTIONS_COLLECTION = 'suggestions' // below a day; written by dailyPlanService.js
const MAX_INBOX_DAY_TASKS = 500
const MAX_TASK_NAME_LENGTH = 200

// Milestone urgency, the same rules as "Plan my day" (utils/dailyPlan/dailyPlanModel.js).
const MILESTONE_AT_RISK_WORKDAYS = 3 // today + the next 2 workdays (Mon–Fri)
const MILESTONE_OVERDUE_GRACE_DAYS = 14 // older open milestones are stale
const GOAL_SCHEDULE_MODE_DYNAMIC = 'dynamic'
const DYNAMIC_PERCENT = 'DYNAMIC_PERCENT'

const MILESTONE_NONE = 'none' // no goal, goal in Backlog or complete, milestone closed, goal deleted
const MILESTONE_UNKNOWN = 'unknown' // goal data not read (postpone events) or not readable
const MILESTONE_UPCOMING = 'upcoming'
const MILESTONE_OVERDUE = 'overdue'
const MILESTONE_STALE = 'stale'
const MILESTONE_KIND_DATED = 'dated' // fixed schedule
const MILESTONE_KIND_PERIOD = 'period' // dynamic schedule: a rolling period milestone

const OUTCOME_DONE = 'done'
const OUTCOME_POSTPONED = 'postponed'
const OUTCOME_LEFT = 'left'
const OUTCOME_GONE = 'gone'

const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value)
const isValidUserId = value => typeof value === 'string' && !!value && !value.includes('/') && value.length <= 128

const taskKey = (projectId, taskId) => `${projectId}:${taskId}`
const dayPath = (userId, localDateKey) => `users/${userId}/${INBOX_DAYS_COLLECTION}/${localDateKey}`

// Lazy: autoPostponeTasksCloud requires this module for the nightly run.
const autoPostpone = () => require('./autoPostponeTasksCloud')
const prediction = () => require('./inboxDayPrediction')

function getLocalDayBounds(localDateKey, timezoneContext) {
    const start = timezoneContext?.zoneName
        ? moment.tz(localDateKey, 'YYYY-MM-DD', timezoneContext.zoneName)
        : moment.utc(localDateKey, 'YYYY-MM-DD').utcOffset(timezoneContext?.offsetMinutes || 0, true)
    return { start: start.valueOf(), end: start.clone().endOf('day').valueOf() }
}

const getRecurrenceType = task =>
    task?.recurrence && typeof task.recurrence === 'object' ? task.recurrence.type : task?.recurrence

function getEstimateMinutes(task, userId, isObservedTask) {
    const observerValue = isObservedTask ? Number(task?.estimationsByObserverIds?.[userId]) : NaN
    const value =
        Number.isFinite(observerValue) && observerValue > 0 ? observerValue : Number(task?.estimations?.[OPEN_STEP])
    return Number.isFinite(value) && value > 0 ? Math.round(value) : 0
}

function getTaskOrigin(task, userId) {
    if (task?.calendarData) return 'calendar'
    if (task?.gmailData) return 'email'
    if (task?.creatorId && task.creatorId !== userId) return 'other'
    return 'self'
}

const getEffectiveDueDate = (task, userId, isObservedTask) =>
    isObservedTask ? task?.dueDateByObserversIds?.[userId] : task?.dueDate

const isPersonId = id => typeof id === 'string' && !!id && !id.startsWith(WORKSTREAM_ID_PREFIX)

/**
 * Pure: who else is involved, from the user's side. Today holds the tasks the user reviews
 * (`currentReviewerId`), the tasks of their workstreams and the tasks they observe.
 *   - `waitingForOther`: the next step is another person's or another team's (an observed task
 *     someone else is on). A task of the user's own workstream does not count.
 *   - `reviewForOther`: the user has the next step of a task that belongs to another person, who
 *     is waiting for it.
 *   - `observerCount`: people other than the user who follow the task.
 *   - `othersWaiting`: someone else is waiting on the user (other observers or a review for its
 *     owner): the "someone is waiting" hard limit of the planned automation.
 */
function getPeopleFeatures(task, userId, isObservedTask) {
    const observers = Array.isArray(task.observersIds) ? task.observersIds : []
    const observerCount = new Set(observers.filter(id => isPersonId(id) && id !== userId)).size
    const ownedByOther = isPersonId(task.userId) && task.userId !== userId
    const reviewer = typeof task.currentReviewerId === 'string' ? task.currentReviewerId : ''
    const reviewForOther = !isObservedTask && ownedByOther && reviewer === userId
    const waitingForOther = !!reviewer && reviewer !== userId && (isObservedTask || isPersonId(reviewer))
    return {
        waitingForOther,
        reviewForOther,
        observerCount,
        hasOtherObservers: observerCount > 0,
        othersWaiting: observerCount > 0 || reviewForOther,
    }
}

/** Workdays (Mon–Fri) from today through the milestone's day; today always counts as 1. */
function countWorkdaysLeft(today, target) {
    let workdays = 1
    const day = today.clone().add(1, 'day')
    while (!day.isAfter(target)) {
        if (day.isoWeekday() <= 5) workdays++
        day.add(1, 'day')
    }
    return workdays
}

const isGoalComplete = goal =>
    goal.progress === 100 || (goal.progress === DYNAMIC_PERCENT && Number(goal.dynamicProgress) === 100)

/**
 * Pure: the milestone a goal-linked task works towards, by the rules of "Plan my day"
 * (`resolveTaskMilestone` in utils/dailyPlan/dailyPlanModel.js), counted in the user's time zone.
 * `goalContext` is `{ goalsById, openMilestones }` for the task's project (a goal id mapped to
 * null was not found); without it the milestone is unknown.
 */
function resolveMilestone({ goalId, goalContext, timezoneContext, now }) {
    const none = { status: MILESTONE_NONE }
    if (!goalId) return none
    if (!goalContext || !goalContext.goalsById || !(goalId in goalContext.goalsById)) {
        return { status: MILESTONE_UNKNOWN }
    }
    const goal = goalContext.goalsById[goalId]
    if (!goal) return none
    const date = Number(goal.completionMilestoneDate)
    if (!Number.isFinite(date) || date <= 0 || date >= BACKLOG_DATE_NUMERIC || isGoalComplete(goal)) return none
    const openMilestones = goalContext.openMilestones
    if (
        Array.isArray(openMilestones) &&
        !openMilestones.some(
            milestone =>
                Number(milestone.date) === date &&
                (!milestone.ownerId || !goal.ownerId || milestone.ownerId === goal.ownerId)
        )
    ) {
        return none
    }

    const kind = goal.scheduleMode === GOAL_SCHEDULE_MODE_DYNAMIC ? MILESTONE_KIND_PERIOD : MILESTONE_KIND_DATED
    const { getMomentInTimezone } = autoPostpone()
    const today = getMomentInTimezone(now, timezoneContext).startOf('day')
    const target = getMomentInTimezone(date, timezoneContext).startOf('day')
    const overdueDays = today.diff(target, 'days')
    if (overdueDays > MILESTONE_OVERDUE_GRACE_DAYS) return { status: MILESTONE_STALE, kind, date, overdueDays }
    if (overdueDays > 0) return { status: MILESTONE_OVERDUE, kind, date, overdueDays, workdaysLeft: 1 }
    return { status: MILESTONE_UPCOMING, kind, date, overdueDays: 0, workdaysLeft: countWorkdaysLeft(today, target) }
}

/** Dated milestone today … in 2 more workdays, or up to 14 days overdue (the "at risk" of Plan my day). */
const isMilestoneAtRisk = milestone =>
    milestone.kind === MILESTONE_KIND_DATED &&
    (milestone.status === MILESTONE_OVERDUE ||
        (milestone.status === MILESTONE_UPCOMING && milestone.workdaysLeft <= MILESTONE_AT_RISK_WORKDAYS))

/**
 * The features of one task as it stands on the user's Today. `task` must carry `id`. The name is
 * kept (trimmed) because what a task is about is the strongest signal of whether it gets done today;
 * the entry is only ever readable by the user whose Today it was. `projectRank` (0 = the top of the
 * user's sidebar) and `goalContext` come from the snapshot; without them those features are unknown.
 */
function buildTaskEntry(
    task,
    {
        projectId,
        userId,
        isObservedTask = false,
        focusKey = null,
        timezoneContext,
        now,
        projectRank = null,
        goalContext = null,
    }
) {
    const key = taskKey(projectId, task.id)
    const dueDate = getEffectiveDueDate(task, userId, isObservedTask)
    const { getOverdueDays } = autoPostpone()
    const milestone = resolveMilestone({ goalId: task.parentGoalId, goalContext, timezoneContext, now })
    return {
        key,
        projectId,
        taskId: task.id,
        name: String(task.name || task.extendedName || '').slice(0, MAX_TASK_NAME_LENGTH),
        isObservedTask,
        dueDate: isFiniteNumber(dueDate) ? dueDate : null,
        overdueDays: isFiniteNumber(dueDate) ? getOverdueDays(dueDate, timezoneContext, now) : null,
        created: isFiniteNumber(task.created) ? task.created : null,
        timesPostponed: task.timesPostponed || 0,
        postponeStep: hasPostponeStep(task) ? task.postponeStep : null,
        priority: task.priority || 'none',
        estimateMinutes: getEstimateMinutes(task, userId, isObservedTask),
        parentGoalId: task.parentGoalId || null,
        recurrence: getRecurrenceType(task) || 'never',
        isFocus: !!focusKey && key === focusKey,
        subtaskCount: Array.isArray(task.subtaskIds) ? task.subtaskIds.length : 0,
        origin: getTaskOrigin(task, userId),
        creatorId: task.creatorId || null,
        ...getPeopleFeatures(task, userId, isObservedTask),
        lastEditionDate: isFiniteNumber(task.lastEditionDate) ? task.lastEditionDate : null,
        lastEditorId: task.lastEditorId || null,
        projectRank: isFiniteNumber(projectRank) ? projectRank : null,
        milestoneStatus: milestone.status,
        milestoneKind: milestone.kind || null,
        milestoneDate: milestone.date || null,
        milestoneWorkdaysLeft: isFiniteNumber(milestone.workdaysLeft) ? milestone.workdaysLeft : null,
        milestoneAtRisk: isMilestoneAtRisk(milestone),
    }
}

const getFocusKey = userData =>
    userData?.inFocusTaskId && userData?.inFocusTaskProjectId
        ? taskKey(userData.inFocusTaskProjectId, userData.inFocusTaskId)
        : null

// ------------------------------------------------------------------ postpone events (task trigger)

/**
 * Pure: the due dates this write moved later, one per user whose Today it affects. The primary due
 * date belongs to whoever has the task on their Today (`currentReviewerId`, else the assignee);
 * observers each have their own. Done tasks and subtasks are not on Today, so they never count.
 * Whether the move actually left Today is decided per user in their own time zone.
 */
function detectDueDateMovesLater(before, after) {
    if (!before || !after) return []
    if (before.inDone === true || after.inDone === true || before.done === true || after.done === true) return []
    if (before.parentId || after.parentId) return []

    const moves = []
    if (isFiniteNumber(before.dueDate) && isFiniteNumber(after.dueDate) && after.dueDate > before.dueDate) {
        const userId = after.currentReviewerId || after.userId
        if (isValidUserId(userId))
            moves.push({ userId, isObservedTask: false, from: before.dueDate, to: after.dueDate })
    }

    const beforeObserverDates = before.dueDateByObserversIds || {}
    const afterObserverDates = after.dueDateByObserversIds || {}
    const observerIds = Array.isArray(after.observersIds) ? after.observersIds : []
    Object.keys(afterObserverDates).forEach(userId => {
        const from = beforeObserverDates[userId]
        const to = afterObserverDates[userId]
        if (!observerIds.includes(userId) || !isValidUserId(userId)) return
        if (isFiniteNumber(from) && isFiniteNumber(to) && to > from) {
            moves.push({ userId, isObservedTask: true, from, to })
        }
    })
    return moves
}

/** Pure: true when the move took the task off that user's Today (it was due today or earlier). */
function isMoveOffToday({ from, to, timezoneContext, now }) {
    const { getMomentInTimezone } = autoPostpone()
    const endOfToday = getMomentInTimezone(now, timezoneContext).endOf('day').valueOf()
    return from <= endOfToday && to > endOfToday
}

/** Firestore doc ids may not contain '/'. */
const toEventDocId = (eventId, move) =>
    `${String(eventId || Date.now()).replace(/\//g, '_')}${move.isObservedTask ? `_${move.userId}` : ''}`

/**
 * Called from `onUpdateTaskSecondGen`. One extra read (the user's time zone) per due date moved
 * later, nothing at all for any other write. Never throws: a failed record must not fail the
 * trigger's other work.
 */
async function recordInboxPostponesIfChanged(event, { db = admin.firestore() } = {}) {
    try {
        const before = event?.data?.before?.data?.()
        const after = event?.data?.after?.data?.()
        const moves = detectDueDateMovesLater(before, after)
        if (moves.length === 0) return 0

        const { projectId, taskId } = event.params || {}
        const now = Date.parse(event.time) || Date.now()
        const { resolveTimezoneContext, getMomentInTimezone } = autoPostpone()
        let recorded = 0

        for (const move of moves) {
            const userDoc = await db.doc(`users/${move.userId}`).get()
            if (!userDoc.exists) continue // an assistant or a workstream, not a person's Today
            const userData = userDoc.data() || {}
            const timezoneContext = resolveTimezoneContext(userData)
            if (!isMoveOffToday({ ...move, timezoneContext, now })) continue

            const localDateKey = getMomentInTimezone(now, timezoneContext).format('YYYY-MM-DD')
            await db.doc(`${dayPath(move.userId, localDateKey)}/events/${toEventDocId(event.id, move)}`).set({
                schemaVersion: INBOX_DAY_SCHEMA_VERSION,
                at: now,
                key: taskKey(projectId, taskId),
                projectId,
                taskId,
                isObservedTask: move.isObservedTask,
                from: move.from,
                to: move.to,
                toSomeday: move.to >= BACKLOG_DATE_NUMERIC,
                editorId: after.lastEditorId || null,
                // Bulk paths stamp every task of one action with the same time: equal values mark one action.
                editionDate: isFiniteNumber(after.lastEditionDate) ? after.lastEditionDate : null,
                task: buildTaskEntry(
                    { ...before, id: taskId },
                    {
                        projectId,
                        userId: move.userId,
                        isObservedTask: move.isObservedTask,
                        focusKey: getFocusKey(userData),
                        timezoneContext,
                        now,
                    }
                ),
            })
            recorded++
        }
        return recorded
    } catch (error) {
        console.warn('[inboxDayDataset] Could not record a postpone', {
            projectId: event?.params?.projectId,
            taskId: event?.params?.taskId,
            error: error.message,
        })
        return 0
    }
}

// ------------------------------------------------------------------ Must/Should changes (task trigger)

const FOR_TODAY_PRIORITIES = new Set(['must_do', 'should_do'])

/**
 * Pure: the Must or Should this write set or took away, for the user who has the task on their Today, else null.
 * Done tasks and subtasks are not on Today; Could do and Do later among themselves are no choice for today.
 */
function detectPriorityChange(before, after) {
    if (!before || !after) return null
    const from = before.priority || 'none'
    const to = after.priority || 'none'
    if (from === to || !(FOR_TODAY_PRIORITIES.has(from) || FOR_TODAY_PRIORITIES.has(to))) return null
    if (before.inDone === true || after.inDone === true || before.done === true || after.done === true) return null
    if (before.parentId || after.parentId || !isFiniteNumber(after.dueDate)) return null
    const userId = after.currentReviewerId || after.userId
    return isValidUserId(userId) ? { userId, from, to } : null
}

/**
 * Called from `onUpdateTaskSecondGen` (AT-3177). Only a Must or Should set or taken away costs anything: two reads (the
 * user's time zone, the day's rounds) and one write. A postpone also clears the priority; the task is then no longer
 * on Today and the move is already an event. Changes made by "Plan my day" are in its round. Never throws.
 */
async function recordInboxPriorityChange(event, { db = admin.firestore() } = {}) {
    try {
        const before = event?.data?.before?.data?.()
        const after = event?.data?.after?.data?.()
        const change = detectPriorityChange(before, after)
        if (!change) return false

        const { userId, from, to } = change
        const { projectId, taskId } = event.params || {}
        const now = Date.parse(event.time) || Date.now()
        const userDoc = await db.doc(`users/${userId}`).get()
        if (!userDoc.exists) return false // an assistant or a workstream, not a person's Today
        const userData = userDoc.data() || {}
        const { resolveTimezoneContext, getMomentInTimezone } = autoPostpone()
        const timezoneContext = resolveTimezoneContext(userData)
        const localNow = getMomentInTimezone(now, timezoneContext)
        if (after.dueDate > localNow.clone().endOf('day').valueOf()) return false

        const localDateKey = localNow.format('YYYY-MM-DD')
        const editionDate = isFiniteNumber(after.lastEditionDate) ? after.lastEditionDate : null
        if (await isEditOfPriorityRound({ db, userId, localDateKey, editionDate })) return false

        await db.doc(`${dayPath(userId, localDateKey)}/priorityChanges/${toEventDocId(event.id, change)}`).set({
            schemaVersion: INBOX_DAY_SCHEMA_VERSION,
            at: now,
            key: taskKey(projectId, taskId),
            projectId,
            taskId,
            from,
            to,
            editorId: after.lastEditorId || null,
            editionDate,
            // Every edit stamps a new date, only Undo and Redo do not; `editorId` is then the editor before them.
            viaUndo: editionDate !== null && before.lastEditionDate === editionDate,
            task: buildTaskEntry(
                { ...before, id: taskId },
                { projectId, userId, focusKey: getFocusKey(userData), timezoneContext, now }
            ),
        })
        return true
    } catch (error) {
        console.warn('[inboxDayDataset] Could not record a priority change', {
            projectId: event?.params?.projectId,
            taskId: event?.params?.taskId,
            error: error.message,
        })
        return false
    }
}

// ------------------------------------------------------------------ the day record (hourly schedule)

/**
 * Pure: each project's place in the user's sidebar, 0 at the top. The sidebar sorts by
 * `sortIndexByUser[userId]` descending, then by name (as `getOpenTasksForAllProjects` in assistantHelper.js).
 */
function getProjectRanks(projects, userId) {
    const sortIndex = project => Number(project.sortIndexByUser?.[userId]) || 0
    const ordered = [...projects].sort(
        (a, b) =>
            sortIndex(b) - sortIndex(a) ||
            String(a.name || '')
                .toLowerCase()
                .localeCompare(String(b.name || '').toLowerCase())
    )
    return new Map(ordered.map((project, index) => [project.id, index]))
}

/**
 * The goals of a project's Today tasks and the project's open milestones. Returns null when they
 * cannot be read, so the milestone features say "unknown" instead of failing the snapshot.
 */
async function loadGoalContext({ db, projectId, goalIds }) {
    if (goalIds.length === 0) return { goalsById: {}, openMilestones: [] }
    try {
        const [goalDocs, milestonesSnapshot] = await Promise.all([
            Promise.all(goalIds.map(goalId => db.doc(`goals/${projectId}/items/${goalId}`).get())),
            db.collection(`goalsMilestones/${projectId}/milestonesItems`).where('done', '==', false).get(),
        ])
        const goalsById = {}
        goalDocs.forEach((doc, index) => {
            goalsById[goalIds[index]] = doc.exists ? doc.data() || {} : null
        })
        return { goalsById, openMilestones: milestonesSnapshot.docs.map(doc => doc.data() || {}) }
    } catch (error) {
        console.warn('[inboxDayDataset] Could not read goals and milestones', { projectId, error: error.message })
        return null
    }
}

/** The user's Today as the nightly auto-postpone sees it: open, top-level, due today or earlier. */
async function collectTodayList({ db, userId, userData, timezoneContext, now }) {
    const { getEligibleActiveProjectsForUser, collectEligibleTasksForProject } = autoPostpone()
    const projects = await getEligibleActiveProjectsForUser(userData, db)
    const projectRanks = getProjectRanks(projects, userId)
    const focusKey = getFocusKey(userData)
    const entries = []
    for (const project of projects) {
        const candidates = await collectEligibleTasksForProject({
            projectId: project.id,
            userId,
            userData,
            timezoneContext,
            thresholdDays: 0,
            db,
            now,
        })
        const goalIds = [...new Set(candidates.map(candidate => candidate.task.parentGoalId).filter(Boolean))]
        const goalContext = await loadGoalContext({ db, projectId: project.id, goalIds })
        candidates.forEach(candidate => {
            entries.push(
                buildTaskEntry(candidate.task, {
                    projectId: project.id,
                    userId,
                    isObservedTask: candidate.isObservedTask,
                    focusKey,
                    timezoneContext,
                    now,
                    projectRank: projectRanks.get(project.id),
                    goalContext,
                })
            )
        })
    }
    return { entries, projectCount: projects.length }
}

/**
 * Pure: what became of one task by the end of its day. `current` is today's Today-list entry when
 * the task is on it, else `taskData` is the stored task (null when it no longer exists). `events`
 * are that day's moves off Today. A later due date counts as postponed only with a move recorded
 * during the day: without one the user left the task, and something after the day ended (the
 * nightly auto-postpone, which runs before this) moved it.
 */
function resolveOutcome({ entry, current, taskData, userId, dayEnd, events = [] }) {
    const moves = events.filter(event => event.key === entry.key)
    const lastMove = moves.length ? moves.reduce((latest, event) => (event.at > latest.at ? event : latest)) : null
    const base = {
        postponeCount: moves.length,
        lastPostponedAt: lastMove ? lastMove.at : null,
    }
    const laterDated = dueDate => {
        if (moves.length > 0) return { ...base, result: OUTCOME_POSTPONED, dueDate }
        return { ...base, result: OUTCOME_LEFT, dueDate, movedAfterDay: true }
    }

    if (current) {
        return current.dueDate !== null && current.dueDate <= dayEnd
            ? { ...base, result: OUTCOME_LEFT, dueDate: current.dueDate }
            : laterDated(current.dueDate)
    }
    if (!taskData || taskData.parentId) return { ...base, result: OUTCOME_GONE, dueDate: null }
    if (taskData.inDone === true || taskData.done === true) {
        return {
            ...base,
            result: OUTCOME_DONE,
            dueDate: null,
            completedAt: isFiniteNumber(taskData.completed) ? taskData.completed : null,
        }
    }
    const dueDate = getEffectiveDueDate(taskData, userId, entry.isObservedTask)
    if (isFiniteNumber(dueDate) && dueDate > dayEnd) return laterDated(dueDate)
    // Still open and due, but no longer on this user's Today (reassigned, visibility changed).
    return { ...base, result: OUTCOME_GONE, dueDate: isFiniteNumber(dueDate) ? dueDate : null }
}

function countOutcomes(entries) {
    const counts = { listed: entries.length, done: 0, postponed: 0, left: 0, gone: 0 }
    entries.forEach(entry => {
        const result = entry.outcome?.result
        if (result in counts) counts[result]++
    })
    return counts
}

const mapSuggestion = item => ({
    accepted: item.accepted === true,
    preselected: item.preselected === true,
    suggestedDestination: item.suggestedDestination || null,
    destination: item.destination || null,
})

/** The day's use of the postpone block; `declinedDone` = kept by the user and done that day. */
function countSuggestions(entries) {
    const counts = { offered: 0, accepted: 0, declined: 0, redirected: 0, declinedDone: 0 }
    entries.forEach(({ suggestion, outcome }) => {
        if (!suggestion) return
        counts.offered++
        if (suggestion.accepted) {
            counts.accepted++
            if (suggestion.destination !== suggestion.suggestedDestination) counts.redirected++
        } else {
            counts.declined++
            if (outcome?.result === OUTCOME_DONE) counts.declinedDone++
        }
    })
    return counts
}

/**
 * Closes the day `localDateKey`: an outcome for every listed task, plus the tasks that came onto
 * Today after the snapshot (postponed later that day, or still left open). Done tasks that were
 * added and finished within the day are not listed (they never reach a query of open tasks).
 */
async function closeInboxDay({ db, userId, localDateKey, timezoneContext, todayEntries, now }) {
    const ref = db.doc(dayPath(userId, localDateKey))
    const snapshot = await ref.get()
    if (!snapshot.exists) return { closed: false, reason: 'missing' }
    const day = snapshot.data() || {}
    if (!Array.isArray(day.tasks)) return { closed: false, reason: 'no-snapshot' }
    if (day.closedAt) return { closed: false, reason: 'already-closed' }

    const { end: dayEnd } = getLocalDayBounds(localDateKey, timezoneContext)
    const snapshotAt = isFiniteNumber(day.snapshotAt) ? day.snapshotAt : 0
    const eventsSnapshot = await db.collection(`${dayPath(userId, localDateKey)}/events`).get()
    const allEvents = eventsSnapshot.docs.map(doc => doc.data() || {}).filter(event => event.key)
    // Moves before the snapshot took tasks off the list before it was taken (the nightly
    // auto-postpone, late-night clean-up): they are not decisions about this day's list.
    const events = allEvents.filter(event => isFiniteNumber(event.at) && event.at >= snapshotAt)
    const todayByKey = new Map(todayEntries.map(entry => [entry.key, entry]))

    const listed = day.tasks
    const listedKeys = new Set(listed.map(entry => entry.key))
    const added = []
    const addedKeys = new Set()
    events.forEach(event => {
        if (listedKeys.has(event.key) || addedKeys.has(event.key) || !event.task) return
        addedKeys.add(event.key)
        added.push(event.task)
    })
    todayEntries.forEach(entry => {
        if (listedKeys.has(entry.key) || addedKeys.has(entry.key)) return
        if (entry.dueDate === null || entry.dueDate > dayEnd) return
        if (isFiniteNumber(entry.created) && entry.created > dayEnd) return
        addedKeys.add(entry.key)
        added.push(entry)
    })

    const all = [...listed, ...added]
    const needsRead = all.filter(entry => !todayByKey.has(entry.key))
    const docs = await Promise.all(
        needsRead.map(entry => db.doc(`items/${entry.projectId}/tasks/${entry.taskId}`).get())
    )
    const taskDataByKey = new Map(
        needsRead.map((entry, index) => [entry.key, docs[index].exists ? docs[index].data() || {} : null])
    )

    // What the user did with the postpone block of "Plan my day" (AT-3177, dailyPlanService.js), so
    // moves they confirmed there can be told apart from moves they made unprompted.
    const suggestionsSnapshot = await db
        .collection(`${dayPath(userId, localDateKey)}/${INBOX_DAY_SUGGESTIONS_COLLECTION}`)
        .get()
    const suggestionByKey = new Map()
    suggestionsSnapshot.docs
        .map(doc => doc.data() || {})
        .sort((a, b) => (a.appliedAt || 0) - (b.appliedAt || 0))
        .forEach(record => (record.offered || []).forEach(item => suggestionByKey.set(item.key, item)))

    const withOutcome = entry => ({
        ...entry,
        outcome: resolveOutcome({
            entry,
            current: todayByKey.get(entry.key) || null,
            taskData: taskDataByKey.get(entry.key) || null,
            userId,
            dayEnd,
            events,
        }),
        ...(suggestionByKey.has(entry.key) && { suggestion: mapSuggestion(suggestionByKey.get(entry.key)) }),
    })
    const tasks = listed.map(withOutcome)
    const addedTasks = added.slice(0, MAX_INBOX_DAY_TASKS).map(withOutcome)

    await ref.set(
        {
            closedAt: now,
            tasks,
            addedTasks,
            counts: countOutcomes(tasks),
            addedCounts: countOutcomes(addedTasks),
            // Phase 1 silent test run: how the snapshot's predictions held up (AT-3169).
            predictionScore: prediction().scorePredictions(tasks, { timezoneOffset: day.timezoneOffset }),
            suggestionCounts: countSuggestions(tasks),
            postponeEventCount: events.length,
            postponeEventsBeforeSnapshot: allEvents.length - events.length,
        },
        { merge: true }
    )
    return { closed: true, listed: tasks.length, added: addedTasks.length }
}

/**
 * Once per user and local day (the first hourly run of the day; the record itself is the marker):
 * snapshot today's Today list and close yesterday. Runs for every active user, whether or not
 * nightly auto-postpone is on for them. Never throws.
 */
async function recordInboxDay({ db = admin.firestore(), userId, userData = {}, now = Date.now(), clock = Date.now }) {
    try {
        const { resolveTimezoneContext, getMomentInTimezone } = autoPostpone()
        const timezoneContext = resolveTimezoneContext(userData)
        const localNow = getMomentInTimezone(now, timezoneContext)
        const localDateKey = localNow.format('YYYY-MM-DD')
        const ref = db.doc(dayPath(userId, localDateKey))
        const existing = await ref.get()
        if (existing.exists && Array.isArray(existing.data()?.tasks)) {
            return { recorded: false, reason: 'already-recorded', localDateKey }
        }

        const { entries: todayEntries, projectCount } = await collectTodayList({
            db,
            userId,
            userData,
            timezoneContext,
            now,
        })
        const snapshotAt = Math.max(now, clock())

        let closeResult = { closed: false, reason: 'not-run' }
        try {
            closeResult = await closeInboxDay({
                db,
                userId,
                localDateKey: localNow.clone().subtract(1, 'day').format('YYYY-MM-DD'),
                timezoneContext,
                todayEntries,
                now,
            })
        } catch (error) {
            console.warn('[inboxDayDataset] Could not close the previous day', { userId, error: error.message })
        }

        // After the close, so yesterday's outcomes are learned from too. Never blocks the snapshot.
        let predictedEntries = todayEntries
        let predictionDays = 0
        let predictionReliability = null
        try {
            const { loadHistoryDays, buildPredictionModel, predictEntry, buildReliability, isPreselected } =
                prediction()
            const history = await loadHistoryDays({ db, userId, localDateKey, collection: INBOX_DAYS_COLLECTION })
            const model = buildPredictionModel(history, { now })
            predictionDays = model.days
            predictionReliability = buildReliability(history)
            predictedEntries = todayEntries.map(entry => {
                const entryPrediction = predictEntry(model, entry, { now })
                return {
                    ...entry,
                    prediction: {
                        ...entryPrediction,
                        // Starts ticked in the postpone block of "Plan my day" (AT-3177).
                        preselect: isPreselected(predictionReliability, entry, entryPrediction),
                    },
                }
            })
        } catch (error) {
            console.warn('[inboxDayDataset] Could not predict the day', { userId, error: error.message })
        }

        await ref.set(
            {
                schemaVersion: INBOX_DAY_SCHEMA_VERSION,
                localDateKey,
                timezoneOffset: localNow.utcOffset(),
                // The moment the list was read, not the start of the hourly run: the nightly
                // auto-postpone writes (and their move events) land in between.
                snapshotAt,
                snapshotLocalTime: localNow.format('HH:mm'),
                // The scale of `projectRank`: the user's active projects, sidebar order.
                projectCount,
                taskCount: todayEntries.length,
                truncated: todayEntries.length > MAX_INBOX_DAY_TASKS,
                // Closed days the predictions learned from (0: no prediction has a basis yet).
                predictionDays,
                predictionReliability,
                tasks: predictedEntries.slice(0, MAX_INBOX_DAY_TASKS),
            },
            { merge: true }
        )
        return { recorded: true, localDateKey, taskCount: todayEntries.length, closeResult }
    } catch (error) {
        console.warn('[inboxDayDataset] Could not record the inbox day', { userId, error: error.message })
        return { recorded: false, reason: 'failed' }
    }
}

module.exports = {
    INBOX_DAYS_COLLECTION,
    INBOX_DAY_SCHEMA_VERSION,
    INBOX_DAY_SUGGESTIONS_COLLECTION,
    MAX_INBOX_DAY_TASKS,
    OUTCOME_DONE,
    OUTCOME_POSTPONED,
    OUTCOME_LEFT,
    OUTCOME_GONE,
    taskKey,
    getLocalDayBounds,
    getPeopleFeatures,
    resolveMilestone,
    getProjectRanks,
    buildTaskEntry,
    detectDueDateMovesLater,
    isMoveOffToday,
    recordInboxPostponesIfChanged,
    recordInboxPriorityChange,
    resolveOutcome,
    closeInboxDay,
    recordInboxDay,
}
