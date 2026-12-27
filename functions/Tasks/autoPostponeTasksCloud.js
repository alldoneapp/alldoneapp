const admin = require('firebase-admin')
const moment = require('moment-timezone')

const { BatchWrapper } = require('../BatchWrapper/batchWrapper')
const { createTaskDueDateChangedFeed, createTaskPriorityChangedFeed } = require('../Feeds/tasksFeeds')
const { tryAddFollower } = require('../Followers/followerHelper')
const { FOLLOWER_TASKS_TYPE } = require('../Followers/FollowerConstants')
const { loadFeedsGlobalState } = require('../GlobalState/globalState')
const { FocusTaskService } = require('../shared/FocusTaskService')
const { TaskRetrievalService } = require('../shared/TaskRetrievalService')
const {
    BACKLOG_DATE_NUMERIC,
    DEFAULT_WORKSTREAM_ID,
    FEED_PUBLIC_FOR_ALL,
    generateSortIndex,
} = require('../Utils/HelperFunctionsCloud')
const { mapProjectData, mapTaskData } = require('../Utils/MapDataFuncions')
const { getPostponeStep, getPostponeStepUpdate } = require('../shared/postponeLadder')
const { FieldValue } = require('firebase-admin/firestore')

const AUTO_POSTPONE_AFTER_DAYS_OVERDUE_DEFAULT = 3
const AUTO_POSTPONE_AFTER_DAYS_OVERDUE_NEVER = 0
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000
const ALLOWED_AUTO_POSTPONE_VALUES = new Set([0, 1, 2, 3, 5, 7, 14, 30])
const RECURRENCE_NEVER = 'never'
const TASK_PRIORITY_NONE = 'none'
const NON_EMPTY_TASK_PRIORITIES = new Set(['do_later', 'could_do', 'should_do', 'must_do'])

function normalizeAutoPostponeAfterDaysOverdue(value) {
    const parsedValue = Number(value)
    return ALLOWED_AUTO_POSTPONE_VALUES.has(parsedValue) ? parsedValue : AUTO_POSTPONE_AFTER_DAYS_OVERDUE_DEFAULT
}

function getUserAutoPostponeAfterDaysOverdue(userData = {}) {
    return normalizeAutoPostponeAfterDaysOverdue(userData.autoPostponeAfterDaysOverdue)
}

function getTaskRecurrence(task) {
    const recurrence = task?.recurrence
    return recurrence && typeof recurrence === 'object' ? recurrence.type : recurrence
}

function shouldSaveRecurrenceOriginalDueDate(task, previousDueDate, nextDueDate, isObservedTask = false) {
    const recurrence = getTaskRecurrence(task)
    return (
        !isObservedTask &&
        recurrence &&
        recurrence !== RECURRENCE_NEVER &&
        !task?.recurrenceOriginalDueDate &&
        typeof previousDueDate === 'number' &&
        typeof nextDueDate === 'number' &&
        nextDueDate > previousDueDate
    )
}

function resolveTimezoneContext(userData = {}) {
    const timezoneCandidates = [
        userData.timezone,
        userData.timezoneOffset,
        userData.timezoneMinutes,
        userData.preferredTimezone,
    ]

    for (const candidate of timezoneCandidates) {
        if (typeof candidate === 'string') {
            const trimmedValue = candidate.trim()
            if (trimmedValue && moment.tz.zone(trimmedValue)) {
                return { zoneName: trimmedValue, offsetMinutes: null }
            }
        }

        const normalizedOffset = TaskRetrievalService.normalizeTimezoneOffset(candidate)
        if (typeof normalizedOffset === 'number' && !Number.isNaN(normalizedOffset)) {
            return { zoneName: null, offsetMinutes: normalizedOffset }
        }
    }

    return { zoneName: null, offsetMinutes: 0 }
}

