'use strict'

/**
 * AT-3220 follow-up: an assistant answer or a VM result is written with the project id it started
 * in. When the chat is moved (or deleted) while that work is still running, the source chat is gone
 * by the time the answer settles, and the move's cleanup (onDeleteChat → removeNewChatNotifications)
 * has already run. Fanning out unread markers and "last assistant comment" pointers to the source
 * project then leaves an unread entry for a chat that no longer exists there: the Chats view counts
 * "Unread 1" over an empty list, and the assistant line shows "The last comment could not be loaded".
 *
 * Callers check this right before that fan-out and skip it when the chat is gone. A read error fails
 * open (returns true): a missed unread marker is worse than the rare orphan this guards against.
 */
async function isChatStillInProject(db, projectId, objectId) {
    if (!projectId || !objectId) return false
    try {
        const snapshot = await db.doc(`chatObjects/${projectId}/chats/${objectId}`).get()
        return snapshot.exists
    } catch (error) {
        console.warn('[chat fan-out] Could not confirm the chat location; notifying anyway', {
            projectId,
            objectId,
            error: error.message,
        })
        return true
    }
}

module.exports = { isChatStillInProject }
