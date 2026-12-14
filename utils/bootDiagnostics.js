import { isCapacitorShell } from './CapacitorShell'
import { subscribePageHidden, subscribePageVisible } from './appResume'

/**
 * Why did this page boot? One `runtimeErrors` record per page load
 * (source `new-day-lifecycle`, stage `boot`), so "the app reloads every time I
 * come back to it" can be answered with numbers instead of guesses.
 *
 * `reason` is one of:
 * - `app-reload:<reason>`: the app replaced itself on purpose a moment ago
 *   (version change, daily lifecycle, Firestore recovery, stale shell, ...).
 *   Every deliberate reload leaves a short-lived marker through `markAppReload`.
 * - `os-discarded`: the browser discarded the page in the background and
 *   reloaded it on return (Chrome's `document.wasDiscarded`, Android and desktop).
 * - `cold-start-after-background`: the previous page was last seen hidden and
 *   nothing tells us more. On a phone this is the system ending the page or the
 *   app process (iOS WebView, an Android TWA that was swiped away or killed).
 * - `user-reload`: a reload with no app marker (browser reload, pull to refresh).
 * - `back-forward`, `fresh-start`: everything else.
 *
 * The record carries only lifecycle facts: no URL, no ids except the user's own.
 * `elapsedMs` is how long the previous page had been hidden; `errorCode` holds
 * the navigation type; `errorMessage` a compact `key=value` detail line.
 */

export const PENDING_APP_RELOAD_KEY = 'alldone.pendingAppReload.v1'
export const PAGE_LIFECYCLE_KEY = 'alldone.pageLifecycle.v1'
// A deliberate reload is followed by the replacement page's boot within seconds;
// a slow phone network can stretch that, a marker older than this is a leftover.
export const APP_RELOAD_MARKER_MAX_AGE_MS = 2 * 60 * 1000

const getLocalStorage = windowObject => {
    try {
        return windowObject && windowObject.localStorage ? windowObject.localStorage : null
    } catch (error) {
        return null
    }
}

const readJson = (storage, key) => {
    try {
        const value = JSON.parse(storage.getItem(key) || 'null')
        return value && typeof value === 'object' ? value : null
    } catch (error) {
        return null
    }
}

const writeJson = (storage, key, value) => {
    try {
        storage.setItem(key, JSON.stringify(value))
    } catch (error) {
        // Storage can be unavailable in private or restricted contexts.
    }
}

/** Leaves a marker for the replacement page: "this reload was the app's own doing". */
export const markAppReload = (
    reason,
    { windowObject = typeof window === 'undefined' ? undefined : window, now = Date.now } = {}
) => {
    const storage = getLocalStorage(windowObject)
    if (!storage) return
    writeJson(storage, PENDING_APP_RELOAD_KEY, { reason: String(reason || 'unknown').slice(0, 80), at: now() })
}

const getNavigationType = windowObject => {
    try {
        const entry = windowObject.performance.getEntriesByType('navigation')[0]
        if (entry && entry.type) return entry.type
    } catch (error) {}
    try {
        const legacy = windowObject.performance.navigation.type
        return { 0: 'navigate', 1: 'reload', 2: 'back_forward' }[legacy] || 'unknown'
    } catch (error) {
        return 'unknown'
    }
}

const getDisplayMode = (windowObject, documentObject, inShell) => {
    if (inShell()) return 'ios-shell'
    try {
        if (String(documentObject.referrer || '').startsWith('android-app://')) return 'twa'
    } catch (error) {}
    try {
        if (windowObject.matchMedia && windowObject.matchMedia('(display-mode: standalone)').matches)
            return 'standalone'
    } catch (error) {}
    try {
        if (windowObject.navigator && windowObject.navigator.standalone) return 'standalone'
    } catch (error) {}
    return 'browser'
}

export const classifyBoot = facts => {
    if (facts.appReloadReason) return `app-reload:${facts.appReloadReason}`
    if (facts.wasDiscarded) return 'os-discarded'
    if (facts.navigationType === 'reload') return 'user-reload'
    if (facts.navigationType === 'back_forward') return 'back-forward'
    if (facts.previousPageEndedHidden) return 'cold-start-after-background'
    return 'fresh-start'
}