function getMomentInTimezone(timestamp = Date.now(), timezoneContext = resolveTimezoneContext()) {
    if (timezoneContext.zoneName) return moment.tz(timestamp, timezoneContext.zoneName)
    return moment(timestamp).utcOffset(timezoneContext.offsetMinutes || 0)
}

function getLocalDateKey(userData = {}, now = Date.now()) {
    return getMomentInTimezone(now, resolveTimezoneContext(userData)).format('YYYY-MM-DD')
}

function getOverdueDays(dueDate, timezoneContext, now = Date.now()) {
    const currentDayStart = getMomentInTimezone(now, timezoneContext).startOf('day')
    const dueDayStart = getMomentInTimezone(dueDate, timezoneContext).startOf('day')
    return currentDayStart.diff(dueDayStart, 'days')
}

function shouldProcessUserToday(userData = {}, now = Date.now()) {
    const localDateKey = getLocalDateKey(userData, now)
    return {
        localDateKey,
        shouldProcess: userData.lastAutoPostponeLocalDateKey !== localDateKey,
    }
}

function getUserWorkstreamIds(userData = {}, projectId) {
    const projectWorkstreams = Array.isArray(userData?.workstreams?.[projectId]) ? userData.workstreams[projectId] : []
    return Array.from(new Set([DEFAULT_WORKSTREAM_ID, ...projectWorkstreams]))
}

function isVisibleToUser(task, userId) {
    return (
        Array.isArray(task.isPublicFor) &&
        (task.isPublicFor.includes(FEED_PUBLIC_FOR_ALL) || task.isPublicFor.includes(userId))
    )
}

function shouldAutoPostponeTask({
    task,
    effectiveDueDate,
    userId,
    timezoneContext,
    thresholdDays,
    endOfToday,
    requireVisible = true,
    now = Date.now(),
}) {
    if (!task || !task.id) return false
    if (task.done === true || task.inDone === true) return false
    if (task.parentId !== null && task.parentId !== undefined) return false
    if (typeof effectiveDueDate !== 'number' || !Number.isFinite(effectiveDueDate)) return false
    if (effectiveDueDate === BACKLOG_DATE_NUMERIC || effectiveDueDate > endOfToday) return false
    if (requireVisible && !isVisibleToUser(task, userId)) return false
    return getOverdueDays(effectiveDueDate, timezoneContext, now) >= thresholdDays
}

function mergeTaskCandidate(taskMap, candidate) {
    const existingCandidate = taskMap.get(candidate.id)
    if (!existingCandidate || (existingCandidate.isObservedTask && !candidate.isObservedTask)) {
        taskMap.set(candidate.id, candidate)
    }
}

/** `step`: `getPostponeStep(task)` for a task, `timesPostponed` for a goal. */
function getDateToMoveTaskInAutoPostpone(step, isObservedTask, timezoneContext, now = Date.now()) {
    let nextDate = getMomentInTimezone(now, timezoneContext)

    if (!step || isObservedTask) {
        nextDate.add(3, 'days')
    } else if (step === 1) {
        nextDate.add(1, 'week')
    } else if (step === 2) {
        nextDate.add(1, 'month')
    } else if (step === 3) {
        nextDate.add(3, 'months')
    } else if (step === 4) {
        nextDate.add(6, 'months')
    } else if (step === 5) {
        nextDate.add(1, 'year')
    } else {
        return BACKLOG_DATE_NUMERIC
    }

    return nextDate.valueOf()
}

/**
 * AT-3142: true when this run would send the task to Someday although the user kept it in their
 * latest daily plan, or when the holds could not be read (`somedayHoldTaskKeys === null`). Only
 * the Someday step is held; every other ladder step runs as before. Observed tasks never go to
 * Someday (their ladder is always three days).
 */
function isHeldFromSomeday({ eligibleTask, projectId, somedayHoldTaskKeys, timezoneContext, now = Date.now() }) {
    if (eligibleTask.isObservedTask) return false
    const nextDate = getDateToMoveTaskInAutoPostpone(getPostponeStep(eligibleTask.task), false, timezoneContext, now)
    if (nextDate !== BACKLOG_DATE_NUMERIC) return false
    if (somedayHoldTaskKeys === null) return true
    return somedayHoldTaskKeys.has(`${projectId}:${eligibleTask.task.id}`)
}

