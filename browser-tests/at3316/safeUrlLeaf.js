// The real utils/safeUrl.js, except that with `?shell=1` a URL is resolved against the iOS shell's
// page origin. The Capacitor shell serves the app from `capacitor://localhost`, and that is what
// `window.location.origin` reads there; a browser page cannot have that origin, so the harness
// supplies it to the one function that resolves against the page. The check itself is unchanged.
import { getSafeNavigationUrl as realGetSafeNavigationUrl } from '../../utils/safeUrl.js'

export * from '../../utils/safeUrl.js'

const NAVIGABLE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:', 'blob:'])

export function getSafeNavigationUrl(value) {
    if (!window.__shellOrigin) return realGetSafeNavigationUrl(value)
    if (value == null || !String(value).trim()) return ''
    try {
        const url = new URL(String(value).trim(), window.__shellOrigin)
        return NAVIGABLE_PROTOCOLS.has(url.protocol) ? String(value).trim() : ''
    } catch (error) {
        return ''
    }
}
