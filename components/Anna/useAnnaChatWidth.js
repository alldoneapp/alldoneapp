import { useEffect, useLayoutEffect, useState } from 'react'

import { getViewportFold } from '../../utils/viewportFold'

export const MIN_CHAT_WIDTH = 340
const DEFAULT_CHAT_WIDTH = 420
const MAX_CHAT_WIDTH = 720
// The grid column between the chat card and the screen (anna.css, "Two cards").
const DIVIDER_WIDTH = 14
// Beside the chat Alldone may take its phone layout (smallScreenNavigation in its pane,
// responsiveLayout.js), so it needs a small phone's width. Until 2026-12-11 it needed its desktop
// layout with the collapsed sidebar (612px) and the AT-2911 frame, so Both opened from a window of
// about 1036px only: never on the iPhone Duo's inner display, which leaves the chat 791px beside the
// collapsed sidebar in landscape (951px, 84px status-bar column). Both now opens from about 800px.
// Below 761px Anna is a single pane anyway (ANNA_PHONE_QUERY).
const MIN_ALLDONE_WIDTH = 360

// The frame around Alldone as anna.css draws it (AT-3065): right margin (10), bezel (2 × 1) and two
// gutters of 12px, 8px up to 1100px.
const workspaceFrame = windowWidth => 10 + 2 + 2 * (windowWidth <= 1100 ? 8 : 12)

export const minWorkspaceWidth = windowWidth => MIN_ALLDONE_WIDTH + workspaceFrame(windowWidth)

// iPhone Duo (2026-12-11): where the screen folds between the two cards (utils/viewportFold.js), Both
// splits at the fold. The divider's middle sits on it, so the chat keeps the left half and Alldone the
// right one, and the divider does not drag. On the Duo's inner display Alldone's half is about 385px
// with its frame (beside the collapsed sidebar and the 84px status-bar column); a narrower half than
// a small phone's keeps the usual widths.
const MIN_FOLD_WORKSPACE_WIDTH = 320

// AT-3121: Anna alone beside the shell's sidebar keeps Alldone's side margins (anna.css,
// --anna-shell-content-margin) where the one card otherwise keeps 10px. That room is not missing for
// the chat beside Alldone, so it counts as available, or Both would wait for a far wider window.
const chatAloneInset = node => {
    const shell = node.closest?.('.anna-shell-owns-sidebar.anna-chat-only')
    if (!shell) return 0
    const margin = parseFloat(shell.style.getPropertyValue('--anna-shell-content-margin'))
    return Number.isFinite(margin) ? 2 * Math.max(0, margin - 10) : 0
}

// Save the preferred width, not the temporary clamp applied in a narrow window. `splitFits`: the
// window has room for the chat beside Alldone at all; AnnaShell shows one or the other otherwise.
export default function useAnnaChatWidth(userId, layout) {
    const key = `anna-chat-width:${userId}`
    const [preferredWidth, setPreferredWidth] = useState(() => {
        try {
            const saved = Number(window.localStorage.getItem(key))
            if (saved >= MIN_CHAT_WIDTH && saved <= MAX_CHAT_WIDTH) return saved
        } catch (_) {
            // Private browsing may disable storage.
        }
        return DEFAULT_CHAT_WIDTH
    })
    const [{ availableWidth, windowWidth, layoutLeft, foldX }, setWidths] = useState(() => ({
        availableWidth: window.innerWidth,
        windowWidth: window.innerWidth,
        layoutLeft: 0,
        foldX: null,
    }))
    useLayoutEffect(() => {
        const measure = () =>
            setWidths(current => {
                const bounds = layout.current?.getBoundingClientRect()
                const measured = bounds?.width
                const next = {
                    availableWidth: measured ? measured + chatAloneInset(layout.current) : window.innerWidth,
                    windowWidth: window.innerWidth,
                    layoutLeft: measured ? bounds.left || 0 : 0,
                    foldX: getViewportFold()?.x ?? null,
                }
                return Object.keys(next).every(name => next[name] === current[name]) ? current : next
            })
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
        if (layout.current) observer?.observe(layout.current)
        // Unfolding the iPhone Duo resizes the layout before WebKit publishes the window's new width,
        // so the fold (read from that width) is read again once it settles, as useWindowSize does.
        let settle = null
        const onResize = () => {
            measure()
            clearTimeout(settle)
            settle = setTimeout(measure, 300)
        }
        window.addEventListener('resize', onResize)
        window.addEventListener('orientationchange', onResize)
        measure()
        return () => {
            observer?.disconnect()
            clearTimeout(settle)
            window.removeEventListener('resize', onResize)
            window.removeEventListener('orientationchange', onResize)
        }
    }, [layout])
    useEffect(() => {
        try {
            window.localStorage.setItem(key, String(preferredWidth))
        } catch (_) {
            // Layout changes still work without storage.
        }
    }, [key, preferredWidth])
    const room = availableWidth - DIVIDER_WIDTH - minWorkspaceWidth(windowWidth)
    const maximum = Math.max(MIN_CHAT_WIDTH, Math.min(MAX_CHAT_WIDTH, room))
    const splitFits = room >= MIN_CHAT_WIDTH
    const foldChatWidth = foldX === null ? null : foldX - layoutLeft - DIVIDER_WIDTH / 2
    const onFold =
        splitFits &&
        foldChatWidth !== null &&
        foldChatWidth >= MIN_CHAT_WIDTH &&
        availableWidth - DIVIDER_WIDTH - foldChatWidth >= MIN_FOLD_WORKSPACE_WIDTH
    const width = onFold ? foldChatWidth : Math.min(preferredWidth, maximum)
    const resize = value => setPreferredWidth(Math.max(MIN_CHAT_WIDTH, Math.min(maximum, value)))
    // `foldOffset`: the fold from the layout's left edge, for the strip above the two cards.
    return { width, maximum, resize, splitFits, windowWidth, onFold, foldOffset: onFold ? foldX - layoutLeft : null }
}