async function getActiveUsersMap(now = Date.now()) {
    const activeUsersMap = new Map()
    const thirtyDaysAgo = now - THIRTY_DAYS_MS

    const activeUsersSnapshot = await admin
        .firestore()
        .collection('users')
        .where('lastLogin', '>=', thirtyDaysAgo)
        .get()
    activeUsersSnapshot.docs.forEach(doc => {
        activeUsersMap.set(doc.id, { id: doc.id, ...doc.data() })
    })

    return activeUsersMap
}

async function getEligibleActiveProjectsForUser(userData = {}, db) {
    const projectIds = Array.isArray(userData.projectIds) ? userData.projectIds : []
    const archivedProjectIds = new Set(Array.isArray(userData.archivedProjectIds) ? userData.archivedProjectIds : [])
    const templateProjectIds = new Set(Array.isArray(userData.templateProjectIds) ? userData.templateProjectIds : [])
    const guideProjectIds = new Set(Array.isArray(userData.guideProjectIds) ? userData.guideProjectIds : [])

    const targetProjectIds = projectIds.filter(
        projectId =>
            !archivedProjectIds.has(projectId) && !templateProjectIds.has(projectId) && !guideProjectIds.has(projectId)
    )

    const projectDocs = await Promise.all(
        targetProjectIds.map(projectId => db.collection('projects').doc(projectId).get())
    )
    return projectDocs
        .filter(doc => doc.exists)
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .filter(
            projectData =>
                projectData.active !== false && projectData.isTemplate !== true && !projectData.parentTemplateId
        )
}

/**
 * The user's open top-level tasks due today or earlier. `storedPriority`: `mapTaskData` drops the priority, so a caller
 * that needs it (AT-3354) reads it here.
 */
async function collectEligibleTasksForProject({
    projectId,
    userId,
    userData,
    timezoneContext,
    thresholdDays,
    db,
    now = Date.now(),
}) {
    const endOfToday = getMomentInTimezone(now, timezoneContext).endOf('day').valueOf()
    const allowUserIds = [FEED_PUBLIC_FOR_ALL, userId]
    const taskMap = new Map()

    const reviewerTasksSnapshot = await db
        .collection(`items/${projectId}/tasks`)
        .where('inDone', '==', false)
        .where('parentId', '==', null)
        .where('currentReviewerId', '==', userId)
        .where('dueDate', '<=', endOfToday)
        .where('isPublicFor', 'array-contains-any', allowUserIds)
        .get()

    reviewerTasksSnapshot.docs.forEach(doc => {
        const task = mapTaskData(doc.id, doc.data())
        if (
            shouldAutoPostponeTask({
                task,
                effectiveDueDate: task.dueDate,
                userId,
                timezoneContext,
                thresholdDays,
                endOfToday,
                now,
            })
        ) {
            mergeTaskCandidate(taskMap, {
                id: task.id,
                projectId,
                task,
                isObservedTask: false,
                effectiveDueDate: task.dueDate,
                storedPriority: doc.data().priority || TASK_PRIORITY_NONE,
            })
        }
    })

    const workstreamIds = getUserWorkstreamIds(userData, projectId)
    for (const workstreamId of workstreamIds) {
        const workstreamTasksSnapshot = await db
            .collection(`items/${projectId}/tasks`)
            .where('inDone', '==', false)
            .where('parentId', '==', null)
            .where('userId', '==', workstreamId)
            .where('dueDate', '<=', endOfToday)
            .where('isPublicFor', 'array-contains-any', allowUserIds)
            .get()

        workstreamTasksSnapshot.docs.forEach(doc => {
            const task = mapTaskData(doc.id, doc.data())
            if (
                shouldAutoPostponeTask({
                    task,
                    effectiveDueDate: task.dueDate,
                    userId,
                    timezoneContext,
                    thresholdDays,
                    endOfToday,
                    now,
                })
            ) {
                mergeTaskCandidate(taskMap, {
                    id: task.id,
                    projectId,
                    task,
                    isObservedTask: false,
                    effectiveDueDate: task.dueDate,
                    storedPriority: doc.data().priority || TASK_PRIORITY_NONE,
                })
            }
        })
    }

    const observedTasksSnapshot = await db
        .collection(`items/${projectId}/tasks`)
        .where('inDone', '==', false)
        .where('parentId', '==', null)
        .where('observersIds', 'array-contains', userId)
        .get()

    observedTasksSnapshot.docs.forEach(doc => {
        const task = mapTaskData(doc.id, doc.data())
        const observerDueDate = task.dueDateByObserversIds?.[userId]

        if (
            shouldAutoPostponeTask({
                task,
                effectiveDueDate: observerDueDate,
                userId,
                timezoneContext,
                thresholdDays,
                endOfToday,
                now,
            })
        ) {
            mergeTaskCandidate(taskMap, {
                id: task.id,
                projectId,
                task,
                isObservedTask: true,
                effectiveDueDate: observerDueDate,
                storedPriority: doc.data().priority || TASK_PRIORITY_NONE,
            })
        }
    })

    return Array.from(taskMap.values())
}

