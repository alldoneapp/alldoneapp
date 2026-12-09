'use strict'

/**
 * The task chat a notice in Anna's conversation asks the user to answer in (AT-3244).
 *
 * Some of the fixed notices Anna posts about a task elsewhere ask for an answer IN that task: a VM
 * that waits for input, a plan review or a tool approval (vmInputNotice.js), a template run that waits
 * for the user's message (preConfigOriginNotice.js), and a delegated task that is ready for the user's
 * review (delegationReviewNotice.js). Their task link then opens the task's comment popup in place
 * instead of the task detail view (components/Anna/annaReplyTarget.js).
 *
 * The app recognises them by this structured field on the message, never by the notice's localized
 * words. Opening the popup changes nothing by itself: answering, approving a plan and moving a
 * workflow step remain explicit actions of the user.
 */

const REPLY_TARGET_REASONS = ['vm_input', 'template_waiting', 'workflow_review']

const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value)

/**
 * @param {{ projectId: string, objectType?: string, objectId: string, reason: string, interactionKind?: string, requestId?: string }} target
 * @returns {object|null} the `replyTarget` to store on the notice message, or null when it is not a task chat
 */
function buildNoticeReplyTarget({
    projectId,
    objectType = 'tasks',
    objectId,
    reason,
    interactionKind,
    requestId,
} = {}) {
    if (objectType !== 'tasks' || !validId(projectId) || !validId(objectId)) return null
    if (!REPLY_TARGET_REASONS.includes(reason)) return null
    return {
        projectId,
        objectType: 'tasks',
        objectId,
        reason,
        ...(typeof interactionKind === 'string' && interactionKind ? { interactionKind } : {}),
        ...(typeof requestId === 'string' && requestId ? { requestId } : {}),
    }
}

/** The extra message fields for createInitialStatusMessage, or undefined. */
function replyTargetFields(target) {
    const replyTarget = buildNoticeReplyTarget(target)
    return replyTarget ? { replyTarget } : undefined
}

module.exports = { REPLY_TARGET_REASONS, buildNoticeReplyTarget, replyTargetFields }
