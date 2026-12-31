// AT-3239 — one activity timeline per account, shared by every open session.
//
// Activity cards are created in the browser, from the moment a followed item turns red while a
// session watches (useAnnaActivityNotices). They used to live only in that browser's localStorage,
// so a second computer that was elsewhere in the app, reloading, in another thread, or that lost
// the race against a read on the first computer never showed them. Every arrival a session records
// is now also written here, under the owner's private subtree, and every session listens to it:
// the same cards in the same thread, on every device, without a reload.
//
// - One document per notice, keyed by the notice id, so a card exists once per account. Two
//   sessions that record the same arrival at the same moment both write it; the listeners converge
//   on the last write, so placement stays identical everywhere.
// - Only the arrival is shared (where it was placed, when, which object). Read state stays the
//   badges' (`chatNotifications` / `feedsCount`), the enriched preview stays per browser.
// - Writes are not awaited (offline: the Firestore queue sends them later, `offline.md`).
// - Path `users/{uid}/private/annaActivity/notices/{id}`: owner-only by the existing
//   `users/{userId}/private/{doc}/{nested=**}` rule; no rules change.
import { isValidAnnaActivityNotice } from './annaActivityHistory'

export const ANNA_ACTIVITY_SYNC_LIMIT = 200
// Kept with the documents for an optional Firestore TTL policy on `expireAt`.
export const ANNA_ACTIVITY_RETENTION_MS = 90 * 24 * 60 * 60 * 1000
export const ANNA_ACTIVITY_RETRY_DELAYS_MS = [2000, 10000, 30000, 60000, 300000]
const PUBLISH_BATCH_SIZE = 400
const SHARED_FIELDS = ['id', 'kind', 'created', 'projectId', 'chatId', 'sourceProjectId', 'path', 'projectName']

export const getAnnaActivityCollectionPath = userId => `users/${userId}/private/annaActivity/notices`
// Notice ids contain "/" (`feed/{project}/{type}/{object}/{feed}`); a document id must not.
export const getAnnaActivityDocId = noticeId => encodeURIComponent(noticeId)

export function toSharedAnnaActivity(userId, notice) {
    if (!isValidAnnaActivityNotice({ ...notice, userId }, userId)) return null
    const record = {}
    SHARED_FIELDS.forEach(key => {
        record[key] = notice[key]
    })
    if (typeof notice.entryText === 'string' && notice.entryText) record.entryText = notice.entryText
    record.expireAt = new Date(notice.created + ANNA_ACTIVITY_RETENTION_MS)
    return record
}

export function fromSharedAnnaActivity(userId, docId, data) {
    if (!data || typeof data !== 'object') return null
    const notice = { userId }
    SHARED_FIELDS.forEach(key => {
        notice[key] = data[key]
    })
    if (typeof data.entryText === 'string') notice.entryText = data.entryText
    // A document that is not exactly the notice it is named after is ignored.
    if (docId !== getAnnaActivityDocId(notice.id)) return null
    return isValidAnnaActivityNotice(notice, userId) ? notice : null
}

// Loaded on first use: the hook is imported by light modules and suites that never touch Firestore.
const defaultDb = () => require('../../utils/backends/firestore').getDb()

export function createAnnaActivitySync(db = defaultDb) {
    return {
        // Calls `onNotices(notices, { synced })` with the account's latest notices on every change; `synced`
        // is false while they come from this browser's cache only (AT-3442). Returns unsubscribe.
        // A listener that ends with an error (Firestore does not retry those) is opened again after
        // a growing delay, so a session does not silently stop syncing until it is remounted.
        // Meanwhile it still records and shows its own arrivals.
        subscribe(userId, onNotices) {
            let stopped = false
            let unsubscribe = null
            let retryTimer = null
            let failures = 0
            let reported = null
            const retry = error => {
                console.warn('[AnnaActivity] Shared timeline unavailable:', error?.code || error)
                unsubscribe = null
                if (stopped) return
                const delay =
                    ANNA_ACTIVITY_RETRY_DELAYS_MS[Math.min(failures, ANNA_ACTIVITY_RETRY_DELAYS_MS.length - 1)]
                failures++
                retryTimer = setTimeout(listen, delay)
            }
            const listen = () => {
                retryTimer = null
                if (stopped) return
                try {
                    unsubscribe = db()
                        .collection(getAnnaActivityCollectionPath(userId))
                        .orderBy('created', 'desc')
                        .limit(ANNA_ACTIVITY_SYNC_LIMIT)
                        .onSnapshot(
                            // Metadata too: hearing that the cache was already up to date is an answer.
                            { includeMetadataChanges: true },
                            snapshot => {
                                failures = 0
                                const synced = !snapshot.metadata?.fromCache
                                // Only the acknowledgement of an own write: nothing to adopt.
                                if (reported === synced && snapshot.docChanges?.().length === 0) return
                                reported = synced
                                onNotices(
                                    snapshot.docs
                                        .map(doc => fromSharedAnnaActivity(userId, doc.id, doc.data()))
                                        .filter(Boolean),
                                    { synced }
                                )
                            },
                            retry
                        )
                } catch (error) {
                    retry(error)
                }
            }
            listen()
            return () => {
                stopped = true
                clearTimeout(retryTimer)
                try {
                    unsubscribe?.()
                } catch (_) {}
            }
        },
        publish(userId, notice) {
            const record = toSharedAnnaActivity(userId, notice)
            if (!record) return false
            try {
                Promise.resolve(
                    db()
                        .collection(getAnnaActivityCollectionPath(userId))
                        .doc(getAnnaActivityDocId(notice.id))
                        .set(record)
                ).catch(error => console.warn('[AnnaActivity] Could not share an arrival:', error?.code || error))
                return true
            } catch (error) {
                console.warn('[AnnaActivity] Could not share an arrival:', error?.code || error)
                return false
            }
        },
        // Several at once in one batch, so the listeners hear of a backlog once and not card by card.
        publishAll(userId, notices) {
            if (notices.length < 2) return notices.forEach(notice => this.publish(userId, notice))
            const records = notices.map(notice => [notice.id, toSharedAnnaActivity(userId, notice)])
            const valid = records.filter(([, record]) => record)
            try {
                for (let start = 0; start < valid.length; start += PUBLISH_BATCH_SIZE) {
                    const batch = db().batch()
                    const collection = db().collection(getAnnaActivityCollectionPath(userId))
                    valid
                        .slice(start, start + PUBLISH_BATCH_SIZE)
                        .forEach(([id, record]) => batch.set(collection.doc(getAnnaActivityDocId(id)), record))
                    Promise.resolve(batch.commit()).catch(error =>
                        console.warn('[AnnaActivity] Could not share arrivals:', error?.code || error)
                    )
                }
            } catch (error) {
                console.warn('[AnnaActivity] Could not share arrivals:', error?.code || error)
            }
        },
    }
}

export const annaActivitySync = createAnnaActivitySync()