async function autoPostponeTaskCloud({
    projectId,
    task,
    userId,
    editorUserId = userId,
    isObservedTask,
    timezoneContext,
    batch,
    feedUser,
    now = Date.now(),
}) {
    const oldDueDate = isObservedTask ? task.dueDateByObserversIds?.[userId] : task.dueDate
    const newDueDate = getDateToMoveTaskInAutoPostpone(getPostponeStep(task), isObservedTask, timezoneContext, now)
    const stepUpdate = getPostponeStepUpdate(newDueDate, getMomentInTimezone(now, timezoneContext))
    const updateData = {
        sortIndex: generateSortIndex(),
        lastEditionDate: now,
        lastEditorId: editorUserId,
    }
    const isPostponingPrimaryDueDate = !isObservedTask && newDueDate > task.dueDate

    if (isPostponingPrimaryDueDate) {
        updateData.timesPostponed = FieldValue.increment(1)
        Object.assign(updateData, stepUpdate)
        updateData.priority = TASK_PRIORITY_NONE
        if (shouldSaveRecurrenceOriginalDueDate(task, task.dueDate, newDueDate)) {
            updateData.recurrenceOriginalDueDate = task.dueDate
        }
    }

    if (task.parentId) {
        const parentRef = admin.firestore().doc(`items/${projectId}/tasks/${task.parentId}`)
        const parentDoc = await parentRef.get()
        if (parentDoc.exists) {
            const parentTask = parentDoc.data() || {}
            const subtaskIds = Array.isArray(parentTask.subtaskIds) ? [...parentTask.subtaskIds] : []
            const subtaskNames = Array.isArray(parentTask.subtaskNames) ? [...parentTask.subtaskNames] : []
            const subtaskIndex = subtaskIds.indexOf(task.id)
            if (subtaskIndex >= 0) {
                subtaskIds.splice(subtaskIndex, 1)
                subtaskNames.splice(subtaskIndex, 1)
                batch.update(parentRef, {
                    subtaskIds,
                    subtaskNames,
                    lastEditionDate: now,
                    lastEditorId: editorUserId,
                })
            }
        }

        // Preserve the existing client behavior: postponing a subtask promotes it to
        // a top-level task and writes its primary due date.
        updateData.parentId = null
        updateData.isSubtask = false
        updateData.dueDate = newDueDate
    } else if (isObservedTask) {
        updateData[`dueDateByObserversIds.${userId}`] = newDueDate
    } else {
        updateData.dueDate = newDueDate
    }

    batch.update(admin.firestore().doc(`items/${projectId}/tasks/${task.id}`), updateData)

    if (!isObservedTask && newDueDate > task.dueDate && Array.isArray(task.subtaskIds) && task.subtaskIds.length > 0) {
        task.subtaskIds.forEach(subtaskId => {
            batch.update(admin.firestore().doc(`items/${projectId}/tasks/${subtaskId}`), {
                dueDate: newDueDate,
                priority: TASK_PRIORITY_NONE,
                timesPostponed: FieldValue.increment(1),
                ...stepUpdate,
                lastEditionDate: now,
                lastEditorId: editorUserId,
            })
        })
    }

    await createTaskDueDateChangedFeed(
        projectId,
        newDueDate,
        oldDueDate,
        task.id,
        batch,
        newDueDate === BACKLOG_DATE_NUMERIC,
        oldDueDate === BACKLOG_DATE_NUMERIC,
        isObservedTask,
        feedUser,
        false
    )
    if (isPostponingPrimaryDueDate && NON_EMPTY_TASK_PRIORITIES.has(task.priority)) {
        await createTaskPriorityChangedFeed(
            projectId,
            task.id,
            task.priority,
            TASK_PRIORITY_NONE,
            batch,
            feedUser,
            false
        )
    }

    await tryAddFollower(
        projectId,
        {
            followObjectsType: FOLLOWER_TASKS_TYPE,
            followObjectId: task.id,
            followObject: task,
            feedUser,
        },
        batch,
        false
    )

    return newDueDate
}

