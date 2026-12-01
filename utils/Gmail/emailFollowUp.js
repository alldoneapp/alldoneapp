// AT-3193: client side of sent-email follow-ups. The server decides and writes everything
// (functions/Gmail/sentEmailFollowUp/); this module validates input, calls emailFollowUpSecondGen
// and reads the owner's follow-up record. The constants mirror followUpSchedule.js — keep in step.

export const EMAIL_FOLLOW_UP_DELAY_DEFAULT = 3
export const EMAIL_FOLLOW_UP_DELAY_MIN = 1
export const EMAIL_FOLLOW_UP_DELAY_MAX = 20

export const EMAIL_FOLLOW_UP_STATUS_WAITING = 'waiting'
export const EMAIL_FOLLOW_UP_STATUS_SURFACED = 'surfaced'
export const EMAIL_FOLLOW_UP_STATUS_CLEARED = 'cleared'
export const EMAIL_FOLLOW_UP_STATUS_STOPPED = 'stopped'

const isValidDelay = value =>
    Number.isInteger(value) && value >= EMAIL_FOLLOW_UP_DELAY_MIN && value <= EMAIL_FOLLOW_UP_DELAY_MAX

/** Whole number in range, or null. Accepts the text of an input field. */
export const parseFollowUpDelay = value => {
    const parsed =
        typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : NaN
    return isValidDelay(parsed) ? parsed : null
}

/** The stored delay (users/{uid}.emailFollowUpSettings), or the default. */
export const getFollowUpDelay = settings =>
    isValidDelay(settings?.delayBusinessDays) ? settings.delayBusinessDays : EMAIL_FOLLOW_UP_DELAY_DEFAULT

/**
 * Whether the logged user can ask this email task to wait for a reply: a Gmail email task with a
 * thread, from the user's own mailbox. The server checks the same and more (emailFollowUpService.js).
 */
export const canExpectReplyOnTask = (task, userId) => {
    const gmailData = task?.gmailData
    if (!gmailData || !userId) return false
    if ((gmailData.provider || 'google') !== 'google') return false
    if (!gmailData.threadId && !(Array.isArray(gmailData.threadIds) && gmailData.threadIds.length)) return false
    return !gmailData.accountUserId || gmailData.accountUserId === userId
}

/** The follow-up id on the task when it is the logged user's own reminder, else ''. */
export const getOwnFollowUpId = (task, userId) =>
    task?.emailFollowUp?.id && task.emailFollowUp.ownerId === userId ? task.emailFollowUp.id : ''

const callFollowUp = async data => {
    const { runHttpsCallableFunction } = require('../backends/firestore')
    return runHttpsCallableFunction('emailFollowUpSecondGen', data, { timeout: 120000 })
}

export const updateEmailFollowUpDelay = delayBusinessDays =>
    callFollowUp({ action: 'update_settings', delayBusinessDays })

export const expectEmailReply = (projectId, taskId) => callFollowUp({ action: 'expect_reply', projectId, taskId })

export const stopWaitingForEmailReply = ({ followUpId, projectId, taskId }) =>
    callFollowUp({ action: 'stop_waiting', followUpId, projectId, taskId })

/** Owner-only read of users/{uid}/emailFollowUps/{id}. Calls back with null when missing or unreadable. */
export const watchEmailFollowUp = (userId, followUpId, callback) => {
    if (!userId || !followUpId) {
        callback(null)
        return () => {}
    }
    const { getDb } = require('../backends/firestore')
    return getDb()
        .doc(`users/${userId}/emailFollowUps/${followUpId}`)
        .onSnapshot(
            doc => callback(doc.exists ? { id: doc.id, ...doc.data() } : null),
            () => callback(null)
        )
}
