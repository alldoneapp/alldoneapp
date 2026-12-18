import { subscribePageVisible } from './appResume'

// env(safe-area-inset-*) is CSS-only; React Native Web styles cannot express
// it and body padding does not constrain position:fixed portals. Measure the
// resolved values through a probe element instead. Cache by viewport/body — a
// rotation changes the dimensions and triggers a fresh measurement, while the
// many closed AppPopover wrappers share the normal zero-inset result.
const ZERO_INSETS = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 })
let cachedMeasurement = null

// A turn by 180 degrees (landscape-left to landscape-right, or the iPhone Duo's
// outer display moving its status-bar column to the opposite edge) keeps the
// viewport size but swaps the left and right insets, so the size alone cannot key
// the cache. useWindowSize invalidates it on every orientation change. The
// generation counter is global so that the vendored popover library's copy of
// this cache (replacement_node_modules) drops its measurement as well.
export const SAFE_AREA_GENERATION_GLOBAL = '__alldoneSafeAreaGeneration'

const getGeneration = () => (typeof window !== 'undefined' && window[SAFE_AREA_GENERATION_GLOBAL]) || 0

export const invalidateSafeAreaInsets = () => {
    cachedMeasurement = null
    if (typeof window !== 'undefined') window[SAFE_AREA_GENERATION_GLOBAL] = getGeneration() + 1
}

const toPixels = value => {
    const parsed = Number.parseFloat(value)
    return Number.isFinite(parsed) ? parsed : 0
}

const measureInsets = () => {
    const probe = document.createElement('div')
    probe.setAttribute('data-safe-area-inset-probe', '')
    probe.style.cssText =
        'position:fixed;inset:0 auto auto 0;width:0;height:0;' +
        'padding-top:env(safe-area-inset-top,0px);padding-right:env(safe-area-inset-right,0px);' +
        'padding-bottom:env(safe-area-inset-bottom,0px);padding-left:env(safe-area-inset-left,0px);' +
        'visibility:hidden;pointer-events:none'
    document.body.appendChild(probe)
    const computed = window.getComputedStyle(probe)
    const insets = {
        top: toPixels(computed.paddingTop),
        right: toPixels(computed.paddingRight),
        bottom: toPixels(computed.paddingBottom),
        left: toPixels(computed.paddingLeft),
    }
    probe.remove()
    return insets
}

export const getSafeAreaInsets = () => {
    if (typeof document === 'undefined' || !document.body || typeof window === 'undefined') return ZERO_INSETS

    const cacheKey = {
        body: document.body,
        width: window.innerWidth,
        height: window.innerHeight,
        getComputedStyle: window.getComputedStyle,
        generation: getGeneration(),
    }
    if (
        cachedMeasurement &&
        cachedMeasurement.body === cacheKey.body &&
        cachedMeasurement.width === cacheKey.width &&
        cachedMeasurement.height === cacheKey.height &&
        cachedMeasurement.getComputedStyle === cacheKey.getComputedStyle &&
        cachedMeasurement.generation === cacheKey.generation
    ) {
        return cachedMeasurement.insets
    }

    const insets = measureInsets()
    cachedMeasurement = { ...cacheKey, insets }
    return insets
}

// WebKit can publish env(safe-area-inset-*) only after the app's first measurement. Seen in the iOS
// shell on the iPhone Duo (2026-12-14): on some cold starts the first reading was 0, the size never
// changed afterwards, so the cache kept 0 and the login sat off centre, the status-bar column lost
// its paint, until the next rotation. For a few seconds after start, and whenever the page comes back
// into view, a fresh reading is compared with the cached one; a difference drops the cache and
// announces SAFE_AREA_CHANGE_EVENT, on which useWindowSize re-renders its consumers.
export const SAFE_AREA_CHANGE_EVENT = 'alldone:safe-area-change'
export const SAFE_AREA_SETTLE_CHECKS_MS = [100, 400, 1000, 2500, 5000]

const sameInsets = (a, b) => a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left

export const checkSafeAreaInsetsChanged = () => {
    if (typeof document === 'undefined' || !document.body || !cachedMeasurement) return false
    if (sameInsets(measureInsets(), cachedMeasurement.insets)) return false
    invalidateSafeAreaInsets()
    window.dispatchEvent(new Event(SAFE_AREA_CHANGE_EVENT))
    return true
}

