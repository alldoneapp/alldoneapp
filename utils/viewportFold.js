import { opensOnScreenKeyboard } from './virtualKeyboard'

// iPhone Duo (2026-12-11). The inner display is 951×669pt and folds down its middle, across its long
// side, so held in landscape its halves sit side by side. WebKit there tells a page nothing about
// the fold: no Viewport Segments (`window.viewport`), no Device Posture, and `screen` still reports
// the outer display (466×678) while the inner one is lit (probed in the simulator, in the iOS shell).
// The display is therefore recognised by its size: a touch-first window exactly as wide as it, in
// landscape. Safari's toolbars take height there, never width.
export const DUO_INNER_DISPLAY_WIDTH = 951
export const DUO_INNER_DISPLAY_HEIGHT = 669

/**
 * Where a foldable screen folds across the window, in CSS px from the window's left edge, or null.
 * Only a fold between two halves side by side counts: that is the one a side-by-side layout can
 * follow. Where the browser offers the Viewport Segments API (Chromium on foldables), it decides.
 * Read it live: folding, unfolding and rotating change it.
 */
export const getViewportFold = () => {
    if (typeof window === 'undefined') return null
    const segments = window.viewport?.segments
    if (Array.isArray(segments) && segments.length > 0) {
        if (segments.length !== 2) return null
        const [first, second] = [...segments].sort((a, b) => a.x - b.x)
        const sideBySide = Math.abs(first.y - second.y) < 1 && first.x + first.width <= second.x + 0.5
        return sideBySide ? { x: (first.x + first.width + second.x) / 2 } : null
    }
    if (
        window.innerWidth === DUO_INNER_DISPLAY_WIDTH &&
        window.innerHeight <= DUO_INNER_DISPLAY_HEIGHT &&
        opensOnScreenKeyboard()
    ) {
        return { x: DUO_INNER_DISPLAY_WIDTH / 2 }
    }
    return null
}
