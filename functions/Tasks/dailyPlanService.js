const admin = require('firebase-admin')
const moment = require('moment')

const { canAccessObject } = require('../shared/privacyAccess')
const { createUndoActionRecord, MAX_OPERATIONS_PER_ACTION } = require('../shared/UndoActionService')
const { FocusTaskService } = require('../shared/FocusTaskService')
const { getDateToMoveTaskInAutoPostpone } = require('./autoPostponeTasksCloud')
const { getPostponeStep, getPostponeStepUpdate } = require('../shared/postponeLadder')
const { PRIORITY_ROUND_SCHEMA_VERSION, buildPriorityRoundRow, getPriorityRoundPath } = require('./priorityRounds')
const { buildGoalOperation, isGoalOnActorsToday } = require('./projectPostponeService')

// = inboxDayDataset.INBOX_DAY_SUGGESTIONS_COLLECTION; not required from there to keep this callable light.
const INBOX_DAY_SUGGESTIONS_COLLECTION = 'suggestions'

/**
 * AT-3142 — apply "Today's plan" (capacity-aware positive daily selection).
 *
 * The client reviews Anna's proposal and sends ONE decision per task that is on the user's Today:
 *
 *   - `plan`     the task is in today's plan with priority must_do / should_do / could_do;
 *   - `postpone` the task moves along the existing auto-postpone ladder (3 days → week → month →
 *                3 months → 6 months → year → Someday), computed HERE from the stored counter;
 *   - `keep`     not planned, stays due today; a Must/Should/Could priority becomes Do later so the
 *                planned tasks lead the list.
 *
 * Everything is written in one transaction together with ONE undo record
 * (`users/{uid}/undoActions/{requestId}`, the existing Undo bar shows it) and the plan record
 * (`users/{uid}/dailyPlans/{localDateKey}`). Each undo operation carries `skipIfChanged` and
 * `requiredCurrentFields: { inDone: false }`: Undo restores only what this plan changed, leaves a
 * task completed since alone and never overwrites a task edited after the apply.
 *
 * `destinationKey` (AT-3177) is the date the user saw and confirmed for a `postpone` ('1d' … '1y',
 * 'someday', or 'YYYY-MM-DD' after today for any other day picked in the postpone popup); the server
 * turns it into the date. Without it the ladder decides (older clients, the plan card in chats).
 *
 * `mode: 'suggestions'` (AT-3177) applies only the postpone block of the dialog: every decision is a
 * `postpone`, the user goes on planning afterwards, so there is no plan record. What was offered and
 * what the user made of it goes to `users/{uid}/inboxDays/{localDateKey}/suggestions/{requestId}`
 * (server-owned like the day), where closing the day picks it up (inboxDayDataset.js).
 *
 * `mode: 'must'` is what the dialog sends since 2026-12-21: `plan` makes the task a Must or a Should, `keep` takes
 * a Must away again and, only with `priority: 'none'`, a Should (dialogs before the Should button sent a plain
 * `keep` for every untouched Should). Every other task keeps its date and priority, because the user goes on in the normal
 * lists, and nothing is held back from Someday (nobody was asked). Requests without a mode keep the
 * rules above (the plan card in chats, older clients).
 *
 * Every applied plan (all modes but `suggestions`) also writes its own round, `priorityRounds/{requestId}` below the
 * inbox day (priorityRounds.js): Anna's proposal, the priority before and the user's choice per task. The plan record
 * is only the latest one. Undo marks the round (`undoneAt`), it does not delete it.
 *
 * Someday is opt-in: a `postpone` whose stored counter leads to Someday is only applied with
 * `confirmSomeday: true`, so a counter that changed between the review and the apply cannot send a
 * task to Someday the user did not see. Tasks that would have gone to Someday but were kept are
 * recorded as `somedayHoldTaskKeys`; the nightly auto-postpone (`autoPostponeTasksCloud.js`) does not
 * send those to Someday until the user's next applied plan decides again.
 *
 * Authority: the caller is always `request.auth.uid`; every project is checked against
 * `projects/{pid}.userIds` inside the transaction and every task against its visibility, exactly
 * the authority the existing bulk auto-postpone callable has. Only tasks that are on the caller's
 * Today (effective due date today or earlier, open, top level) are changed; anything else is
 * reported as skipped. Observed tasks only get the observer's own due date moved, never the
 * owner's priority.
 */