// After a turn (AT-3322, 2026-12-18): useWindowSize reads again at once and after 300ms, but a 180°
// turn keeps the size, so an inset WebKit publishes later than that stayed stale until the next turn
// (simulated in WebKit: the Duo's column drawn on the wrong side, or the bar's row beside the column).
// These checks catch a late value; a reading that has not changed costs one probe and nothing else.
export const SAFE_AREA_ORIENTATION_CHECKS_MS = [700, 1500]

// AT-3322 follow-up (2026-12-18): a 180° turn of the closed iPhone Duo in landscape keeps the size and
// only swaps the side insets, so no `resize` comes, and the timed checks above miss an inset WebKit
// publishes after 1.5s (or a turn whose orientation event never reaches the page). One hidden probe per
// side carries only that side's env() padding; a ResizeObserver on its border box fires whenever iOS
// changes that inset, whatever the reason, and the same comparison as above takes it from there. One
// probe per side, because left+right stays 84 across a 180° turn. Where ResizeObserver or its
// `border-box` option is missing, nothing is observed and the timed checks remain.
export const SAFE_AREA_WATCH_ATTRIBUTE = 'data-safe-area-inset-watch'
const SAFE_AREA_SIDES = ['top', 'right', 'bottom', 'left']

export const getSafeAreaWatchProbeStyle = side =>
    'position:fixed;left:0;top:0;width:0;height:0;box-sizing:content-box;padding:0;' +
    `padding-${side}:env(safe-area-inset-${side},0px);visibility:hidden;pointer-events:none`

export const observeSafeAreaInsets = () => {
    if (typeof window === 'undefined' || typeof document === 'undefined' || !document.body) return () => {}
    const Observer = window.ResizeObserver
    if (typeof Observer !== 'function') return () => {}
    const observer = new Observer(() => checkSafeAreaInsetsChanged())
    const probes = SAFE_AREA_SIDES.map(side => {
        const probe = document.createElement('div')
        probe.setAttribute(SAFE_AREA_WATCH_ATTRIBUTE, side)
        probe.setAttribute('aria-hidden', 'true')
        probe.style.cssText = getSafeAreaWatchProbeStyle(side)
        document.body.appendChild(probe)
        try {
            observer.observe(probe, { box: 'border-box' })
        } catch (error) {
            // An engine without the border-box option: the timed checks stay the only signal.
        }
        return probe
    })
    return () => {
        observer.disconnect()
        probes.forEach(probe => probe.remove())
    }
}

export const watchSafeAreaSettling = () => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
    let stopObserving = () => {}
    let stopped = false
    const startObserving = () => {
        if (!stopped) stopObserving = observeSafeAreaInsets()
    }
    if (document.body) startObserving()
    else document.addEventListener('DOMContentLoaded', startObserving, { once: true })
    const timers = SAFE_AREA_SETTLE_CHECKS_MS.map(delay => setTimeout(checkSafeAreaInsetsChanged, delay))
    let orientationTimers = []
    const onOrientationChange = () => {
        orientationTimers.forEach(clearTimeout)
        orientationTimers = SAFE_AREA_ORIENTATION_CHECKS_MS.map(delay => setTimeout(checkSafeAreaInsetsChanged, delay))
    }
    const screenOrientation = window.screen?.orientation
    window.addEventListener('load', checkSafeAreaInsetsChanged)
    window.addEventListener('orientationchange', onOrientationChange)
    screenOrientation?.addEventListener?.('change', onOrientationChange)
    // Visible again (tab shown, bfcache restore, iOS shell back from the background): appResume owns
    // those signals (PT-4660).
    const unsubscribeVisible = subscribePageVisible(() => checkSafeAreaInsetsChanged())
    return () => {
        stopped = true
        stopObserving()
        document.removeEventListener('DOMContentLoaded', startObserving)
        timers.forEach(clearTimeout)
        orientationTimers.forEach(clearTimeout)
        window.removeEventListener('load', checkSafeAreaInsetsChanged)
        window.removeEventListener('orientationchange', onOrientationChange)
        screenOrientation?.removeEventListener?.('change', onOrientationChange)
        unsubscribeVisible()
    }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && process.env.NODE_ENV !== 'test') {
    watchSafeAreaSettling()
}

export const getSafeAreaBottomInset = () => getSafeAreaInsets().bottom
