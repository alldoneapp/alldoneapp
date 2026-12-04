'use strict'

/**
 * Archiving a reply task's email in Gmail completes the task (UNIFIED_INBOX_PLAN.md §7, decided:
 * archiving completes it, reading alone does not).
 *
 * The mapping it needs (Gmail message → reply task) is written by the labeling sync on the audit
 * record of the email that asked for the answer: `replyTasks` + `replyTaskNextCheckAt`
 * (`buildReplyTaskAuditPatch`). The pass runs next to the email comment read sync
 * (emailCommentReadSync.js) on every poll tick and reads one single-field range query
 * (`replyTaskNextCheckAt <= now`, ordered by it, so nothing starves), so no composite index.
 *
 * Per candidate, in this order:
 *   - the task is gone, done or owes no answer any more → retired, no Gmail call;
 *   - the labeling sync archived the email itself (`archived`) → retired: its absence from the
 *     inbox never says anything about the user;
 *   - both the stamped email and the task's newest incoming email (`gmailData.latestMessage`) are out
 *     of the inbox or deleted → `closeReplyTask` (archived). A new message brings a Gmail thread back
 *     to the inbox, so checking the newest one keeps an archived-then-answered thread open;
 *   - a task planned after today is never completed by archiving (AT-3164: the postpone dialog
 *     archives the email itself and the task takes over the follow-up) → retired;
 *   - still in the inbox → checked again after RECHECK_MS; an unreadable state after RETRY_MS.
 * After MAX_PENDING_AGE_MS a candidate is retired without completing anything.
 */

const admin = require('firebase-admin')
const { Timestamp, FieldValue } = require('firebase-admin/firestore')
const { getGmailLabelingStateRef } = require('./gmailLabelingConfig')

const MAX_CANDIDATES_PER_RUN = 25
const MAX_REPLY_TASK_REFS = 5
// Still in the inbox: the user has not archived it yet. Every 15 minutes is soon enough for a
// completion the user does not wait for, and keeps an open reply task at ~100 lookups a day.
const RECHECK_MS = 15 * 60 * 1000
const RETRY_MS = 5 * 60 * 1000
const MAX_PENDING_AGE_MS = 30 * 24 * 60 * 60 * 1000

function normalizeReplyTaskRefs(value) {
    const refs = []
    const seen = new Set()
    ;(Array.isArray(value) ? value : []).forEach(ref => {
        const projectId = String(ref?.projectId || '').trim()
        const taskId = String(ref?.taskId || '').trim()
        if (!projectId || !taskId || projectId.includes('/') || taskId.includes('/')) return
        const key = `${projectId}:${taskId}`
        if (seen.has(key)) return
        seen.add(key)
        refs.push({ projectId, taskId })
    })
    return refs.slice(0, MAX_REPLY_TASK_REFS)
}

/**
 * The stamp the mailbox check runs on: the tasks a post-label run continued or created for an email
 * that needs a reply. Written as part of the normal audit record. The check itself decides from the
 * task whether it is a reply task, so a task that turns out not to be one is simply retired.
 */
function buildReplyTaskAuditPatch(actions = [], { needsReply = false, now = Date.now() } = {}) {
    if (needsReply !== true) return {}
    const refs = []
    ;(Array.isArray(actions) ? actions : [actions]).forEach(action => {
        const continued = action?.continuedTask
        if (continued && !continued.sentByOwner && !continued.ambiguous) refs.push(continued)
        ;(Array.isArray(action?.createdTaskResults) ? action.createdTaskResults : []).forEach(result =>
            refs.push(result)
        )
    })
    const replyTasks = normalizeReplyTaskRefs(refs)
    if (replyTasks.length === 0) return {}
    return { replyTasks, replyTaskNextCheckAt: now + RECHECK_MS }
}

function isOutOfInbox(state) {
    if (!state || !state.messageId) return false
    return state.exists === false || state.inInbox === false
}

function toMillis(value) {
    if (!value) return 0
    if (typeof value.toMillis === 'function') return value.toMillis()
    if (typeof value === 'number') return value
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : 0
}

function retire(resolution) {
    return {
        replyTaskNextCheckAt: FieldValue.delete(),
        replyTaskResolution: resolution,
        replyTaskCheckedAt: Timestamp.now(),
    }
}

function later(now, delay) {
    return { replyTaskNextCheckAt: now + delay, replyTaskCheckedAt: Timestamp.now() }
}

/**
 * Completes the reply tasks whose email the user archived in Gmail. Returns counters for the sync
 * log. Never throws for a single bad candidate; the caller runs it as a best-effort step.
 */
