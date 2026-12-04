'use strict'

// A reply task (UNIFIED_INBOX_PLAN.md §7) is done once the owner has answered the conversation or
// archived it in Gmail. Two callers:
//   - `continueEmailThread` when the owner's own sent mail lands on the task ('sent');
//   - the mailbox check of the labeling sync when the email left the inbox ('archived',
//     functions/Gmail/replyTaskMailboxSync.js).
// Either way the answer stops being owed (`messageData.needsReply = false`, in a transaction that
// re-reads the task), and only then is the task completed as the owner. A task that cannot be
// completed safely (handed to someone else, in a workflow, recurring, delegated for review) keeps
// running and only leaves the "needs reply" state. A failed completion leaves an open task: the
// safe side, the owner completes it.

const CLOSED_BY_SENT = 'sent'
const CLOSED_BY_ARCHIVE = 'archived'

function isTaskDone(task) {
    return task?.done === true || task?.inDone === true
}

// Why this task is not (or no longer) a reply task the mailbox owner owes an answer on. Null when
// it is one.
function getReplyTaskCloseBlocker(task, { userId, answeredAt = 0 } = {}) {
    if (!task) return 'task_missing'
    if (task.messageData?.needsReply !== true) return 'no_reply_owed'
    if (isTaskDone(task)) return 'already_done'
    if (!userId || task.gmailData?.accountUserId !== userId) return 'not_mailbox_owner'
    // Mail sent before the newest message of the conversation does not answer it.
    const lastMessageAt = Number(task.messageData.lastMessageAt) || 0
    if (answeredAt && lastMessageAt && lastMessageAt > answeredAt) return 'newer_message'
    return null
}

// Completing on the owner's behalf is only safe for the owner's own plain task.
function mayCompleteAsOwner(task, userId) {
    if (task.userId !== userId) return false
    if (Array.isArray(task.userIds) && task.userIds.length > 1) return false
    if (task.recurrence && task.recurrence !== 'never') return false
    const { isDelegatedWorkflowTask } = require('../shared/delegatedTaskWorkflow')
    return !isDelegatedWorkflowTask(task)
}

// AT-3164: the postpone dialog archives the email itself, and the task then takes over the
// follow-up on the chosen day. A task planned after today is therefore never completed by archiving.
function isPlannedAfterToday(task, todayEndsAt, now) {
    if (!Number.isFinite(todayEndsAt)) return false
    const dueDate = Number(task.dueDate)
    return Number.isFinite(dueDate) && dueDate > Math.max(todayEndsAt, now)
}

async function completeTaskAsOwner({ database, userId, userData, projectId, taskId, task }) {
    const { TaskService } = require('../shared/TaskService')
    const moment = require('moment')
    const service = new TaskService({
        database,
        moment,
        idGenerator: () => database.collection('_').doc().id,
        enableFeeds: true,
        enableValidation: true,
        isCloudFunction: true,
    })
    await service.initialize()
    await service.updateAndPersistTask(
        {
            taskId,
            projectId,
            currentTask: { ...task, id: taskId },
            completed: true,
            feedUser: { uid: userId, id: userId, ...(userData || {}) },
        },
        { userId, projectId }
    )
}

/**
 * Ends the "needs reply" state of a reply task and completes it as the owner where that is safe.
 * `reason`: CLOSED_BY_SENT | CLOSED_BY_ARCHIVE. `answeredAt`: the sent mail's time (sent only).
 * `todayEndsAt`: end of the owner's day (archive only; without it a planned task is not protected,
 * so the archive caller must pass it).
 * Returns { action } where action is 'completed', 'reply_cleared', 'postponed' or a blocker.
 */
async function closeReplyTask({
    database,
    userId,
    userData,
    projectId,
    taskId,
    reason,
    answeredAt = 0,
    todayEndsAt = null,
    now = Date.now(),
}) {
    const ref = database.doc(`items/${projectId}/tasks/${taskId}`)
    const decision = await database.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref)
        const task = snapshot.exists ? snapshot.data() : null
        const blocker = getReplyTaskCloseBlocker(task, { userId, answeredAt })
        if (blocker) return { action: blocker }
        if (reason === CLOSED_BY_ARCHIVE && isPlannedAfterToday(task, todayEndsAt, now)) {
            return { action: 'postponed' }
        }
        const messageData = { ...task.messageData, needsReply: false, answeredAt: now, closedBy: reason }
        transaction.update(ref, { messageData })
        return { action: 'reply_cleared', task: { ...task, messageData } }
    })
    if (decision.action !== 'reply_cleared') return { action: decision.action }
    if (!mayCompleteAsOwner(decision.task, userId)) return { action: 'reply_cleared' }
    try {
        await module.exports.completeTaskAsOwner({
            database,
            userId,
            userData,
            projectId,
            taskId,
            task: decision.task,
        })
        return { action: 'completed' }
    } catch (error) {
        console.warn('[replyTask] Answer no longer owed, but the task could not be completed', {
            projectId,
            taskId,
            reason,
            error: error?.message,
        })
        return { action: 'complete_failed' }
    }
}

module.exports = {
    CLOSED_BY_ARCHIVE,
    CLOSED_BY_SENT,
    closeReplyTask,
    completeTaskAsOwner,
    getReplyTaskCloseBlocker,
    isPlannedAfterToday,
    mayCompleteAsOwner,
}
