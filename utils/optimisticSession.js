import UserDataCache from './UserDataCache'

/**
 * Starting the app from this device's data before Firebase Auth has answered.
 *
 * Firebase Auth's first `onAuthStateChanged` waits for the network on a cold start: it
 * refreshes the expired ID token and reloads the user (`accounts:lookup`), and on mobile
 * browsers it also loads the Google sign-in iframe first. On a phone that is one to several
 * seconds, on a weak connection up to Auth's 30s request timeout, and the whole app used to
 * wait behind it on a loading screen although everything needed to draw the last state (the
 * user document and projects in `UserDataCache`, the task board in the task cold-start cache)
 * was already on the device.
 *
 * An optimistic boot starts the normal login with the cached user when BOTH of these name the
 * same account: the user document in `UserDataCache` and the user Firebase Auth itself
 * persisted on this device (read straight from Auth's own IndexedDB/localStorage record, no
 * network). Firestore reads and writes simply queue until Auth has initialised, so nothing is
 * read or written as anyone else. When Auth answers:
 * - the same account: the session is confirmed and the boot carries on;
 * - no account or another one: the cached session was wrong (signed out or switched elsewhere,
 *   revoked); the page reloads into the normal login, and this tab does not try again.
 *
 * While the confirmation is pending, callables wait for it (`whenOptimisticSessionSettled`) and
 * the connection chip says "Syncing".
 */

export const OPTIMISTIC_BOOT_REJECTED_KEY = 'alldone.optimisticBootRejected'
// Local kill switch for one device: localStorage `alldone.optimisticBoot` = `off`.
export const OPTIMISTIC_BOOT_SWITCH_KEY = 'alldone.optimisticBoot'
const PERSISTED_AUTH_DB = 'firebaseLocalStorageDb'
const PERSISTED_AUTH_STORE = 'firebaseLocalStorage'
const PERSISTED_AUTH_READ_TIMEOUT_MS = 500

export const OPTIMISTIC_NONE = 'none'
export const OPTIMISTIC_PENDING = 'pending'
export const OPTIMISTIC_CONFIRMED = 'confirmed'
export const OPTIMISTIC_REJECTED = 'rejected'

let session = { uid: null, status: OPTIMISTIC_NONE }
const listeners = new Set()
let settle
let settled = new Promise(resolve => (settle = resolve))

const setSession = next => {
    session = next
    listeners.forEach(listener => {
        try {
            listener()
        } catch (error) {}
    })
    if (next.status !== OPTIMISTIC_PENDING) settle()
}

export const getOptimisticSession = () => session
export const subscribeOptimisticSession = listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

/** The uid of an optimistic boot that Auth has not answered yet, else null. */
export const getPendingOptimisticUid = () => (session.status === OPTIMISTIC_PENDING ? session.uid : null)

export const beginOptimisticSession = uid => setSession({ uid, status: OPTIMISTIC_PENDING })
export const confirmOptimisticSession = () => setSession({ ...session, status: OPTIMISTIC_CONFIRMED })

export const rejectOptimisticSession = (storage = getSessionStorage()) => {
    try {
        if (storage) storage.setItem(OPTIMISTIC_BOOT_REJECTED_KEY, '1')
    } catch (error) {}
    setSession({ ...session, status: OPTIMISTIC_REJECTED })
}

/** Resolves when no optimistic boot is waiting for Auth (at once when none was started). */
export const whenOptimisticSessionSettled = (timeoutMs = 20000) => {
    if (session.status !== OPTIMISTIC_PENDING) return Promise.resolve()
    return Promise.race([settled, new Promise(resolve => setTimeout(resolve, timeoutMs))])
}

function getSessionStorage() {
    try {
        return typeof sessionStorage === 'undefined' ? null : sessionStorage
    } catch (error) {
        return null
    }
}

const isBlockedForThisTab = storage => {
    try {
        return !!storage && storage.getItem(OPTIMISTIC_BOOT_REJECTED_KEY) === '1'
    } catch (error) {
        return false
    }
}

const parseAuthUser = value => {
    try {
        const user = typeof value === 'string' ? JSON.parse(value) : value
        if (!user || typeof user.uid !== 'string' || !user.uid) return null
        return {
            uid: user.uid,
            email: typeof user.email === 'string' ? user.email : null,
            displayName: typeof user.displayName === 'string' ? user.displayName : null,
            isAnonymous: !!user.isAnonymous,
        }
    } catch (error) {
        return null
    }
}