async function processUserAutoPostpone(userId, userData, now = Date.now()) {
    const db = admin.firestore()
    const thresholdDays = getUserAutoPostponeAfterDaysOverdue(userData)
    if (thresholdDays === AUTO_POSTPONE_AFTER_DAYS_OVERDUE_NEVER) {
        return { processed: false, reason: 'disabled', postponedCount: 0 }
    }

    const { localDateKey, shouldProcess } = shouldProcessUserToday(userData, now)
    if (!shouldProcess) {
        return { processed: false, reason: 'already-processed', postponedCount: 0, localDateKey }
    }

    const timezoneContext = resolveTimezoneContext(userData)
    const activeProjects = await getEligibleActiveProjectsForUser(userData, db)
    if (activeProjects.length === 0) {
        await db.doc(`users/${userId}`).update({ lastAutoPostponeLocalDateKey: localDateKey })
        return { processed: true, reason: 'no-active-projects', postponedCount: 0, localDateKey }
    }

    let postponedCount = 0
    let heldFromSomedayCount = 0
    const focusTaskService = new FocusTaskService({ database: db })
    // AT-3142: Someday tasks the user explicitly kept in their latest applied daily plan are not
    // sent to Someday automatically. When that record cannot be read the run fails closed and sends
    // nothing to Someday at all (the tasks simply stay overdue until the next run).
    const { loadSomedayHoldTaskKeys } = require('./dailyPlanService')
    const somedayHoldTaskKeys = await loadSomedayHoldTaskKeys(db, userId)
    let postponedFocusTask = null

    for (const rawProjectData of activeProjects) {
        const projectId = rawProjectData.id
        const projectData = mapProjectData(projectId, rawProjectData)
        const eligibleTasks = await collectEligibleTasksForProject({
            projectId,
            userId,
            userData,
            timezoneContext,
            thresholdDays,
            db,
            now,
        })

        if (eligibleTasks.length === 0) continue

        const feedUser = {
            uid: userId,
            displayName: userData.displayName || '',
            photoURL: userData.photoURL || '',
            dateFormat: userData.dateFormat || null,
        }

        loadFeedsGlobalState(admin, admin, feedUser, projectData, [], null)

        const batch = new BatchWrapper(db)
        batch.setProjectContext(projectId)

        for (const eligibleTask of eligibleTasks) {
            if (
                isHeldFromSomeday({
                    eligibleTask,
                    projectId,
                    somedayHoldTaskKeys,
                    timezoneContext,
                    now,
                })
            ) {
                heldFromSomedayCount++
                continue
            }

            await autoPostponeTaskCloud({
                projectId,
                task: eligibleTask.task,
                userId,
                isObservedTask: eligibleTask.isObservedTask,
                timezoneContext,
                batch,
                feedUser,
                now,
            })

            postponedCount++

            if (
                !postponedFocusTask &&
                userData.inFocusTaskId === eligibleTask.task.id &&
                userData.inFocusTaskProjectId === projectId
            ) {
                postponedFocusTask = {
                    projectId,
                    parentGoalId: eligibleTask.task.parentGoalId || null,
                    taskId: eligibleTask.task.id,
                }
            }
        }

        await batch.commit()
    }

    if (postponedFocusTask) {
        const timezoneOffset = getMomentInTimezone(now, timezoneContext).utcOffset()
        // AT-2251: the task id is an exclusion, not a request for a random pick, and the write only
        // lands while the focus is still that task — so a client that already swapped wins.
        await focusTaskService.findAndSetNewFocusTask(
            userId,
            postponedFocusTask.projectId,
            postponedFocusTask.parentGoalId,
            postponedFocusTask.taskId,
            timezoneOffset,
            null,
            { expectedCurrentFocusTaskId: postponedFocusTask.taskId }
        )
    }

    await db.doc(`users/${userId}`).update({ lastAutoPostponeLocalDateKey: localDateKey })
    return { processed: true, reason: 'completed', postponedCount, heldFromSomedayCount, localDateKey }
}

