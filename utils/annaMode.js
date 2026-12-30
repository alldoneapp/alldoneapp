import { useSyncExternalStore } from 'react'

// Keep the existing key so mobile installations retain their preference too.
const LAYOUT_KEY = 'anna-mobile-layout:v1'
const layouts = new Set(['alldone', 'split', 'chat'])
// Both ('split', the chat beside Alldone) only ever opens by the round button over the chat. A link, a
// notification or anything else that opens a screen never turns it on (AT-3426). Starting the app or going Back never turns it on; a reload keeps the view it had.

// The URL owns the current layout, so a reload or a copied link opens the same view.
// Replacing only the current history entry keeps the workspace mounted.
// Installed launchers (including the macOS PWA) start at / rather than the last
// URL: restore the device's layout before the app or login router mounts.
const saveLayout = layout => {
    if (typeof window === 'undefined') return
    try {
        window.localStorage.setItem(LAYOUT_KEY, layout)
    } catch (_) {
        // Switching views still works when device storage is unavailable.
    }
}

// AT-3356: whether this page was opened at the app itself (or a sign-in page), not at a resource or
// with an explicit layout. Only then the person's saved mode picks the first view (applyLaunchLayout).
const APP_ENTRY_PATH = /^\/((login|onboarding|starttrial|paymentsuccess)(\/.*)?|index\.html)?$/
let launchOpen = false

export function getSavedAnnaLayout() {
    if (typeof window === 'undefined') return null
    try {
        const saved = window.localStorage.getItem(LAYOUT_KEY)
        return layouts.has(saved) ? saved : null
    } catch (_) {
        return null
    }
}

export function restoreAnnaLayout() {
    if (typeof window === 'undefined') return
    launchOpen = false
    const params = new URLSearchParams(window.location.search)
    if (
        params.has('assistant') ||
        (['localhost', '127.0.0.1'].includes(window.location.hostname) && params.has('anna'))
    ) {
        saveLayout(getAnnaLayout())
        return
    }
    // Resource, booking, auth and share links retain their incoming layout.
    const launchOpened = APP_ENTRY_PATH.test(window.location.pathname)
    if (['/', '/index.html'].includes(window.location.pathname)) {
        // Read before any write: the launch URL's default must not replace the
        // preference saved by the previous app instance.
        const saved = getSavedAnnaLayout()
        if (saved) setAnnaLayout(saved === 'split' ? 'chat' : saved)
    }
    shownLayout = getAnnaLayout()
    launchOpen = launchOpened
}

// AT-3356: once the account is known, its saved mode decides the first view; the device's own layout
// above only bridges the time until then (and stands in for accounts without a mode). It runs once,
// and never after the person has already changed the view.
export function applyLaunchLayout(assistantFirst) {
    if (!launchOpen) return
    launchOpen = false
    if (assistantFirst === null || assistantFirst === isAnnaMode()) return
    setAnnaLayout(assistantFirst ? 'chat' : 'alldone')
}

const listeners = new Set()
const notify = () => listeners.forEach(listener => listener())
// The layout in front before the browser went Back or Forward (the location has already changed then).
let shownLayout = null
const onHistoryPop = () => {
    // An entry left in Both opens in the view that is in front now, unless that is Both already.
    if (getAnnaLayout() === 'split' && shownLayout && shownLayout !== 'split') {
        window.history.replaceState(window.history.state, '', withAnnaLayout(window.location.href, shownLayout))
    }
    shownLayout = getAnnaLayout()
    saveLayout(shownLayout)
    notify()
}
const subscribe = listener => {
    if (!listeners.size && typeof window !== 'undefined') {
        shownLayout = getAnnaLayout()
        window.addEventListener('popstate', onHistoryPop)
    }
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
        if (!listeners.size && typeof window !== 'undefined') window.removeEventListener('popstate', onHistoryPop)
    }
}
// `true` is Both: only for the button that asks for the chat beside Alldone. Opening the assistant is
// openAssistantLayout().
export function setAnnaMode(enabled) {
    setAnnaLayout(enabled ? 'split' : 'alldone')
}
export function setAnnaLayout(layout) {
    if (typeof window === 'undefined') return
    launchOpen = false
    const url = withAnnaLayout(window.location.href, layout)
    if (url !== window.location.href) window.history.replaceState(window.history.state, '', url)
    shownLayout = getAnnaLayout()
    saveLayout(shownLayout)
    notify()
}
// How the assistant opens, wherever it is opened from: alone. One that is open keeps its view.
export const openAssistantLayout = () => {
    if (!isAnnaMode()) setAnnaLayout('chat')
}
export const useAnnaMode = () => useSyncExternalStore(subscribe, isAnnaMode, () => false)
export const useAnnaLayout = () => useSyncExternalStore(subscribe, getAnnaLayout, () => 'alldone')

export function resolveAnnaMode(location) {
    return resolveAnnaLayout(location) !== 'alldone'
}

export function resolveAnnaLayout(location) {
    if (!location) return 'alldone'
    const params = new URLSearchParams(location.search || '')
    const setting = params.get('assistant')
    if (setting !== null) return setting === 'chat' ? 'chat' : setting === '1' ? 'split' : 'alldone'
    // Keep existing local preview links usable without a hidden storage override.
    if (['localhost', '127.0.0.1'].includes(location.hostname) && params.has('anna')) {
        return params.get('anna') === '1' ? 'split' : 'alldone'
    }
    return location.hostname === 'anna.alldone.app' ? 'chat' : 'alldone'
}

export const isAnnaMode = () => resolveAnnaMode(typeof window === 'undefined' ? null : window.location)
const getAnnaLayout = () => resolveAnnaLayout(typeof window === 'undefined' ? null : window.location)

// Every app route write carries the layout along with the new workspace path.
export function withAnnaMode(url, enabled = isAnnaMode()) {
    return withAnnaLayout(url, enabled ? (getAnnaLayout() === 'chat' ? 'chat' : 'split') : 'alldone')
}

// The address that opens in this layout after a page load, whatever view is in front now.
export function withAnnaLayout(url, layout) {
    if (typeof window === 'undefined') return url
    const target = new URL(url, window.location.href)
    if (target.origin !== window.location.origin) return url
    target.searchParams.delete('anna')
    if (layout !== 'alldone') target.searchParams.set('assistant', layout === 'chat' ? 'chat' : '1')
    else if (target.hostname === 'anna.alldone.app') target.searchParams.set('assistant', '0')
    else target.searchParams.delete('assistant')
    return target.href
}

// Layout parameters must not interfere with the existing route matchers or
// their feature-specific query parameters (for example note editor options).
export function withoutAnnaMode(url) {
    if (typeof url !== 'string' || !url.includes('?')) return url
    const queryStart = url.indexOf('?')
    const hashStart = url.indexOf('#')
    if (hashStart >= 0 && hashStart < queryStart) return url
    const params = new URLSearchParams(url.slice(queryStart + 1, hashStart < 0 ? undefined : hashStart))
    if (!params.has('assistant') && !params.has('anna')) return url
    params.delete('assistant')
    params.delete('anna')
    const query = params.toString()
    return `${url.slice(0, queryStart)}${query ? `?${query}` : ''}${hashStart < 0 ? '' : url.slice(hashStart)}`
}
