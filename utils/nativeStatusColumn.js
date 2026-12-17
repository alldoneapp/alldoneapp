import { getNativeAppAppearancePlugin } from './CapacitorShell'
import { subscribePageVisible } from './appResume'
import {
    getNativeStatusColumnTop,
    NATIVE_STATUS_COLUMN_TOP_GLOBAL,
    STATUS_COLUMN_TOP_CHANGE_EVENT,
} from '../components/TopBar/StatusColumn/statusColumnLayout'

// Pulls the live iPhone Duo status-column top from the native iOS shell
// (AppAppearancePlugin.getStatusColumnTop -> StatusColumnInsetObserver.swift).
//
// The native observer also pushes directly into `window.__alldoneStatusColumnTop` on every
// layoutSubviews() change (e.g. Live Activity start/stop, fold/unfold) and after webView loads,
// so this pull acts as a safety net on cold start and resume from background. Shells built before
// `getStatusColumnTop` (and non-shell browsers) leave the global unset and fall back to the static
// constants in statusColumnLayout.js.

const normalizeTop = value => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null)

export const applyNativeStatusColumnTop = nextTop => {
    if (typeof window === 'undefined') return false
    const normalized = normalizeTop(nextTop)
    if (getNativeStatusColumnTop() === normalized) return false
    window[NATIVE_STATUS_COLUMN_TOP_GLOBAL] = normalized
    window.dispatchEvent(new Event(STATUS_COLUMN_TOP_CHANGE_EVENT))
    return true
}

export const syncNativeStatusColumnTop = () => {
    const plugin = getNativeAppAppearancePlugin()
    if (!plugin || typeof plugin.getStatusColumnTop !== 'function') return Promise.resolve(false)
    return Promise.resolve()
        .then(() => plugin.getStatusColumnTop())
        .then(result => applyNativeStatusColumnTop(result?.top))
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
