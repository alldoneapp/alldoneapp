// Which colours sit against a side edge of the viewport, from top to bottom.
//
// <body> is padded by env(safe-area-inset-left/right) (AT-2314), so a side inset
// shows the bare body background next to whatever the app draws at that edge.
// Side insets appear on a landscape iPhone (the camera side), in Safari as well
// as in the installed web app and the iOS shell, and on the iPhone Duo's outer
// display, whose status-bar column runs down the right edge. ShellInsetPainter
// continues the adjacent surfaces into those strips.
//
// The colours are read from the rendered page rather than derived from the
// layout, because what touches an edge changes with the route, the sidebar, an
// open drawer or bottom sheet, and the colour mode. The strip is walked in
// steps; at each step the topmost element under the point that is opaque and
// spans the edge wins. Elements that do not reach the edge (a highlighted task
// row, a centred card), that only poke across it (an overflowing chip) and
// translucent ones (a modal backdrop) are looked through, so the strip follows
// the panes, not their contents.

export const EDGE_SAMPLE_STEP_PX = 16
const EDGE_TOLERANCE_PX = 1
// A hairline divider that happens to reach the edge would otherwise turn into a
// band only when a sample point lands on it.
export const MIN_SURFACE_HEIGHT_PX = EDGE_SAMPLE_STEP_PX
// A surface must also stretch this far into the content area. Panes, bars,
// sidebars and sheets do; content that only pokes across the edge (an
// overflowing chip, a scroll track, a badge) is looked through.
const MIN_SURFACE_REACH_PX = 2 * EDGE_SAMPLE_STEP_PX

const alphaOf = color => {
    if (!color || color === 'transparent') return 0
    const slashAlpha = color.match(/\/\s*([\d.]+)(%?)\s*\)\s*$/)
    if (slashAlpha) return slashAlpha[2] ? Number(slashAlpha[1]) / 100 : Number(slashAlpha[1])
    const rgba = color.match(/^rgba\(([^)]*)\)$/)
    if (rgba) {
        const parts = rgba[1].split(',')
        return parts.length === 4 ? Number(parts[3]) : 1
    }
    return 1
}

export const isOpaqueColor = color => alphaOf(color) >= 0.99

export const readSurface = (
    element,
    side,
    edgeX,
    style = window.getComputedStyle(element),
    rect = element.getBoundingClientRect()
) => {
    // A surface that must not be continued into the inset: a bottom sheet beside the iPhone Duo's
    // status-bar column, whose buttons stand there on the page (SheetStatusColumn).
    if (element.dataset?.insetPaint === 'skip') return null
    const color = style.backgroundColor
    if (!isOpaqueColor(color)) return null
    if (rect.bottom - rect.top < MIN_SURFACE_HEIGHT_PX) return null
    const spansEdge =
        side === 'left'
            ? rect.left <= edgeX + EDGE_TOLERANCE_PX && rect.right >= edgeX + MIN_SURFACE_REACH_PX
            : rect.right >= edgeX - EDGE_TOLERANCE_PX && rect.left <= edgeX - MIN_SURFACE_REACH_PX
    return spansEdge ? { color, top: rect.top, bottom: rect.bottom } : null
}

const findSurfaceAt = (x, y, side, edgeX, cache, liveScrollers) => {
    const stack = document.elementsFromPoint(x, y) || []
    const liveScroller = liveScrollers && stack.find(element => liveScrollers.has(element))
    for (const element of stack) {
        // From here down the page paints the inset itself (insetScrollLayers.js).
        if (liveScroller?.contains(element)) {
            const { top, bottom } = liveScroller.getBoundingClientRect()
            return { color: null, top, bottom }
        }
        // Past the app's own surfaces: what shows here is the body background,
        // which is exactly what an unpainted strip shows too.
        if (element === document.body || element === document.documentElement) return null
        if (!cache.has(element)) cache.set(element, readSurface(element, side, edgeX))
        const surface = cache.get(element)
        if (surface) return surface
    }
    return null
}

// Where one surface gives way to the next between two sample points: the new
// surface's top or the old one's bottom when either falls between them,
// otherwise halfway.
const boundaryBetween = (previous, previousY, next, nextY) => {
    if (next && next.top > previousY && next.top <= nextY) return next.top
    if (previous && previous.bottom >= previousY && previous.bottom <= nextY) return previous.bottom
    return (previousY + nextY) / 2
}

/**
 * The colour bands beside one side edge, as `[{ top, height, color }]` in
 * viewport pixels, starting at `top`. A band with `color: null` has no opaque
 * app surface beside it, so the body background already matches there; the same
 * goes for a scroller in `liveScrollers`, which continues its own surfaces.
 * Returns null when there is no inset on that side or nothing can be sampled.
 */
export const sampleEdgeBands = ({ side, inset, viewportWidth, viewportHeight, top = 0, liveScrollers = null }) => {
    if (!inset || typeof document === 'undefined' || typeof document.elementsFromPoint !== 'function') return null
    if (!(viewportHeight > top)) return null

    const edgeX = side === 'left' ? inset : viewportWidth - inset
    const x = side === 'left' ? edgeX + 1 : edgeX - 1
    const cache = new Map()
    const bands = []
    let previous = null

    for (let y = top + EDGE_SAMPLE_STEP_PX / 2; y < viewportHeight; y += EDGE_SAMPLE_STEP_PX) {
        const surface = findSurfaceAt(x, y, side, edgeX, cache, liveScrollers)
        const color = surface ? surface.color : null
        if (!previous) {
            bands.push({ top, bottom: viewportHeight, color })
        } else if (color !== bands[bands.length - 1].color) {
            const boundary = boundaryBetween(previous.surface, previous.y, surface, y)
            bands[bands.length - 1].bottom = boundary
            bands.push({ top: boundary, bottom: viewportHeight, color })
        }
        previous = { surface, y }
    }

    if (!bands.some(band => band.color)) return null
    return bands
        .map(band => ({
            top: Math.round(band.top),
            height: Math.round(band.bottom) - Math.round(band.top),
            color: band.color,
        }))
        .filter(band => band.height > 0)
}

export const sameEdgeBands = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null)