const BACKLOG_DATE = Number.MAX_SAFE_INTEGER
const MAX_PLAN_TASKS = MAX_OPERATIONS_PER_ACTION
const PLAN_PRIORITIES = new Set(['must_do', 'should_do', 'could_do'])
const DECISIONS = new Set(['plan', 'postpone', 'keep'])
const MODE_PLAN = 'plan'
const MODE_SUGGESTIONS = 'suggestions'
const MODE_MUST = 'must'
const MODES = new Set([MODE_PLAN, MODE_SUGGESTIONS, MODE_MUST])
const DESTINATION_SOMEDAY = 'someday'
// Keep in step with DESTINATIONS in utils/dailyPlan/dailyPlanModel.js.
const DESTINATION_OFFSETS = {
    '1d': [1, 'day'],
    '3d': [3, 'days'],
    '1w': [1, 'week'],
    '1m': [1, 'month'],
    '3m': [3, 'months'],
    '6m': [6, 'months'],
    '1y': [1, 'year'],
}
const isDestinationKey = value =>
    value === DESTINATION_SOMEDAY || (typeof value === 'string' && Object.hasOwn(DESTINATION_OFFSETS, value))
// Both are 'YYYY-MM-DD', so they compare as text.
const isDateKeyAfter = (value, localDateKey) =>
    typeof value === 'string' && moment.utc(value, 'YYYY-MM-DD', true).isValid() && value > localDateKey

/** The due date of a destination: that day, at the current local time, like every other postpone. */
const getDestinationDate = (destinationKey, localNow) => {
    if (destinationKey === DESTINATION_SOMEDAY) return BACKLOG_DATE
    if (DESTINATION_OFFSETS[destinationKey]) return localNow.add(...DESTINATION_OFFSETS[destinationKey]).valueOf()
    const [year, month, date] = destinationKey.split('-').map(Number)
    return localNow.set({ year, month: month - 1, date }).valueOf()
}
const MAX_ESTIMATE_MINUTES = 24 * 60
// Anna's proposal per row (utils/dailyPlan/dailyPlanModel.js `proposePlan`). Descriptive only: it is
// stored with the plan for the daily inbox dataset and never decides what is written.
const PROPOSAL_TIERS = new Set(['must', 'should', 'could', 'later'])
const PROPOSAL_RULES = new Set([
    'yourMust',
    'focus',
    'yourPriority',
    'milestoneAtRisk',
    'workedOnYesterday',
    'goal',
    'ranked',
    'noRoom',
    'doLater',
    'you',
    'suggested',
])

class DailyPlanError extends Error {
    constructor(code, message) {
        super(message)
        this.code = code
    }
}

const isValidId = value => typeof value === 'string' && !!value.trim() && !value.includes('/') && value.length <= 128

const taskKey = (projectId, taskId) => `${projectId}:${taskId}`

