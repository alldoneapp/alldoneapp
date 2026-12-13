import { getDb } from '../firestore'
import { getVmSessionDocId } from './vmSessionStatusHelper'

export * from './vmSessionStatusHelper'

/**
 * One Firestore listener per `vmSessions` document, however many components show it.
 *
 * The filter line (`TaskFiltersLine`) watches the session of every open task with `hasVmSession`
 * to count the VM state chips, and every visible row's execution chip (`TaskExecutionStatusTag`)
 * watches the same document again. Firestore shares the network target of two identical listeners,
 * but each `onSnapshot` still keeps its own listener, view and copy of every snapshot in memory. The
 * registry below fans one listener out to all subscribers, answers a late subscriber from the last
 * snapshot, and drops the entry (and the listener) with the last unsubscribe, so it never outgrows
 * the set of sessions currently on screen.
 */
const watchersByDocId = new Map()

// Marks "no snapshot yet": null is a real value (missing session or a failed listener).
const NO_SNAPSHOT = Symbol('noSnapshot')

const notify = (entry, value) => {
    entry.value = value
    // Copy first: a subscriber may unsubscribe (or subscribe another) from its own callback.
    Array.from(entry.callbacks).forEach(callback => callback(value))
}

export function watchVmSessionStatus(projectId, objectId, callback) {
    if (!projectId || !objectId) return () => {}

    const db = getDb()
    if (!db) {
        callback(null)
        return () => {}
    }

    const docId = getVmSessionDocId(projectId, objectId)
    let entry = watchersByDocId.get(docId)
    if (!entry) {
        entry = { callbacks: new Set(), value: NO_SNAPSHOT, unsubscribe: null }
        watchersByDocId.set(docId, entry)
        const owner = entry
        entry.unsubscribe = db.doc(`vmSessions/${docId}`).onSnapshot(
            snapshot => notify(owner, snapshot.exists ? snapshot.data() || null : null),
            () => {
                // A failed listener is dead. Forget it, so the next subscriber starts a fresh one
                // instead of inheriting the failure; the current subscribers just see no session.
                if (watchersByDocId.get(docId) === owner) watchersByDocId.delete(docId)
                notify(owner, null)
            }
        )
    }

    // Wrapped so the same function can subscribe twice and still be removed once per unsubscribe.
    const subscriber = value => callback(value)
    entry.callbacks.add(subscriber)
    if (entry.value !== NO_SNAPSHOT) subscriber(entry.value)

    const subscribed = entry
    let active = true
    return () => {
        if (!active) return
        active = false
        subscribed.callbacks.delete(subscriber)
        if (subscribed.callbacks.size > 0) return
        if (watchersByDocId.get(docId) === subscribed) watchersByDocId.delete(docId)
        if (typeof subscribed.unsubscribe === 'function') subscribed.unsubscribe()
    }
}

// Test helper: how many Firestore listeners the registry holds.
export const getActiveVmSessionWatcherCount = () => watchersByDocId.size
