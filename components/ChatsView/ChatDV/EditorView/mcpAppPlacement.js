import { useSyncExternalStore } from 'react'

/**
 * Where an MCP Apps view shows (AT-3209): inline under its assistant answer, or in Anna's right pane
 * (the embed window outside Anna). The rule, decided by what the view declares and does:
 *
 * - A view starts inline when it declares `inline` in `appCapabilities.availableDisplayModes` (or
 *   declares nothing: inline is the spec's default mode).
 * - It goes to the pane when it declares no `inline`, or when it asks for `fullscreen` within
 *   START_PHASE_MS of its handshake. That is an app that wants room from the start, a stateful
 *   workspace like Judy: this device remembers it for the app (server + `ui://` resource), so the
 *   app's next views open in the pane directly, without showing inline first.
 * - Later, the header's Expand button or the view's own request for `fullscreen` moves it to the pane.
 * - In the pane, a request for `inline` (Judy's "Show in chat") moves it back under its answer. There
 *   it stays inline: its start-phase request for fullscreen is answered `inline`, until the person
 *   expands it again.
 *
 * Old views (scrolled back, more than two minutes old) open nothing by themselves (McpAppViews.js).
 */
export const START_PHASE_MS = 3000
const STARTS_FULLSCREEN_KEY = 'alldone.mcpApps.startsFullscreen'
const MAX_REMEMBERED_APPS = 50
const MAX_INLINE_VIEWS = 10

let inlineViews = new Map()
const listeners = new Set()
const emit = () => listeners.forEach(listener => listener())

const storage = () => {
    try {
        return typeof window !== 'undefined' ? window.localStorage : null
    } catch (_) {
        return null
    }
}
const readRemembered = () => {
    try {
        const value = JSON.parse(storage()?.getItem(STARTS_FULLSCREEN_KEY) || '[]')
        return Array.isArray(value) ? value.filter(item => typeof item === 'string') : []
    } catch (_) {
        return []
    }
}

/** Whether this device saw the app ask for fullscreen right at its start. */
export const startsFullscreen = appKey => !!appKey && readRemembered().includes(appKey)

export function rememberStartsFullscreen(appKey) {
    if (!appKey || startsFullscreen(appKey)) return
    try {
        storage()?.setItem(
            STARTS_FULLSCREEN_KEY,
            JSON.stringify([...readRemembered(), appKey].slice(-MAX_REMEMBERED_APPS))
        )
    } catch (_) {
        // A device that keeps nothing shows the app inline first, every time.
    }
}

/**
 * Shows a view inline under its answer. `stayInline`: it came back from the pane at its own request,
 * so a start-phase request for fullscreen does not send it away again. `auto`: it was placed there
 * because its answer arrived, not by a tap (a phone keeps the reader in the chat then).
 */
export function showMcpAppInline(viewId, { stayInline = false, auto = false } = {}) {
    if (!viewId) return
    const next = new Map(inlineViews)
    next.delete(viewId)
    next.set(viewId, { stayInline, auto })
    inlineViews = new Map([...next].slice(-MAX_INLINE_VIEWS))
    emit()
}

export function hideMcpAppInline(viewId) {
    if (!inlineViews.has(viewId)) return
    const next = new Map(inlineViews)
    next.delete(viewId)
    inlineViews = next
    emit()
}

export const getMcpAppInlineViews = () => inlineViews
const subscribe = listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
}
export const useMcpAppInlineViews = () => useSyncExternalStore(subscribe, getMcpAppInlineViews, getMcpAppInlineViews)

/** For tests: forgets every placement of this session. */
export function resetMcpAppPlacement() {
    inlineViews = new Map()
    emit()
}