function normalizeDailyPlanRequest(data) {
    if (!data || typeof data !== 'object') throw new DailyPlanError('invalid-argument', 'A request object is required')
    if (!isValidId(data.requestId)) throw new DailyPlanError('invalid-argument', 'A valid requestId is required')
    if (!Number.isInteger(data.timezoneOffset) || Math.abs(data.timezoneOffset) > 840) {
        throw new DailyPlanError('invalid-argument', 'A valid timezoneOffset in minutes is required')
    }
    if (typeof data.localDateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.localDateKey)) {
        throw new DailyPlanError('invalid-argument', 'A valid localDateKey is required')
    }
    if (!Array.isArray(data.tasks) || data.tasks.length === 0) {
        throw new DailyPlanError('invalid-argument', 'At least one task decision is required')
    }
    if (data.tasks.length > MAX_PLAN_TASKS) {
        throw new DailyPlanError('invalid-argument', `A plan can contain at most ${MAX_PLAN_TASKS} tasks`)
    }

    const mode = data.mode === undefined ? MODE_PLAN : data.mode
    if (!MODES.has(mode)) {
        throw new DailyPlanError('invalid-argument', 'mode is not valid')
    }

    const seen = new Set()
    const tasks = data.tasks.map((item, index) => {
        const invalid = () => new DailyPlanError('invalid-argument', `tasks[${index}] is not a valid plan decision`)
        if (!item || typeof item !== 'object') throw invalid()
        const { projectId, taskId, decision, isObservedTask } = item
        if (!isValidId(projectId) || !isValidId(taskId) || !DECISIONS.has(decision)) throw invalid()
        if (typeof isObservedTask !== 'boolean') throw invalid()
        if (decision === 'plan' && !PLAN_PRIORITIES.has(item.priority)) throw invalid()
        if (mode === MODE_SUGGESTIONS && decision !== 'postpone') throw invalid()
        if (mode === MODE_MUST && (decision === 'postpone' || (decision === 'plan' && item.priority === 'could_do'))) {
            throw invalid()
        }
        const hasDestination = item.destinationKey !== undefined && item.destinationKey !== null
        const validDestination =
            isDestinationKey(item.destinationKey) || isDateKeyAfter(item.destinationKey, data.localDateKey)
        if (hasDestination && (decision !== 'postpone' || !validDestination)) throw invalid()
        const key = taskKey(projectId, taskId)
        if (seen.has(key)) {
            throw new DailyPlanError('invalid-argument', `tasks[${index}] repeats a task already in the plan`)
        }
        seen.add(key)
        const estimate = Number(item.estimateMinutes)
        return {
            projectId,
            taskId,
            key,
            decision,
            isObservedTask,
            priority: decision === 'plan' ? item.priority : null,
            clearShould: mode === MODE_MUST && decision === 'keep' && item.priority === 'none',
            confirmSomeday: decision === 'postpone' && item.confirmSomeday === true,
            destinationKey: hasDestination ? item.destinationKey : null,
            estimateMinutes:
                Number.isFinite(estimate) && estimate >= 0 ? Math.min(Math.round(estimate), MAX_ESTIMATE_MINUTES) : 0,
            proposedTier: PROPOSAL_TIERS.has(item.proposedTier) ? item.proposedTier : null,
            proposedRule: PROPOSAL_RULES.has(item.proposedRule) ? item.proposedRule : null,
        }
    })

    const budget = Number(data.budgetMinutes)
    return {
        requestId: data.requestId.trim(),
        timezoneOffset: data.timezoneOffset,
        localDateKey: data.localDateKey,
        mode,
        tasks,
        offered: mode === MODE_SUGGESTIONS ? normalizeOffered(data.offered, tasks) : [],
        budgetMinutes:
            Number.isFinite(budget) && budget >= 0 ? Math.min(Math.round(budget), MAX_ESTIMATE_MINUTES) : null,
    }
}

/**
 * The rows of the postpone block as the user left them. Descriptive only (it never decides what is
 * written): `accepted` and `destination` come from the decisions, not from this list.
 */
function normalizeOffered(offered, tasks) {
    const destinationByKey = new Map(tasks.map(task => [task.key, task.destinationKey]))
    const seen = new Set()
    return (Array.isArray(offered) ? offered : [])
        .slice(0, MAX_PLAN_TASKS)
        .filter(item => {
            if (!item || !isValidId(item.projectId) || !isValidId(item.taskId)) return false
            const key = taskKey(item.projectId, item.taskId)
            if (seen.has(key)) return false
            seen.add(key)
            return true
        })
        .map(item => {
            const key = taskKey(item.projectId, item.taskId)
            const confidence = Number(item.confidence)
            return {
                key,
                preselected: item.preselected === true,
                confidence: Number.isFinite(confidence) && confidence >= 0 && confidence <= 1 ? confidence : null,
                suggestedDestination: isDestinationKey(item.suggestedDestination) ? item.suggestedDestination : null,
                accepted: destinationByKey.has(key),
                destination: destinationByKey.get(key) || null,
            }
        })
}

