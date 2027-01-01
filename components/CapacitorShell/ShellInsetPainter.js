import React, { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSelector } from 'react-redux'

import { isCapacitorShell } from '../../utils/CapacitorShell'
import { getSafeAreaInsets } from '../../utils/safeAreaInsets'
import { sameEdgeBands, sampleEdgeBands } from '../../utils/edgeSurfaceBands'
import { LAYER_ATTRIBUTE, createInsetScrollLayers } from '../../utils/insetScrollLayers'
import { getTheme } from '../../Themes/Themes'
import { Themes } from '../TopBar/Themes'
import useWindowSize from '../../utils/useWindowSize'

// The web shell keeps the AT-2314 strategy: <body> is padded by the safe-area
// insets, so the inset regions show the body background. This paints those
// strips with the colours of the adjacent UI. Layout is untouched: the strips are
// fixed, pointer-transparent and sit only inside the insets.
//
// - Top strip (status bar): only in the native Capacitor shell, where a white bar
//   reads as unfinished chrome. The PWA keeps its light status bar on the body
//   background, as AT-2314 signed off.
// - Side strips: everywhere a side inset exists, i.e. a landscape iPhone in
//   Safari, the installed web app and the shell, and the iPhone Duo's outer
//   display with its status-bar column on the right. Desktop and most phones in
//   portrait have none, so nothing renders there.
//   These strips are fixed to the screen. A scrolling list paints its own colours
//   into the inset instead, so they move with it (utils/insetScrollLayers.js).
//
// The login screen's background is web/images/illustrations/LoginBg.svg, a
// radial gradient that runs almost purely from top to bottom; these are its
// edge colours.
const LOGIN_TOP_COLOR = '#ADCCFF'
const LOGIN_BOTTOM_COLOR = '#EBF5FF'
const LOGIN_SIDE_GRADIENT = `linear-gradient(to bottom, ${LOGIN_TOP_COLOR}, ${LOGIN_BOTTOM_COLOR})`

const LOGIN_LIKE_ROUTES = new Set(['LoginScreen', 'Onboarding', 'WhatsAppOnboarding', 'PaymentSuccess'])

// The login route also shows the plain loading screen ("Loading your info…") while a signed-in user's
// data loads, which is every reload. It only looks like the login page while LoginScreen renders its
// content, so the strips follow LoginScreen's own choice; painting the gradient beside the white
// loading screen flashed the iPhone Duo's status-bar column blue on every reload (2026-12-14).
export const useLoginLikeScreen = routeName => {
    const showsLoadingScreen = useSelector(state => !!(state.loggedIn || state.resolvingSharedResource))
    if (routeName === 'LoginScreen') return !showsLoadingScreen
    return LOGIN_LIKE_ROUTES.has(routeName)
}

// After the page stops changing (a route mounting, data arriving, a drawer or
// sheet finishing its animation, the colour mode switching), sample the edges
// again.
const RESAMPLE_DELAY_MS = 120
// What changes for longer than this is no transition: the page is then sampled once in this time.
const MAX_RESAMPLE_WAIT_MS = 1000
const OBSERVED_ATTRIBUTES = ['class', 'style', 'data-theme']

const NO_BANDS = Object.freeze({ left: null, right: null })

// Changes that cannot move a surface at the edge: our own layer, and what is marked as no surface, like the
// list's scroll indicator, whose position is written on every scroll event.
const isOwnPaint = ({ target }) => target.dataset?.insetPaint === 'skip' || !!target.closest?.(`[${LAYER_ATTRIBUTE}]`)

// Everything but an element's own style counts as one change, of the page or of a list.
const PAGE = 'page'
const LIST = 'list'

