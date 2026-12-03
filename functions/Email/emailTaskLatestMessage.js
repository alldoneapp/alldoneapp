'use strict'

// AT-3200: the Email badge of a task opens the newest email the task holds, not the one it was
// created from. `gmailData.messageId` stays the origin message: it is the task's identity for the
// thread registry, the Gmail star, the email line lookup and duplicate checks, so it is never
// rewritten. The badge's target lives in `gmailData.latestMessage` ({ messageId, threadId,
// receivedAt, webUrl }), which TaskCommentService.addComment moves inside the same transaction that
// links a newer incoming email to the task (thread continuation and collection to-do alike).
//
// Order is the provider's received time (`receivedAt`, Gmail `internalDate`), the same value the
// other "newer email" rules compare (`lastEmailReceivedAt`). The link only ever moves forward:
// - an email without a received time cannot prove it is newer and never moves it;
// - an older email that is processed late (or again) leaves it where it is;
// - two emails with the same received time are ordered by message id, so the result does not
//   depend on which of them is processed first.
// The comparison runs on the task read inside the transaction, so concurrent emails cannot roll
// the link back either: a conflicting commit reruns the transaction on the fresh task.

function trimString(value) {
    return typeof value === 'string' ? value.trim() : ''
}

function toReceivedAt(value) {
    const number = Number(value)
    return Number.isFinite(number) && number > 0 ? number : 0
}

// The message the badge opens now: the newest linked email, else the one the task came from.
function getCurrentEmailLinkMessage(taskGmailData = {}) {
    const latest = taskGmailData?.latestMessage
    if (trimString(latest?.messageId)) {
        return { messageId: trimString(latest.messageId), receivedAt: toReceivedAt(latest.receivedAt) }
    }
    return { messageId: trimString(taskGmailData?.messageId), receivedAt: toReceivedAt(taskGmailData?.receivedAt) }
}

function isNewerEmailMessage(candidate, current) {
    if (!candidate.messageId || !candidate.receivedAt) return false
    if (candidate.messageId === current.messageId) return false
    if (!current.messageId) return true
    if (candidate.receivedAt !== current.receivedAt) return candidate.receivedAt > current.receivedAt
    return candidate.messageId > current.messageId
}

// The `latestMessage` to store when `gmailData` (the incoming email, with its `receivedAt`) is
// newer than the badge's current target; null when the badge keeps its target.
function buildLatestEmailMessage(taskGmailData, gmailData) {
    const candidate = {
        messageId: trimString(gmailData?.messageId),
        receivedAt: toReceivedAt(gmailData?.receivedAt),
    }
    if (!isNewerEmailMessage(candidate, getCurrentEmailLinkMessage(taskGmailData))) return null
    return {
        messageId: candidate.messageId,
        threadId: trimString(gmailData.threadId),
        receivedAt: candidate.receivedAt,
        webUrl: trimString(gmailData.webUrl),
    }
}

module.exports = { buildLatestEmailMessage, getCurrentEmailLinkMessage, isNewerEmailMessage }