/** What Anna proposed for each row next to what the user sent, for the daily inbox dataset. */
const buildProposalRecord = tasks =>
    tasks
        .filter(task => task.proposedTier)
        .map(task => ({ key: task.key, tier: task.proposedTier, rule: task.proposedRule, decision: task.decision }))

const getRecurrenceType = task =>
    task?.recurrence && typeof task.recurrence === 'object' ? task.recurrence.type : task?.recurrence

// before/beforeMissingFields of exactly the fields `after` touches (dotted paths included).
function captureBefore(task, after) {
    const before = {}
    const beforeMissingFields = []
    Object.keys(after).forEach(field => {
        const value = String(field)
            .split('.')
            .reduce((current, part) => (current === undefined || current === null ? undefined : current[part]), task)
        if (value === undefined) beforeMissingFields.push(field)
        else before[field] = value
    })
    return { before, beforeMissingFields }
}

function buildOperation(projectId, taskId, task, after, extraRequired = {}) {
    const { before, beforeMissingFields } = captureBefore(task, after)
    return {
        objectType: 'task',
        projectId,
        objectId: taskId,
        kind: 'update',
        before,
        after,
        beforeMissingFields,
        skipIfMissing: true,
        skipIfChanged: true,
        requiredCurrentFields: { inDone: false, ...extraRequired },
    }
}

// The primary-task fields a postpone writes; identical to autoPostponeTaskCloud / projectPostponeService.
function buildPostponeFields(task, newDueDate, sortIndex, localNow) {
    const after = { dueDate: newDueDate, sortIndex }
    if (newDueDate > task.dueDate) {
        after.timesPostponed = (task.timesPostponed || 0) + 1
        Object.assign(after, getPostponeStepUpdate(newDueDate, localNow))
        after.priority = 'none'
        const recurrence = getRecurrenceType(task)
        if (recurrence && recurrence !== 'never' && !task.recurrenceOriginalDueDate) {
            after.recurrenceOriginalDueDate = task.dueDate
        }
    }
    return after
}

/**
 * Pure decision for one stored task. Returns
 *   { status: 'skipped', reason } or
 *   { status: 'ok', after (may be empty), postponed, newDueDate, somedayHold }.
 */
function resolveTaskChange({
    request,
    task,
    actorUserId,
    endOfToday,
    timezoneOffset,
    now,
    sortIndex,
    mode = MODE_PLAN,
}) {
    if (!task) return { status: 'skipped', reason: 'not-found' }
    if (task.done === true || task.inDone === true) return { status: 'skipped', reason: 'completed' }
    if (task.parentId !== null && task.parentId !== undefined) return { status: 'skipped', reason: 'subtask' }
    if (!canAccessObject(task, actorUserId)) {
        throw new DailyPlanError('permission-denied', `No access to task: ${request.taskId}`)
    }
    if (request.isObservedTask && !(Array.isArray(task.observersIds) && task.observersIds.includes(actorUserId))) {
        throw new DailyPlanError('permission-denied', `You are not observing task: ${request.taskId}`)
    }

    const effectiveDueDate = request.isObservedTask ? task.dueDateByObserversIds?.[actorUserId] : task.dueDate
    if (!Number.isFinite(effectiveDueDate) || effectiveDueDate >= BACKLOG_DATE || effectiveDueDate > endOfToday) {
        return { status: 'skipped', reason: 'not-due-today' }
    }

    const timezoneContext = { offsetMinutes: timezoneOffset }
    const ladderDate = getDateToMoveTaskInAutoPostpone(
        getPostponeStep(task),
        request.isObservedTask,
        timezoneContext,
        now
    )
    const wouldGoToSomeday = !request.isObservedTask && ladderDate === BACKLOG_DATE

    if (request.decision === 'postpone') {
        const newDueDate = request.destinationKey
            ? getDestinationDate(request.destinationKey, moment(now).utcOffset(timezoneOffset))
            : ladderDate
        if (newDueDate === BACKLOG_DATE && !request.confirmSomeday) {
            return { status: 'skipped', reason: 'someday-not-confirmed', somedayHold: true }
        }
        if (request.isObservedTask) {
            return {
                status: 'ok',
                after: { [`dueDateByObserversIds.${actorUserId}`]: newDueDate },
                postponed: true,
                newDueDate,
                somedayHold: false,
            }
        }
        return {
            status: 'ok',
            after: buildPostponeFields(task, newDueDate, sortIndex, moment(now).utcOffset(timezoneOffset)),
            postponed: true,
            newDueDate,
            somedayHold: false,
        }
    }

    // The owner's priority is not the observer's to set.
    if (request.isObservedTask) return { status: 'ok', after: {}, postponed: false, somedayHold: false }

    const currentPriority = task.priority || 'none'
    const after = {}
    if (request.decision === 'plan' && currentPriority !== request.priority) after.priority = request.priority
    if (mode === MODE_MUST) {
        const takenAway = currentPriority === 'must_do' || (request.clearShould && currentPriority === 'should_do')
        if (request.decision === 'keep' && takenAway) after.priority = 'none'
        return { status: 'ok', after, postponed: false, somedayHold: false }
    }
    if (request.decision === 'keep' && PLAN_PRIORITIES.has(currentPriority)) after.priority = 'do_later'
    return { status: 'ok', after, postponed: false, somedayHold: request.decision === 'keep' && wouldGoToSomeday }
}