// What an animation writes on every frame. It moves something, but no colour inside a list grows, shrinks
// or changes by it, so the lists need no new reading until it is over.
const withoutMotion = style => (style || '').replace(/(^|[;\s])(transform|opacity)\s*:[^;]*;?/g, '$1').trim()
const isMotion = ({ attributeName, target, oldValue }) =>
    attributeName === 'style' && withoutMotion(oldValue) === withoutMotion(target.getAttribute('style'))

const sampleBothEdges = (insets, live) => {
    const shared = {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        top: insets.top,
    }
    return {
        left: sampleEdgeBands({ side: 'left', inset: insets.left, liveScrollers: live.left, ...shared }),
        right: sampleEdgeBands({ side: 'right', inset: insets.right, liveScrollers: live.right, ...shared }),
    }
}

const useSideEdgeBands = ({ enabled, insets, windowSize, routeName }) => {
    const [bands, setBands] = useState(NO_BANDS)

    useLayoutEffect(() => {
        if (!enabled) {
            setBands(NO_BANDS)
            return undefined
        }

        const layers = createInsetScrollLayers()
        let scrollers = null
        let settleTimer = null
        let redrawFrame = null
        let scrollFrame = null
        let lastRedraw = 0
        // What has settled and is not taken over yet: a change inside a list that paints the inset itself needs
        // only its colours, everything else the full measuring.
        let needsMeasure = false
        let needsRedraw = false
        // What is changing right now: an element whose style is written, PAGE or LIST.
        const changing = new Map()

        const paintFixed = () => {
            const next = sampleBothEdges(insets, scrollers.live)
            setBands(current => (sameEdgeBands(current, next) ? current : next))
        }
        const measure = () => {
            scrollers = layers.sync(insets)
            paintFixed()
        }
        // Once something has settled and nothing else is on its way. What has been changing for longer than
        // MAX_RESAMPLE_WAIT_MS (a spinner, an answer being written) holds nothing back any more.
        const measureSettled = () => {
            settleTimer = null
            const now = performance.now()
            let isMoving = false
            const takeOver = ({ inList }) => {
                if (inList) needsRedraw = true
                else needsMeasure = true
            }
            changing.forEach((change, source) => {
                if (now - change.last >= RESAMPLE_DELAY_MS) {
                    changing.delete(source)
                    takeOver(change)
                } else if (now - change.since < MAX_RESAMPLE_WAIT_MS) {
                    isMoving = true
                } else if (source === PAGE || source === LIST) {
                    change.since = now
                    takeOver(change)
                }
            })
            if (!isMoving && (needsMeasure || needsRedraw)) {
                if (needsMeasure || !layers.redraw()) measure()
                needsMeasure = false
                needsRedraw = false
            }
            waitUntilSettled()
        }
        const waitUntilSettled = () => {
            if (settleTimer || !changing.size) return
            const oldest = Math.min(...[...changing.values()].map(({ last }) => last))
            settleTimer = setTimeout(
                measureSettled,
                Math.max(1, Math.ceil(oldest + RESAMPLE_DELAY_MS - performance.now()))
            )
        }
        // The full measuring hit-tests the whole edge and is far too slow for a running animation (AT-3457:
        // 5 frames per second on the iPhone Duo), so it waits until what changed has settled. Only the lists'
        // own colours follow at once, before the browser paints, so a list that grows or shrinks takes them
        // along; at most once per RESAMPLE_DELAY_MS, and not for mere motion.
        const onChange = records => {
            const now = performance.now()
            records.forEach(({ attributeName, target }) => {
                const inList = layers.isInLiveList(target)
                const source = attributeName === 'style' ? target : inList ? LIST : PAGE
                changing.set(source, { since: changing.get(source)?.since ?? now, last: now, inList })
            })
            waitUntilSettled()
            if (redrawFrame || now - lastRedraw < RESAMPLE_DELAY_MS || records.every(isMotion)) return
            redrawFrame = requestAnimationFrame(() => {
                redrawFrame = null
                lastRedraw = performance.now()
                layers.redraw()
            })
        }
        // Only for a list that could not take its colours into the inset itself.
        const onScroll = ({ target }) => {
            if (scrollFrame || !scrollers.fixed.has(target)) return
            scrollFrame = requestAnimationFrame(() => {
                scrollFrame = null
                paintFixed()
            })
        }

        measure()
        const observer =
            typeof MutationObserver === 'function'
                ? new MutationObserver(records => {
                      const changes = records.filter(record => !isOwnPaint(record))
                      if (changes.length) onChange(changes)
                  })
                : null
        observer?.observe(document.documentElement, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeOldValue: true,
            attributeFilter: OBSERVED_ATTRIBUTES,
        })
        document.addEventListener('scroll', onScroll, { capture: true, passive: true })
        return () => {
            observer?.disconnect()
            document.removeEventListener('scroll', onScroll, { capture: true })
            if (settleTimer) clearTimeout(settleTimer)
            if (redrawFrame) cancelAnimationFrame(redrawFrame)
            if (scrollFrame) cancelAnimationFrame(scrollFrame)
            layers.clear()
        }
        // windowSize is only a trigger: a rotation or a fold moves every surface.
    }, [enabled, insets.top, insets.left, insets.right, windowSize[0], windowSize[1], routeName])

    return bands
}

