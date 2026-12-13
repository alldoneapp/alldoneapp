import { isCapacitorShell } from './CapacitorShell'

/**
 * Is the JavaScript this page runs already the one hosting serves right now?
 *
 * `updateVersion` compares the server's `info/version` with a marker that only a
 * deliberate reload writes. The version is bumped on every web deploy (about eleven a
 * day), so a cold start after a deploy (the phone discarded the page in the background,
 * the app was swiped away) already boots the NEW bundle, because navigations are
 * network-first, yet still sees an old marker. It used to reload a second time for
 * nothing. Asking hosting which main bundle it serves tells a stale page from a fresh
 * one without knowing version numbers at build time: the bump runs after the deploy,
 * so the bundle cannot carry its own version.
 *
 * Results:
 * - 'current': the running main bundle is the deployed one; no reload needed.
 * - 'stale':   hosting serves a different main bundle; a reload gets the new code.
 * - 'unknown': the check could not be made (offline, timeout, no script tag); callers
 *              keep their previous behaviour.
 *
 * Inside the Capacitor shell the bundle is local and replaced only by the OTA updater
 * (`shellOtaUpdater.js`), so `location.reload()` boots the same files again. A reload
 * there can never fetch newer code, so the answer is 'current'.
 */
export const RUNNING_BUNDLE_CURRENT = 'current'
export const RUNNING_BUNDLE_STALE = 'stale'
export const RUNNING_BUNDLE_UNKNOWN = 'unknown'

const MAIN_BUNDLE_PATTERN = /\/static\/js\/main\.[^"'?#\s]+\.js/
const CHECK_TIMEOUT_MS = 4000

export const getMainBundlePath = source => {
    const match = String(source || '').match(MAIN_BUNDLE_PATTERN)
    return match ? match[0] : null
}

export const getRunningMainBundlePath = documentObject => {
    if (!documentObject || !documentObject.scripts) return null
    const scripts = Array.prototype.slice.call(documentObject.scripts)
    for (const script of scripts) {
        const path = getMainBundlePath(script && script.src)
        if (path) return path
    }
    return null
}

export async function checkRunningBundleIsDeployed({
    documentObject = typeof document === 'undefined' ? undefined : document,
    fetchImpl = typeof fetch === 'undefined' ? undefined : fetch,
    inShell = isCapacitorShell,
    now = Date.now,
    timeoutMs = CHECK_TIMEOUT_MS,
} = {}) {
    try {
        if (inShell()) return RUNNING_BUNDLE_CURRENT
        const running = getRunningMainBundlePath(documentObject)
        if (!running || typeof fetchImpl !== 'function') return RUNNING_BUNDLE_UNKNOWN

        let timer
        const deployed = await Promise.race([
            (async () => {
                const response = await fetchImpl(`/index.html?bundle-check=${now()}`, { cache: 'no-store' })
                if (!response || !response.ok) return null
                return getMainBundlePath(await response.text())
            })(),
            new Promise(resolve => {
                timer = setTimeout(() => resolve(null), timeoutMs)
            }),
        ]).finally(() => clearTimeout(timer))

        if (!deployed) return RUNNING_BUNDLE_UNKNOWN
        return deployed === running ? RUNNING_BUNDLE_CURRENT : RUNNING_BUNDLE_STALE
    } catch (error) {
        return RUNNING_BUNDLE_UNKNOWN
    }
}