const getPrioritiesLabel = planned => {
    const should = planned.filter(item => item.priority === 'should_do').length
    return `Set ${planned.length - should} Must${should > 0 ? ` and ${should} Should` : ''} tasks for today`
}

/**
 * AT-3177 (owner 2026-12-22): a goal whose last tasks on the user's Today this plan postpones goes with them, to the
 * earliest date one of them got; otherwise it stays behind on Today as an empty goal. Only a goal that is on the
 * user's Today through the user's own reminder (as for the project postpone, `isGoalOnActorsToday`), and only when
 * none of the user's other open tasks of that goal is due today or earlier. Reads only; returns the goal writes.
 */
async function readGoalsToMove({
    transaction,
    db,
    goalMoves,
    projectsById,
    actorUserId,
    endOfToday,
    timezoneOffset,
    now,
}) {
    const goalUpdates = []
    for (const move of goalMoves.values()) {
        const goalRef = db.doc(`goals/${move.projectId}/items/${move.goalId}`)
        const goalSnapshot = await transaction.get(goalRef)
        const goal = goalSnapshot.exists ? goalSnapshot.data() : null
        const isGuide = !!projectsById[move.projectId]?.parentTemplateId
        if (!goal || !isGoalOnActorsToday(goal, actorUserId, endOfToday, isGuide)) continue

        // Equality filters only: served by the single-field indexes, no composite index.
        const goalTasks = await transaction.get(
            db
                .collection(`items/${move.projectId}/tasks`)
                .where('parentGoalId', '==', move.goalId)
                .where('currentReviewerId', '==', actorUserId)
                .where('inDone', '==', false)
        )
        const somethingStaysToday = goalTasks.docs.some(doc => {
            if (move.taskIds.has(doc.id)) return false
            const task = doc.data()
            return (
                !task.parentId &&
                task.done !== true &&
                canAccessObject(task, actorUserId) &&
                Number.isFinite(task.dueDate) &&
                task.dueDate <= endOfToday
            )
        })
        if (somethingStaysToday) continue

        const { ref, after, operation } = buildGoalOperation({
            doc: { id: move.goalId, ref: goalSnapshot.ref || goalRef, data: () => goal },
            actorUserId,
            mode: 'date',
            date: move.date,
            timezoneOffset,
            now,
            projectId: move.projectId,
        })
        // Like the tasks of the plan: an undo leaves a goal alone that was moved again since.
        goalUpdates.push({ ref, after, operation: { ...operation, skipIfChanged: true } })
    }
    return goalUpdates
}

