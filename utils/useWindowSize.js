import React, { useLayoutEffect, useRef, useState } from 'react'
import { getWorkspaceViewport, WORKSPACE_VIEWPORT_EVENT } from './workspaceViewport'
import { SAFE_AREA_CHANGE_EVENT, invalidateSafeAreaInsets } from './safeAreaInsets'

// App content and popup sizes follow the Alldone pane in assistant mode.
// Shell-level layout decisions must use the physical browser/media query.

// Starting at [0, 0] made every consumer render one frame with a bogus size.
// That is invisible for most of them, but modals cap themselves with
// `maxHeight: getSafeAreaModalMaxHeight(windowSize[1])`, which resolves to a
// negative (ignored) max-height on that first frame — so the modal is laid out
// at its full natural height. react-tiny-popover measures the popover exactly
// then, and a contentLocation helper centers against that unclamped height,
// which lands the popover off-screen on short mobile viewports (AT-2189).
// Seeding with the real viewport keeps the first measured layout the correct
// one. Consumers that already guarded with `windowSize?.[1] || <fallback>` are
// unaffected.
// A 180-degree turn keeps the size but moves the safe-area insets to the other
// side (the camera of a landscape iPhone, the iPhone Duo's status-bar column on
// its outer display). An orientation change therefore drops the cached insets
// and re-renders even at an unchanged size. WebKit can publish the new
// env(safe-area-inset-*) values a moment after the event, hence a second pass.
export const ORIENTATION_SETTLE_MS = 300

// `windowScoped`: the browser window itself, for an overlay that covers all of it while the Alldone
// pane is the app's viewport (global search over the assistant, AT-3368).
const readSize = windowScoped => {
    if (typeof window === 'undefined') return [0, 0]
    if (windowScoped) return [window.innerWidth, window.innerHeight]
    const { width, height } = getWorkspaceViewport()
    return [width, height]
}

export default function useWindowSize({ windowScoped = false } = {}) {
    const [size, setSize] = useState(() => readSize(windowScoped))
    const sizeRef = useRef(size)
    const windowRef = useRef(null)
    useLayoutEffect(() => {
        windowRef.current = `${window.innerWidth}x${window.innerHeight}`
        const updateSize = event => {
            const [width, height] = readSize(windowScoped)
            const currentSize = sizeRef.current
            // Position-only changes also move portals and change safe-area
            // overlap, even when the available width/height stay the same. So does
            // a new window size around an unchanged Alldone pane: the insets are the
            // part of the screen's that overlaps the pane (iOS 27.3 keyboard, see
            // getWorkspaceInsets).
            const windowSize = `${window.innerWidth}x${window.innerHeight}`
            const windowChanged = windowSize !== windowRef.current
            windowRef.current = windowSize
            if (
                currentSize[0] === width &&
                currentSize[1] === height &&
                !windowChanged &&
                event?.type !== WORKSPACE_VIEWPORT_EVENT
            )
                return

            const nextSize = [width, height]
            sizeRef.current = nextSize
            setSize(nextSize)
        }
        let settleTimer = null
        const refreshForOrientation = () => {
            invalidateSafeAreaInsets()
            const nextSize = readSize(windowScoped)
            sizeRef.current = nextSize
            setSize(nextSize)
        }
        const onOrientationChange = () => {
            refreshForOrientation()
            if (settleTimer) clearTimeout(settleTimer)
            settleTimer = setTimeout(() => {
                settleTimer = null
                refreshForOrientation()
            }, ORIENTATION_SETTLE_MS)
        }
        // The safe-area insets settled after the first reading (see safeAreaInsets.js): same size,
        // new insets, so re-render like a turn.
        const onSafeAreaChange = () => {
            const nextSize = readSize(windowScoped)
            sizeRef.current = nextSize
            setSize(nextSize)
        }
        const screenOrientation = window.screen?.orientation
        window.addEventListener(SAFE_AREA_CHANGE_EVENT, onSafeAreaChange)
        window.addEventListener('resize', updateSize)
        window.addEventListener(WORKSPACE_VIEWPORT_EVENT, updateSize)
        window.addEventListener('orientationchange', onOrientationChange)
        screenOrientation?.addEventListener?.('change', onOrientationChange)
        updateSize()

        return () => {
            window.removeEventListener(SAFE_AREA_CHANGE_EVENT, onSafeAreaChange)
            window.removeEventListener('resize', updateSize)
            window.removeEventListener(WORKSPACE_VIEWPORT_EVENT, updateSize)
            window.removeEventListener('orientationchange', onOrientationChange)
            screenOrientation?.removeEventListener?.('change', onOrientationChange)
            if (settleTimer) clearTimeout(settleTimer)
        }
    }, [windowScoped])

    return size
}

export function withWindowSizeHook(Component) {
    return function WrappedComponent(props) {
        const windowSize = useWindowSize()
        return <Component {...props} windowSize={windowSize} />
    }
}