const readIndexedDbRecord = (indexedDBObject, key, timeoutMs) =>
    new Promise(resolve => {
        let finished = false
        const finish = value => {
            if (finished) return
            finished = true
            resolve(value)
        }
        setTimeout(() => finish(null), timeoutMs)
        try {
            const request = indexedDBObject.open(PERSISTED_AUTH_DB)
            // The database does not exist yet: never create it here. An empty database without
            // Auth's object store would be in Auth's way when it opens it itself.
            request.onupgradeneeded = () => {
                try {
                    request.transaction.abort()
                } catch (error) {}
                finish(null)
            }
            request.onerror = () => finish(null)
            request.onblocked = () => finish(null)
            request.onsuccess = () => {
                const db = request.result
                try {
                    if (!db.objectStoreNames.contains(PERSISTED_AUTH_STORE)) {
                        db.close()
                        return finish(null)
                    }
                    const read = db
                        .transaction(PERSISTED_AUTH_STORE, 'readonly')
                        .objectStore(PERSISTED_AUTH_STORE)
                        .get(key)
                    read.onsuccess = () => {
                        db.close()
                        finish(read.result ? read.result.value : null)
                    }
                    read.onerror = () => {
                        db.close()
                        finish(null)
                    }
                } catch (error) {
                    try {
                        db.close()
                    } catch (closeError) {}
                    finish(null)
                }
            }
        } catch (error) {
            finish(null)
        }
    })

/**
 * The user Firebase Auth persisted on this device, read without the Auth SDK (which would wait
 * for the network). Auth keeps it under `firebase:authUser:<apiKey>:<appName>` in IndexedDB,
 * or in localStorage when IndexedDB is unavailable.
 */
export async function readPersistedAuthUser({
    apiKey,
    appName = '[DEFAULT]',
    indexedDBObject = typeof indexedDB === 'undefined' ? undefined : indexedDB,
    localStorageObject = typeof localStorage === 'undefined' ? undefined : localStorage,
    timeoutMs = PERSISTED_AUTH_READ_TIMEOUT_MS,
} = {}) {
    if (!apiKey) return null
    const key = `firebase:authUser:${apiKey}:${appName}`
    if (indexedDBObject && typeof indexedDBObject.open === 'function') {
        const user = parseAuthUser(await readIndexedDbRecord(indexedDBObject, key, timeoutMs))
        if (user) return user
    }
    try {
        return parseAuthUser(localStorageObject ? localStorageObject.getItem(key) : null)
    } catch (error) {
        return null
    }
}

/**
 * The account to boot optimistically, or null. Requires the cached user document and Auth's
 * persisted user to name the same, non-anonymous account.
 */
export async function getOptimisticBootUser({
    apiKey,
    readAuthUser = readPersistedAuthUser,
    getCachedUser = () => UserDataCache.getCachedUserData(),
    storage = getSessionStorage(),
    localStorageObject = typeof localStorage === 'undefined' ? undefined : localStorage,
} = {}) {
    if (isBlockedForThisTab(storage)) return null
    try {
        if (localStorageObject && localStorageObject.getItem(OPTIMISTIC_BOOT_SWITCH_KEY) === 'off') return null
    } catch (error) {}
    const cachedUser = getCachedUser()
    if (!cachedUser || typeof cachedUser.uid !== 'string' || !cachedUser.uid) return null
    const authUser = await readAuthUser({ apiKey })
    if (!authUser || authUser.isAnonymous || authUser.uid !== cachedUser.uid) return null
    return { uid: authUser.uid, email: authUser.email, displayName: authUser.displayName, isAnonymous: false }
}

/**
 * What the first Firebase Auth answer means for an optimistic boot:
 * - 'normal': nothing optimistic is pending, or it stepped aside; run the normal login.
 * - 'reject': Auth names no account or another one; the cached session was wrong.
 * - 'confirmed-skip': the same account, and the optimistic login is running or done.
 * - 'confirmed-login': the same account, but nothing is logged in yet; run the normal login.
 */
export const decideOptimisticAuthOutcome = ({
    session: current = session,
    firebaseUser,
    abandoned = false,
    loginInProgressUid = null,
    loggedIn = false,
    loggedUserUid = null,
}) => {
    if (current.status !== OPTIMISTIC_PENDING) return 'normal'
    const sameAccount = !!firebaseUser && !firebaseUser.isAnonymous && firebaseUser.uid === current.uid
    if (!sameAccount) return 'reject'
    if (abandoned) return 'confirmed-login'
    if (loginInProgressUid === firebaseUser.uid || (loggedIn && loggedUserUid === firebaseUser.uid)) {
        return 'confirmed-skip'
    }
    return 'confirmed-login'
}

/** Test seam. */
export const resetOptimisticSessionForTests = () => {
    session = { uid: null, status: OPTIMISTIC_NONE }
    listeners.clear()
    settled = new Promise(resolve => (settle = resolve))
}