async function reconcileReplyTasksWithMailbox({
    gmail,
    getGmail,
    userId,
    connectionKey,
    database = admin.firestore(),
    now = Date.now(),
}) {
    const summary = { candidates: 0, retired: 0, looked: 0, completed: 0, stillInInbox: 0, unknown: 0 }
    const resolveGmail = typeof getGmail === 'function' ? getGmail : gmail ? () => gmail : null
    if (!resolveGmail || !userId || !connectionKey) return summary

    const snapshot = await getGmailLabelingStateRef(userId, connectionKey)
        .collection('messages')
        .where('replyTaskNextCheckAt', '<=', now)
        .orderBy('replyTaskNextCheckAt')
        .limit(MAX_CANDIDATES_PER_RUN)
        .get()
    if (snapshot.empty) return summary

    const { getReplyTaskCloseBlocker } = require('../Email/replyTaskCompletion')
    const patches = []
    const live = []
    for (const doc of snapshot.docs) {
        const data = doc.data() || {}
        summary.candidates += 1
        const refs = normalizeReplyTaskRefs(data.replyTasks)
        const processedAt = toMillis(data.processedAt)
        if (refs.length === 0) {
            patches.push({ ref: doc.ref, patch: retire('no_task') })
            continue
        }
        if (processedAt && now - processedAt > MAX_PENDING_AGE_MS) {
            patches.push({ ref: doc.ref, patch: retire('expired') })
            continue
        }
        const tasks = []
        for (const ref of refs) {
            const taskSnapshot = await database.doc(`items/${ref.projectId}/tasks/${ref.taskId}`).get()
            const task = taskSnapshot.exists ? taskSnapshot.data() : null
            if (!getReplyTaskCloseBlocker(task, { userId })) tasks.push({ ...ref, task })
        }
        if (tasks.length === 0) {
            patches.push({ ref: doc.ref, patch: retire('task_closed') })
            continue
        }
        if (data.archived === true) {
            patches.push({ ref: doc.ref, patch: retire('archived_by_labeling') })
            continue
        }
        live.push({ ref: doc.ref, messageId: data.gmailMessageId || doc.id, tasks })
    }

    const messageIds = new Set()
    live.forEach(candidate => {
        messageIds.add(candidate.messageId)
        candidate.tasks.forEach(({ task }) => {
            const latest = task.gmailData?.latestMessage?.messageId
            if (latest) messageIds.add(latest)
        })
    })
    summary.looked = messageIds.size
    let states = new Map()
    if (messageIds.size > 0) {
        const { readMessageStates } = require('./emailCommentReadSync')
        states = await readMessageStates(await resolveGmail(), [...messageIds])
    }

    let userData = null
    let todayEndsAt = null
    const loadOwner = async () => {
        if (userData) return
        const userSnapshot = await database.doc(`users/${userId}`).get()
        userData = userSnapshot.exists ? userSnapshot.data() || {} : {}
        const { getEmailOwnerTodayEnd } = require('../Email/emailTaskContentUpdate')
        todayEndsAt = getEmailOwnerTodayEnd(userData, now)
    }

    const { closeReplyTask, CLOSED_BY_ARCHIVE } = require('../Email/replyTaskCompletion')
    for (const candidate of live) {
        let pending = false
        let unknown = false
        const outcomes = []
        for (const { projectId, taskId, task } of candidate.tasks) {
            const ids = [candidate.messageId, task.gmailData?.latestMessage?.messageId].filter(Boolean)
            const taskStates = ids.map(id => states.get(id))
            if (taskStates.some(state => !state)) {
                unknown = true
                continue
            }
            if (!taskStates.every(isOutOfInbox)) {
                pending = true
                continue
            }
            try {
                await loadOwner()
                if (!Number.isFinite(todayEndsAt)) {
                    // Without the owner's day a planned task cannot be told apart: try again later.
                    unknown = true
                    continue
                }
                const result = await closeReplyTask({
                    database,
                    userId,
                    userData,
                    projectId,
                    taskId,
                    reason: CLOSED_BY_ARCHIVE,
                    todayEndsAt,
                    now,
                })
                outcomes.push(result.action)
                if (result.action === 'completed' || result.action === 'complete_failed') summary.completed += 1
            } catch (error) {
                unknown = true
                console.warn('[gmailLabeling] Reply task mailbox check failed', { taskId, error: error?.message })
            }
        }
        if (unknown) {
            summary.unknown += 1
            patches.push({ ref: candidate.ref, patch: later(now, RETRY_MS) })
        } else if (pending) {
            summary.stillInInbox += 1
            patches.push({ ref: candidate.ref, patch: later(now, RECHECK_MS) })
        } else {
            patches.push({
                ref: candidate.ref,
                patch: retire(outcomes.includes('postponed') ? 'postponed' : 'mailbox_archived'),
            })
        }
    }

    for (const { ref, patch } of patches) {
        if (patch.replyTaskResolution) summary.retired += 1
        await ref.set(patch, { merge: true })
    }
    return summary
}

module.exports = {
    MAX_CANDIDATES_PER_RUN,
    MAX_PENDING_AGE_MS,
    RECHECK_MS,
    RETRY_MS,
    buildReplyTaskAuditPatch,
    isOutOfInbox,
    normalizeReplyTaskRefs,
    reconcileReplyTasksWithMailbox,
}
