import { getNativeAppAppearancePlugin } from './CapacitorShell'
import { subscribePageVisible } from './appResume'
import {
    getNativeStatusColumnTop,
    getNativeStatusRowSystemWidth,
    NATIVE_STATUS_COLUMN_TOP_GLOBAL,
    NATIVE_STATUS_ROW_SYSTEM_WIDTH_GLOBAL,
    STATUS_COLUMN_TOP_CHANGE_EVENT,
} from '../components/TopBar/StatusColumn/statusColumnLayout'

// Pulls the live iPhone Duo status-bar readings from the native iOS shell
// (AppAppearancePlugin.getStatusColumnTop -> StatusColumnInsetObserver.swift): `top`, where the
// system's column on the right ends, and `rowSystemWidth` (AT-3377), how much of the strip across the
// top the system takes on its right in portrait. At most one of them is set at a time.
//
// The native observer also pushes directly into `window.__alldoneStatusColumnTop` and
// `window.__alldoneStatusRowSystemWidth` on every
// layoutSubviews() change (e.g. Live Activity start/stop, fold/unfold) and after webView loads,
// so this pull acts as a safety net on cold start and resume from background. Shells built before
// `getStatusColumnTop` (and non-shell browsers) leave the globals unset and fall back to the static
// constants in statusColumnLayout.js; shells that do not know `rowSystemWidth` yet do so for the row.

const normalizeTop = value => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null)

export const applyNativeStatusColumnTop = (nextTop, nextRowSystemWidth) => {
    if (typeof window === 'undefined') return false
    const top = normalizeTop(nextTop)
    const rowSystemWidth = normalizeTop(nextRowSystemWidth)
    if (getNativeStatusColumnTop() === top && getNativeStatusRowSystemWidth() === rowSystemWidth) return false
    window[NATIVE_STATUS_COLUMN_TOP_GLOBAL] = top
    window[NATIVE_STATUS_ROW_SYSTEM_WIDTH_GLOBAL] = rowSystemWidth
    window.dispatchEvent(new Event(STATUS_COLUMN_TOP_CHANGE_EVENT))
    return true
}

export const syncNativeStatusColumnTop = () => {
    const plugin = getNativeAppAppearancePlugin()
    if (!plugin || typeof plugin.getStatusColumnTop !== 'function') return Promise.resolve(false)
    return Promise.resolve()
        .then(() => plugin.getStatusColumnTop())
        .then(result => applyNativeStatusColumnTop(result?.top, result?.rowSystemWidth))
        .catch(() => false)
}

export const watchNativeStatusColumnTop = () => {
    if (typeof window === 'undefined') return () => {}
    syncNativeStatusColumnTop()
    return subscribePageVisible(() => {
        syncNativeStatusColumnTop()
    })
}

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'test') {
    watchNativeStatusColumnTop()
}