async function checkAndAutoPostponeTasks(now = Date.now()) {
    const activeUsersMap = await getActiveUsersMap(now)
    let processedUsers = 0
    let skippedUsers = 0
    let postponedTasks = 0
    let inboxDaysRecorded = 0
    const { recordInboxDay } = require('./inboxDayDataset')

    for (const [userId, userData] of activeUsersMap.entries()) {
        try {
            const result = await processUserAutoPostpone(userId, userData, now)
            if (result.processed) {
                processedUsers++
                postponedTasks += result.postponedCount || 0
            } else {
                skippedUsers++
            }
        } catch (error) {
            skippedUsers++
            console.error('[autoPostponeTasksCloud] Failed to process user', {
                userId,
                error: error.message,
            })
        }
        // Daily inbox dataset: once per local day, after the nightly auto-postpone so the snapshot is
        // the list the user wakes up to. Runs whether or not auto-postpone is on; never throws.
        const inboxDay = await recordInboxDay({ db: admin.firestore(), userId, userData, now })
        if (inboxDay.recorded) inboxDaysRecorded++
    }

    console.log('[autoPostponeTasksCloud] Completed run', {
        activeUsers: activeUsersMap.size,
        processedUsers,
        skippedUsers,
        postponedTasks,
        inboxDaysRecorded,
    })

    return {
        success: true,
        activeUsers: activeUsersMap.size,
        processedUsers,
        skippedUsers,
        postponedTasks,
    }
}

module.exports = {
    AUTO_POSTPONE_AFTER_DAYS_OVERDUE_DEFAULT,
    AUTO_POSTPONE_AFTER_DAYS_OVERDUE_NEVER,
    normalizeAutoPostponeAfterDaysOverdue,
    getUserAutoPostponeAfterDaysOverdue,
    resolveTimezoneContext,
    getMomentInTimezone,
    getLocalDateKey,
    getOverdueDays,
    shouldProcessUserToday,
    getUserWorkstreamIds,
    getEligibleActiveProjectsForUser,
    collectEligibleTasksForProject,
    shouldAutoPostponeTask,
    mergeTaskCandidate,
    getDateToMoveTaskInAutoPostpone,
    isHeldFromSomeday,
    autoPostponeTaskCloud,
    processUserAutoPostpone,
    checkAndAutoPostponeTasks,
}
