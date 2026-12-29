'use strict'

const { isMirroredUserId } = require('../Feeds/activityUnreadSummary')

// The red counters are the only source of push notifications about messages and updates (PT-5882): whatever
// turns red for somebody waits here for one push, whoever wrote it. The triggers on the counters fill the
// queue, redPushDelivery.js empties it every minute. An entry only names its red item, so what was read in
// the meantime, or may no longer be seen, is never sent.
const QUEUE = 'pendingPushes'
// Counters are also rewritten with old entries (following an object, moving one to another project).
const MAX_AGE_MS = 10 * 60 * 1000
// taskAlertsCloud.js writes this update beside the push of the reminder itself.
const REMINDER_ENTRY_TEXT = 'alert time reached'

const isRecent = (time, now) => !(now - Number(time) > MAX_AGE_MS)

async function enqueue(db, userId, entries, now) {
    if (!entries.length) return 0
    const user = (await db.doc(`users/${userId}`).get()).data()
    if (!user?.pushNotificationsStatus) return 0
    await Promise.all(
        entries.map(({ id, ...entry }) => db.doc(`${QUEUE}/${id}`).set({ ...entry, userId, createdAt: now }))
    )
    return entries.length
}

/** A `chatNotifications` document was written. */
async function queueRedMessage(db, { projectId, userId, commentId }, before, after, now = Date.now()) {
    if (!isMirroredUserId(userId) || after?.followed !== true || !isRecent(after.date, now)) return 0
    // A VM run asks its next question in the same comment, which can still be red from the last one.
    const isNew = before?.followed !== true || before.vmInteractionRequestId !== after.vmInteractionRequestId
    if (!isNew) return 0
    const entry = { id: `chat_${projectId}_${userId}_${commentId}`, kind: 'chat', projectId, commentId }
    return enqueue(db, userId, [entry], now)
}

/** The red `feedsCount` document (`followed`) was written. */
async function queueRedUpdates(db, { projectId, userId, tab }, before, after, now = Date.now()) {
    if (tab !== 'followed' || !isMirroredUserId(userId) || !after) return 0
    const entries = []
    for (const [objectType, objects] of Object.entries(after)) {
        for (const [objectId, feeds] of Object.entries(objects || {})) {
            for (const [feedId, data] of Object.entries(feeds || {})) {
                const feed = data?.feed
                if (!feed || before?.[objectType]?.[objectId]?.[feedId]) continue
                if (!isRecent(feed.lastChangeDate, now) || feed.entryText === REMINDER_ENTRY_TEXT) continue
                const id = `feed_${projectId}_${userId}_${feedId}`
                entries.push({ id, kind: 'feed', projectId, objectType, objectId, feedId })
            }
        }
    }
    return enqueue(db, userId, entries, now)
}

module.exports = { QUEUE, queueRedMessage, queueRedUpdates }