async function executeApplyDailyPlan({ actorUserId, data, db = admin.firestore(), now = Date.now() }) {
    if (!actorUserId) throw new DailyPlanError('permission-denied', 'Authentication required')
    const { requestId, timezoneOffset, localDateKey, mode, tasks, offered, budgetMinutes } =
        normalizeDailyPlanRequest(data)

    const localNow = moment(now).utcOffset(timezoneOffset)
    // A review left open over midnight must not plan "today" with yesterday's decisions.
    if (localNow.format('YYYY-MM-DD') !== localDateKey) {
        throw new DailyPlanError('failed-precondition', 'This plan was made for another day. Please review it again.')
    }
    const endOfToday = localNow.clone().endOf('day').valueOf()

    const actionRef = db.doc(`users/${actorUserId}/undoActions/${requestId}`)
    const planRef = db.doc(`users/${actorUserId}/dailyPlans/${localDateKey}`)
    const suggestionsRef = db.doc(
        `users/${actorUserId}/inboxDays/${localDateKey}/${INBOX_DAY_SUGGESTIONS_COLLECTION}/${requestId}`
    )
    const roundRef =
        mode === MODE_SUGGESTIONS ? null : db.doc(getPriorityRoundPath(actorUserId, localDateKey, requestId))
    const userRef = db.doc(`users/${actorUserId}`)
    const projectIds = [...new Set(tasks.map(task => task.projectId))]

    const result = await db.runTransaction(async transaction => {
        const existing = await transaction.get(actionRef)
        if (existing.exists) {
            const operations = Array.isArray(existing.data()?.operations) ? existing.data().operations : []
            const updatedGoalCount = operations.filter(operation => operation.objectType === 'goal').length
            return {
                actionId: requestId,
                updatedTaskCount: operations.length - updatedGoalCount,
                updatedGoalCount,
                duplicate: true,
                skipped: [],
            }
        }
        // A round that changed no task has no undo record; its retry must not replace a newer plan either.
        if (roundRef && (await transaction.get(roundRef)).exists) {
            return { actionId: null, updatedTaskCount: 0, duplicate: true, skipped: [] }
        }

        // Membership is projects/{pid}.userIds, read inside the transaction.
        const projectsById = {}
        for (const projectId of projectIds) {
            const projectSnapshot = await transaction.get(db.doc(`projects/${projectId}`))
            const userIds = projectSnapshot.exists ? projectSnapshot.data()?.userIds : null
            if (!Array.isArray(userIds) || !userIds.includes(actorUserId)) {
                throw new DailyPlanError('permission-denied', `No access to project: ${projectId}`)
            }
            projectsById[projectId] = projectSnapshot.data()
        }

        const userSnapshot = await transaction.get(userRef)
        const userData = userSnapshot.exists ? userSnapshot.data() || {} : {}

        const taskSnapshots = await Promise.all(
            tasks.map(request => transaction.get(db.doc(`items/${request.projectId}/tasks/${request.taskId}`)))
        )

        const operations = []
        const skipped = []
        const somedayHoldTaskKeys = []
        const planned = []
        const postponedTaskKeys = []
        const keptTaskKeys = []
        const roundRows = []
        const subtaskReads = []
        const goalMoves = new Map()
        let postponedFocusTask = null

        tasks.forEach((request, index) => {
            const snapshot = taskSnapshots[index]
            const task = snapshot.exists ? snapshot.data() : null
            const change = resolveTaskChange({
                request,
                task,
                actorUserId,
                endOfToday,
                timezoneOffset,
                now,
                sortIndex: now + index,
                mode,
            })
            if (change.somedayHold) somedayHoldTaskKeys.push(request.key)
            if (change.status === 'skipped') {
                skipped.push({ projectId: request.projectId, taskId: request.taskId, reason: change.reason })
                if (change.reason === 'someday-not-confirmed') keptTaskKeys.push(request.key)
                return
            }

            if (request.decision === 'plan') {
                planned.push({
                    key: request.key,
                    projectId: request.projectId,
                    priority: request.priority,
                    minutes: request.estimateMinutes,
                })
            } else if (request.decision === 'postpone') {
                postponedTaskKeys.push(request.key)
            } else {
                keptTaskKeys.push(request.key)
            }
            // The owner's priority is not the observer's choice, and a postpone is recorded as an event of the day.
            if (request.decision !== 'postpone' && !request.isObservedTask) {
                roundRows.push(buildPriorityRoundRow({ request, task, after: change.after, mode }))
            }

            if (Object.keys(change.after).length > 0) {
                operations.push({
                    ref: snapshot.ref || db.doc(`items/${request.projectId}/tasks/${request.taskId}`),
                    operation: buildOperation(request.projectId, request.taskId, task, change.after),
                })
            }

            if (change.postponed && !request.isObservedTask && isValidId(task.parentGoalId)) {
                const goalKey = taskKey(request.projectId, task.parentGoalId)
                const move = goalMoves.get(goalKey) || {
                    projectId: request.projectId,
                    goalId: task.parentGoalId,
                    date: change.newDueDate,
                    taskIds: new Set(),
                }
                move.date = Math.min(move.date, change.newDueDate)
                move.taskIds.add(request.taskId)
                goalMoves.set(goalKey, move)
            }

            if (change.postponed && !request.isObservedTask && Array.isArray(task.subtaskIds)) {
                task.subtaskIds.filter(isValidId).forEach(subtaskId =>
                    subtaskReads.push({
                        projectId: request.projectId,
                        parentId: request.taskId,
                        subtaskId,
                        newDueDate: change.newDueDate,
                    })
                )
            }

            if (
                change.postponed &&
                !postponedFocusTask &&
                userData.inFocusTaskId === request.taskId &&
                userData.inFocusTaskProjectId === request.projectId
            ) {
                postponedFocusTask = {
                    projectId: request.projectId,
                    taskId: request.taskId,
                    parentGoalId: task.parentGoalId || null,
                }
            }
        })

        // Bound the work before reading the subtasks: every one of them could become an operation.
        if (operations.length + subtaskReads.length > MAX_OPERATIONS_PER_ACTION) {
            throw new DailyPlanError(
                'failed-precondition',
                'This plan changes too many tasks to undo as one action. Please postpone fewer tasks.'
            )
        }

        // Subtasks travel with their parent, as in autoPostponeTaskCloud.
        const subtaskSnapshots = await Promise.all(
            subtaskReads.map(read => transaction.get(db.doc(`items/${read.projectId}/tasks/${read.subtaskId}`)))
        )
        subtaskReads.forEach((read, index) => {
            const snapshot = subtaskSnapshots[index]
            const subtask = snapshot.exists ? snapshot.data() : null
            if (!subtask || subtask.inDone === true || subtask.done === true || subtask.parentId !== read.parentId)
                return
            if (!canAccessObject(subtask, actorUserId)) return
            if (Number.isFinite(subtask.dueDate) && subtask.dueDate >= read.newDueDate) return
            const after = {
                dueDate: read.newDueDate,
                priority: 'none',
                timesPostponed: (subtask.timesPostponed || 0) + 1,
                ...getPostponeStepUpdate(read.newDueDate, localNow),
            }
            operations.push({
                ref: snapshot.ref || db.doc(`items/${read.projectId}/tasks/${read.subtaskId}`),
                operation: buildOperation(read.projectId, read.subtaskId, subtask, after, { parentId: read.parentId }),
            })
        })

        const goalUpdates = await readGoalsToMove({
            transaction,
            db,
            goalMoves,
            projectsById,
            actorUserId,
            endOfToday,
            timezoneOffset,
            now,
        })

        if (operations.length + goalUpdates.length > MAX_OPERATIONS_PER_ACTION) {
            throw new DailyPlanError(
                'failed-precondition',
                'This plan changes too many tasks to undo as one action. Please postpone fewer tasks.'
            )
        }

        operations.forEach(({ ref, operation }) => {
            transaction.update(ref, { ...operation.after, lastEditionDate: now, lastEditorId: actorUserId })
        })
        // As the project postpone writes a goal: only the reminder (and the goal's own postpone count).
        goalUpdates.forEach(({ ref, after }) => transaction.update(ref, after))

        const actionId = operations.length + goalUpdates.length > 0 ? requestId : null
        if (actionId) {
            transaction.set(actionRef, {
                ...createUndoActionRecord({
                    actionId,
                    initiatorId: actorUserId,
                    label:
                        mode === MODE_SUGGESTIONS
                            ? `Postponed ${postponedTaskKeys.length} suggested tasks${
                                  goalUpdates.length ? ` and ${goalUpdates.length} goals` : ''
                              }`
                            : mode === MODE_MUST
                              ? getPrioritiesLabel(planned)
                              : `Applied today’s plan (${planned.length} planned, ${postponedTaskKeys.length} postponed)`,
                    operations: [
                        ...operations.map(({ operation }) => operation),
                        ...goalUpdates.map(({ operation }) => operation),
                    ],
                    createdAt: now,
                }),
                // Lets Undo find and mark the round.
                ...(roundRef && { priorityRoundDate: localDateKey }),
            })
        }

        if (mode === MODE_SUGGESTIONS) {
            transaction.set(suggestionsRef, { localDateKey, requestId, actionId, appliedAt: now, offered })
        } else {
            transaction.set(planRef, {
                localDateKey,
                requestId,
                actionId,
                appliedAt: now,
                timezoneOffset,
                planned,
                plannedMinutes: planned.reduce((total, item) => total + item.minutes, 0),
                postponedTaskKeys,
                keptTaskKeys,
                somedayHoldTaskKeys,
                budgetMinutes,
                proposal: buildProposalRecord(tasks),
            })
            transaction.set(roundRef, {
                schemaVersion: PRIORITY_ROUND_SCHEMA_VERSION,
                localDateKey,
                requestId,
                actionId,
                appliedAt: now,
                timezoneOffset,
                mode,
                undoneAt: null,
                tasks: roundRows,
            })
        }

        return {
            actionId,
            updatedTaskCount: operations.length,
            updatedGoalCount: goalUpdates.length,
            plannedCount: planned.length,
            postponedCount: postponedTaskKeys.length,
            keptCount: keptTaskKeys.length,
            duplicate: false,
            skipped,
            postponedFocusTask,
        }
    })

    if (result.postponedFocusTask) {
        const { projectId, taskId, parentGoalId } = result.postponedFocusTask
        // Already committed: a failed focus refresh must not report a failed plan, and the
        // conditional write never overrides a focus the user picked meanwhile (AT-2251).
        try {
            await new FocusTaskService({ database: db }).findAndSetNewFocusTask(
                actorUserId,
                projectId,
                parentGoalId,
                taskId,
                timezoneOffset,
                null,
                { expectedCurrentFocusTaskId: taskId }
            )
        } catch (error) {
            console.warn('[dailyPlan] Could not refresh focus after applying the plan', { error: error.message })
        }
    }

    const { postponedFocusTask, ...response } = result
    return { success: true, ...response }
}

/**
 * Keys ("projectId:taskId") the nightly auto-postpone must not send to Someday: the Someday
 * tasks the user explicitly kept in their latest applied plan. Returns null when the plan record
 * cannot be read, so the caller can fail closed (no automatic Someday at all for that run).
 */
async function loadSomedayHoldTaskKeys(db, userId) {
    try {
        const snapshot = await db.collection(`users/${userId}/dailyPlans`).orderBy('appliedAt', 'desc').limit(1).get()
        const latest = snapshot.docs[0]?.data()
        return new Set(Array.isArray(latest?.somedayHoldTaskKeys) ? latest.somedayHoldTaskKeys : [])
    } catch (error) {
        console.warn('[dailyPlan] Could not read Someday holds', { userId, error: error.message })
        return null
    }
}

module.exports = {
    DailyPlanError,
    MAX_PLAN_TASKS,
    executeApplyDailyPlan,
    loadSomedayHoldTaskKeys,
    normalizeDailyPlanRequest,
    resolveTaskChange,
}
