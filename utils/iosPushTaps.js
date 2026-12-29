import { getIosPushPlugin } from './CapacitorShell'
import { subscribePageVisible } from './appResume'
import { getAppLinkOrigin } from './LinkingHelper'
import { openPushedPath } from '../components/Anna/annaHomeBridge'

// A tapped iOS notification opens what it is about (PT-5882). The native side keeps the latest tap until it
// is consumed here, once (PushTapInbox in IosPushPlugin.swift), so it survives a cold start and the login.

// An older tap (the app was signed out, say) no longer says what the person wants now.
const MAX_TAP_AGE_MS = 2 * 60 * 1000
// The server builds the links with its own app origin (getBaseUrl in functions/).
const APP_ORIGINS = new Set(['https://my.alldone.app', 'https://mystaging.alldone.app'])

/** The app route of a push link, or '' for a link that does not lead into the app. */
export function getPushedPath(link) {
    try {
        const { origin, pathname } = new URL(link)
        return APP_ORIGINS.has(origin) || origin === getAppLinkOrigin() ? pathname : ''
    } catch (_) {
        return ''
    }
}

/** Follows notification taps until the returned function is called. Does nothing outside the iOS app. */
export default function watchIosPushTaps(plugin = getIosPushPlugin()) {
    if (!plugin) return undefined
    let stopped = false
    const consume = async () => {
        if (stopped || document.visibilityState !== 'visible') return
        try {
            const { link, ageMs } = (await plugin.consumeTap()) || {}
            if (stopped || !link || !(ageMs < MAX_TAP_AGE_MS)) return
            const path = getPushedPath(link)
            if (path) openPushedPath(path)
        } catch (error) {
            console.warn('Could not open the tapped notification', error)
        }
    }
    const listener = plugin.addListener('tap', consume)
    const stopWatchingPage = subscribePageVisible(consume)
    consume()
    return () => {
        stopped = true
        stopWatchingPage()
        // Capacitor returns the handle directly or as a promise, depending on the bridge.
        Promise.resolve(listener)
            .then(handle => handle?.remove?.())
            .catch(() => {})
    }
}