let capturedBoot = null
let bootRecorded = false

/**
 * Reads what the previous page left behind, then starts tracking this page's
 * visibility for the next boot. Call once, as early as possible: the facts must be
 * read before this page's own listeners overwrite them.
 */
export function startBootDiagnostics({
    windowObject = typeof window === 'undefined' ? undefined : window,
    documentObject = typeof document === 'undefined' ? undefined : document,
    now = Date.now,
    inShell = isCapacitorShell,
    onPageHidden = subscribePageHidden,
    onPageVisible = subscribePageVisible,
} = {}) {
    if (!windowObject || !documentObject) return () => {}
    const storage = getLocalStorage(windowObject)
    const bootAt = now()

    const pending = storage ? readJson(storage, PENDING_APP_RELOAD_KEY) : null
    if (storage) {
        try {
            storage.removeItem(PENDING_APP_RELOAD_KEY)
        } catch (error) {}
    }
    const lifecycle = (storage && readJson(storage, PAGE_LIFECYCLE_KEY)) || {}
    const hiddenAt = Number.isFinite(lifecycle.hiddenAt) ? lifecycle.hiddenAt : 0
    const visibleAt = Number.isFinite(lifecycle.visibleAt) ? lifecycle.visibleAt : 0
    const previousPageEndedHidden = hiddenAt > 0 && hiddenAt >= visibleAt

    const pendingAge = pending && Number.isFinite(pending.at) ? bootAt - pending.at : Infinity
    const facts = {
        appReloadReason:
            pending && pendingAge >= 0 && pendingAge <= APP_RELOAD_MARKER_MAX_AGE_MS ? pending.reason : null,
        wasDiscarded: !!documentObject.wasDiscarded,
        navigationType: getNavigationType(windowObject),
        previousPageEndedHidden,
        hiddenForMs: previousPageEndedHidden ? Math.max(0, bootAt - hiddenAt) : 0,
        displayMode: getDisplayMode(windowObject, documentObject, inShell),
        bootVisibility: documentObject.visibilityState || 'unknown',
    }
    capturedBoot = { ...facts, reason: classifyBoot(facts) }

    // Page lifecycle comes from utils/appResume.js, the one owner of those browser signals
    // (PT-4660): hidden covers visibilitychange, freeze and pagehide.
    const record = field => {
        if (!storage) return
        const current = readJson(storage, PAGE_LIFECYCLE_KEY) || {}
        writeJson(storage, PAGE_LIFECYCLE_KEY, { ...current, [field]: now() })
    }
    record(documentObject.visibilityState === 'hidden' ? 'hiddenAt' : 'visibleAt')
    const stopHidden = onPageHidden(() => record('hiddenAt'))
    const stopVisible = onPageVisible(() => record('visibleAt'))

    return () => {
        stopHidden()
        stopVisible()
    }
}

export const getCapturedBoot = () => capturedBoot

/**
 * Records this page's boot once, as soon as the signed-in user is known.
 * `record` is `recordNewDayEvent`, injected so this module stays free of Firebase.
 */
export function recordBootDiagnostics(userId, record) {
    if (bootRecorded || !capturedBoot || !userId || typeof record !== 'function') return false
    bootRecorded = true
    const boot = capturedBoot
    const detail = [
        `mode=${boot.displayMode}`,
        `nav=${boot.navigationType}`,
        `discarded=${boot.wasDiscarded ? 1 : 0}`,
        `endedHidden=${boot.previousPageEndedHidden ? 1 : 0}`,
        `visibility=${boot.bootVisibility}`,
    ].join(' ')
    record('boot', {
        userId,
        reason: boot.reason,
        elapsedMs: boot.hiddenForMs,
        errorCode: boot.navigationType,
        detail,
    })
    return true
}

/** Test seam: forget what this module captured. */
export const resetBootDiagnosticsForTests = () => {
    capturedBoot = null
    bootRecorded = false
}
