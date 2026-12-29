/**
 * Opens a link of another iOS app (`googlegmail://…`) and falls back to a web link when that app did
 * not take over (AT-3400). iOS tells a page neither whether an app is installed nor whether it opened,
 * so this watches the page: once the other app is in front, the page is hidden.
 *
 * Measured in Safari and in a web view that opens links like the Capacitor shell (iOS 27.2):
 * - Safari puts a dialog over the page ("Open in Gmail?", or "address is invalid" without the app).
 *   The page loses the focus but stays visible, for as long as the user takes. The wait therefore
 *   starts again when the focus comes back.
 * - In the shell nothing at all happens without the app, and the page does not notice a system dialog.
 *   The fallback must navigate there instead of calling `window.open`: Capacitor drops a navigation
 *   while the app is inactive, so it cannot open the browser underneath a dialog.
 */
export const APP_LINK_FALLBACK_DELAY_MS = 3000

const navigateTo = url => {
    window.location.href = url
}

export function openAppLinkWithFallback(appUrl, openFallback, { navigate = navigateTo } = {}) {
    let timer = null

    const stop = () => {
        clearTimeout(timer)
        document.removeEventListener('visibilitychange', onVisibilityChange)
        window.removeEventListener('pagehide', stop)
        window.removeEventListener('blur', pause)
        window.removeEventListener('focus', wait)
    }
    const pause = () => clearTimeout(timer)
    const wait = () => {
        clearTimeout(timer)
        timer = setTimeout(() => {
            stop()
            if (document.visibilityState !== 'hidden') openFallback()
        }, APP_LINK_FALLBACK_DELAY_MS)
    }
    const onVisibilityChange = () => {
        if (document.visibilityState === 'hidden') stop()
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', stop)
    window.addEventListener('blur', pause)
    window.addEventListener('focus', wait)
    wait()
    navigate(appUrl)
    return stop
}