// On the physical screen's layer (<body>), above the app tree's whole stacking context. A control that
// sits in an inset itself (the task action in the iPhone Duo's status-bar column) goes one above.
export const SYSTEM_INSET_PAINT_Z_INDEX = 1

const stripStyle = style => ({ position: 'fixed', zIndex: SYSTEM_INSET_PAINT_Z_INDEX, pointerEvents: 'none', ...style })

export default function ShellInsetPainter({ routeName }) {
    const themeName = useSelector(state => state.loggedUser?.themeName)
    // Re-render on rotation, folding and resizing so the re-measured insets apply.
    const windowSize = useWindowSize()

    const insets = getSafeAreaInsets()
    const isLoginLike = useLoginLikeScreen(routeName)
    const hasSideInset = insets.left > 0 || insets.right > 0
    const bands = useSideEdgeBands({ enabled: hasSideInset && !isLoginLike, insets, windowSize, routeName })

    const strips = []

    // Only the TOP inset is painted at the top (behind the status bar, matching
    // the header). The bottom home-indicator region is not reserved at all —
    // content flows under it (see the #root comment in the HTML templates), so
    // painting it would cover real content.
    if (isCapacitorShell() && insets.top) {
        const topColor = isLoginLike ? LOGIN_TOP_COLOR : getTheme(Themes, themeName, 'TopBar').container.backgroundColor
        strips.push(
            <div
                key="top"
                data-testid="system-inset-paint"
                style={stripStyle({ top: 0, left: 0, right: 0, height: insets.top, backgroundColor: topColor })}
            />
        )
    }

    ;['left', 'right'].forEach(side => {
        const width = insets[side]
        if (!width) return
        if (isLoginLike) {
            strips.push(
                <div
                    key={side}
                    data-testid={`system-inset-paint-${side}`}
                    style={stripStyle({
                        [side]: 0,
                        width,
                        top: insets.top,
                        bottom: 0,
                        backgroundImage: LOGIN_SIDE_GRADIENT,
                    })}
                />
            )
            return
        }
        ;(bands[side] || []).forEach(band => {
            // No opaque surface beside this stretch: the body background shows
            // there as well, so the strip already matches.
            if (!band.color) return
            strips.push(
                <div
                    key={`${side}-${band.top}`}
                    data-testid={`system-inset-paint-${side}`}
                    style={stripStyle({
                        [side]: 0,
                        width,
                        top: band.top,
                        height: band.height,
                        backgroundColor: band.color,
                    })}
                />
            )
        })
    })

    if (!strips.length) return null
    // System inset paint belongs to the physical screen, outside the workspace.
    return createPortal(strips, document.body)
}
