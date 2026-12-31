/**
 * "Is there more behind this link?" as it was answered last time, per user, on this device.
 *
 * "Later tasks" and "later goals" need a server check, which in "All projects" is even delayed on
 * purpose. Showing the link only then pushes everything below it down while the user is already
 * reading. The remembered answer lets the link stand there from the first paint. Only ids and
 * yes/no are stored.
 */
const PREFIX = 'alldone.moreAvailable.v1:'
const MAX_ENTRIES = 400

let cachedUserId = null
let cached = {}

const load = userId => {
    if (cachedUserId === userId) return cached
    cachedUserId = userId
    try {
        const stored = JSON.parse(localStorage.getItem(PREFIX + userId) || '{}')
        cached = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}
    } catch (_) {
        cached = {}
    }
    return cached
}

/** true or false, or undefined when this was never answered on this device. */
export const readRememberedAvailability = (userId, key) => {
    const value = userId ? load(userId)[key] : undefined
    return value === undefined ? undefined : !!value
}

export const rememberAvailability = (userId, key, available) => {
    if (!userId || readRememberedAvailability(userId, key) === !!available) return
    // The newest answer goes last, so that the oldest ones are the ones to drop.
    const { [key]: _previous, ...others } = load(userId)
    cached = Object.fromEntries([...Object.entries(others), [key, available ? 1 : 0]].slice(-MAX_ENTRIES))
    try {
        localStorage.setItem(PREFIX + userId, JSON.stringify(cached))
    } catch (_) {
        // Full or blocked storage: the answer still holds until the page is closed.
    }
}
