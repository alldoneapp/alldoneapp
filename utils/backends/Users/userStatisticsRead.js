import { readDocumentDirectlyFromServer } from '../firestoreDirectRead'
import { isBrowserOffline } from '../../connectionState'
import { isManualOfflineMode } from '../../connectionHealth'

export const STATISTICS_READ_TIMEOUT_MS = 5000

const boundedRead = async (read, timeoutMs) => {
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    let timer
    try {
        return await Promise.race([
            Promise.resolve().then(() => read(controller?.signal)),
            new Promise((resolve, reject) => {
                timer = setTimeout(() => {
                    controller?.abort()
                    reject(Object.assign(new Error('Statistics read timed out'), { code: 'deadline-exceeded' }))
                }, timeoutMs)
            }),
        ])
    } finally {
        clearTimeout(timer)
    }
}

// `auth/network-request-failed` is the ID-token refresh failing before the read is even sent.
// After a laptop sleeps past the token's hour it is the first request on wake-up, so it fails
// exactly while Wi-Fi is still reconnecting (2026-12-14). A gateway answering 5xx or 429 without
// a Firestore error body arrives as `http-<status>`.
const TRANSIENT_CODES = [
    'unavailable',
    'deadline-exceeded',
    'internal',
    'resource-exhausted',
    'auth/network-request-failed',
    'http-429',
]

const isTransient = error => {
    const code = String(error?.code || '')
        .toLowerCase()
        .replace(/_/g, '-')
    return (
        TRANSIENT_CODES.includes(code) ||
        /^http-5\d\d$/.test(code) ||
        error?.name === 'TypeError' ||
        error?.name === 'AbortError'
    )
}

// The new-day summary must not queue behind all the task-board listeners. This
// authenticated REST read uses the same security rules and existing Auth session;
// it does not create a second Firestore client or disable the offline cache.
export const readUserStatistics = async (db, path, { preferDirect = false, allowCached = true } = {}) => {
    if (!preferDirect) return (await db.doc(path).get()).data() || {}

    let failure
    if (!isBrowserOffline() && !isManualOfflineMode()) {
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const result = await boundedRead(
                    signal => readDocumentDirectlyFromServer(path, { signal }),
                    STATISTICS_READ_TIMEOUT_MS
                )
                return result.exists ? result.data : {}
            } catch (error) {
                failure = error
                // Never mask an authorization failure with stale cached data.
                if (!isTransient(error)) throw error
                if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 500))
            }
        }
    }

    // After day-rate corrections we must verify the new totals at the server.
    // Falling back to the old cache would falsely mark the refresh as complete.
    if (!allowCached)
        throw failure || Object.assign(new Error('Updated statistics could not be verified'), { code: 'unavailable' })

    let cached
    try {
        cached = await boundedRead(() => db.doc(path).get({ source: 'cache' }), 1000)
    } catch (cacheError) {
        // The fallback must not replace the original server failure in diagnostics.
        if (failure) {
            failure.cacheError = cacheError
            throw failure
        }
        throw cacheError
    }
    if (cached.exists) return cached.data() || {}
    throw (
        failure || Object.assign(new Error('Statistics are not available in the local cache'), { code: 'unavailable' })
    )
}
