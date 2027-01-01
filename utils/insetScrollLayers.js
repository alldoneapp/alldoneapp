// Colours beside a side inset that move WITH the page while it scrolls.
//
// ShellInsetPainter continues the page's surfaces into a side inset (the iPhone Duo's status-bar column)
// with strips that are fixed to the screen. Beside a list that is wrong as soon as the list moves: iOS
// scrolls on its own thread, so a strip placed from JavaScript always comes late, however often it is
// measured. The only paint that keeps up is paint inside the scrolling content.
//
// So a vertical scroller that ends at the inset is let through it:
//   - the scroller itself grows under the inset (negative margin) and pads its content back by the same
//     width, so nothing in it is laid out differently;
//   - the ancestors that clip at the inset's edge stop clipping sideways;
//   - one layer inside the scrolled content, right beside it, carries the bands for the WHOLE content,
//     not only for the visible part. Scrolling then needs no JavaScript at all, and the rubber band at
//     the ends moves both alike.
// The rules for the attributes are in web-bundler/index.html and web/index.html.
//
// It is only done where it is needed (the content has a surface at the edge) and possible; everything
// else keeps the fixed strips.
import { MIN_SURFACE_HEIGHT_PX, isOpaqueColor, readSurface } from './edgeSurfaceBands'

// Each side has its own: a list on a landscape iPhone reaches both.
export const getScrollerAttribute = side => `data-inset-scroller-${side}`
const getWidthVariable = side => `--app-inset-scroll-${side}`
export const THROUGH_ATTRIBUTE = 'data-inset-through'
export const LAYER_ATTRIBUTE = 'data-inset-layer'

const TOLERANCE_PX = 1
const SCROLLER_SAMPLE_STEP_PX = 48
// A flat list's strips and rows reach the edge through a negative margin (16px), so their parents end
// short of it. Anything further away has nothing at the edge.
const NEAR_EDGE_PX = 48

const near = (a, b) => Math.abs(a - b) <= TOLERANCE_PX
const edgeOf = (rect, side) => (side === 'left' ? rect.left : rect.right)
const outward = (side, inset) => (side === 'left' ? -inset : inset)

// Surfaces in paint order (the later one lies on top) as bands without overlaps, from `origin` on.
const toBands = (surfaces, origin) => {
    const edges = [...new Set(surfaces.flatMap(({ top, bottom }) => [top, bottom]))].sort((a, b) => a - b)
    const bands = []
    for (let index = 0; index < edges.length - 1; index++) {
        const [top, bottom] = [edges[index], edges[index + 1]]
        const surface = surfaces.findLast(item => item.top <= top && item.bottom >= bottom)
        if (!surface) continue
        const last = bands[bands.length - 1]
        if (last && last.color === surface.color && last.bottom === top) last.bottom = bottom
        else bands.push({ top, bottom, color: surface.color })
    }
    return bands.map(({ top, bottom, color }) => ({ top: top - origin, height: bottom - top, color }))
}

// Where a sticky element lies before it sticks, and how far it may travel: to the end of its parent.
const readStickyTrack = (element, rect, style) => {
    const parent = element.parentElement
    const parentStyle = window.getComputedStyle(parent)
    const parentRect = parent.getBoundingClientRect()
    const px = value => Number.parseFloat(value) || 0
    let previous = element.previousElementSibling
    while (previous && !previous.getBoundingClientRect().height) previous = previous.previousElementSibling
    const start = previous
        ? previous.getBoundingClientRect().bottom + px(window.getComputedStyle(previous).marginBottom)
        : parentRect.top + px(parentStyle.borderTopWidth) + px(parentStyle.paddingTop)
    const top = Math.min(start + px(style.marginTop), rect.top)
    const bottom = parentRect.bottom - px(parentStyle.borderBottomWidth) - px(parentStyle.paddingBottom)
    return { top, bottom: Math.max(bottom - px(style.marginBottom), rect.bottom) }
}

/**
 * The surfaces of a list that reach the edge, over its whole height, in the content's own pixels:
 *   - `bands`: `[{ top, height, color }]` from top to bottom; stretches without a surface are left out;
 *   - `sticky`: what sticks to the top while the list scrolls (a project's strip), as the track it
 *     travels in, the offset it sticks at, and its own bands.
 */
const readContentBands = (scroller, content, side, edgeX) => {
    const contentRect = (content || scroller).getBoundingClientRect()
    const sticky = []
    let surfaces = []

    const visit = (element, clipTop, clipBottom, insideSticky = false) => {
        if (element.hasAttribute(LAYER_ATTRIBUTE)) return
        const rect = element.getBoundingClientRect()
        // display: contents (and nothing else worth painting) has no box, but its children do.
        const hasBox = rect.width > 0 || rect.height > 0
        if (hasBox) {
            const isNear = side === 'left' ? rect.left <= edgeX + NEAR_EDGE_PX : rect.right >= edgeX - NEAR_EDGE_PX
            if (!isNear) return
        }
        const style = window.getComputedStyle(element)
        if (style.display === 'none' || style.position === 'fixed' || Number.parseFloat(style.opacity) === 0) return
        if (style.position === 'sticky' && style.top !== 'auto' && hasBox && !insideSticky) {
            const track = readStickyTrack(element, rect, style)
            const outer = surfaces
            surfaces = []
            visit(element, rect.top, rect.bottom, true)
            const bands = toBands(surfaces, rect.top)
            surfaces = outer
            if (bands.length) {
                sticky.push({
                    top: track.top - contentRect.top,
                    height: track.bottom - track.top,
                    offset: Number.parseFloat(style.top) || 0,
                    size: rect.height,
                    bands,
                })
            }
            return
        }
        if (hasBox) {
            const surface = style.visibility === 'hidden' ? null : readSurface(element, side, edgeX, style, rect)
            if (surface) {
                const top = Math.max(surface.top, clipTop)
                const bottom = Math.min(surface.bottom, clipBottom)
                if (bottom > top) surfaces.push({ top, bottom, color: surface.color })
            }
            if (style.overflowY && style.overflowY !== 'visible') {
                clipTop = Math.max(clipTop, rect.top)
                clipBottom = Math.min(clipBottom, rect.bottom)
                if (clipBottom - clipTop < MIN_SURFACE_HEIGHT_PX) return
            }
        }
        for (const child of element.children) visit(child, clipTop, clipBottom, insideSticky)
    }
    // The content's own colour counts, the scroller's is what lies behind it (readBaseColor).
    for (const child of content ? [content] : scroller.children) visit(child, contentRect.top, contentRect.bottom)
    return { bands: toBands(surfaces, contentRect.top), sticky }
}

// What shows beside content without a surface of its own: the pane the list lies on.
const readBaseColor = scroller => {
    for (let element = scroller; element; element = element.parentElement) {
        const color = window.getComputedStyle(element).backgroundColor
        if (isOpaqueColor(color)) return color
    }
    return null
}

// Every scroller under the edge, also one that something covers right now.
const findScrollers = (side, inset, viewportWidth, viewportHeight, top) => {
    const x = side === 'left' ? inset + 1 : viewportWidth - inset - 1
    const scrollers = new Set()
    const seen = new Set()
    for (let y = top + SCROLLER_SAMPLE_STEP_PX / 2; y < viewportHeight; y += SCROLLER_SAMPLE_STEP_PX) {
        for (const element of document.elementsFromPoint(x, y) || []) {
            if (element === document.body || element === document.documentElement) break
            if (seen.has(element)) continue
            seen.add(element)
            const { overflowY } = window.getComputedStyle(element)
            if (overflowY === 'auto' || overflowY === 'scroll') scrollers.add(element)
        }
    }
    return scrollers
}

// The ancestors that would cut the scroller off at the inset, or null when one of them must.
const findClippingAncestors = (scroller, side, edgeX) => {
    const ancestors = []
    for (let element = scroller.parentElement; element !== document.body; element = element.parentElement) {
        if (!element) return null
        const { overflowX, clipPath } = window.getComputedStyle(element)
        if (clipPath && clipPath !== 'none') return null
        const isLetThrough = element.hasAttribute(THROUGH_ATTRIBUTE)
        if (!isLetThrough && (!overflowX || overflowX === 'visible')) continue
        const clipsOnly = isLetThrough || overflowX === 'hidden' || overflowX === 'clip'
        if (!clipsOnly || !near(edgeOf(element.getBoundingClientRect(), side), edgeX)) return null
        ancestors.push(element)
    }
    return ancestors
}

const createLayer = side => {
    const layer = document.createElement('div')
    layer.setAttribute(LAYER_ATTRIBUTE, side)
    layer.setAttribute('aria-hidden', 'true')
    return layer
}

const createBox = (top, height, position = 'absolute') => {
    const box = document.createElement('div')
    box.style.cssText = `position:${position};left:0;right:0;top:${top}px;height:${height}px`
    return box
}

const createBand = ({ top, height, color }) => {
    const band = createBox(top, height)
    band.style.backgroundColor = color
    return band
}

const drawLayer = (entry, baseColor, { bands, sticky }) => {
    const key = JSON.stringify([baseColor, bands, sticky])
    if (entry.key === key) return
    entry.key = key
    entry.layer.style.backgroundColor = baseColor || ''
    entry.layer.replaceChildren(
        ...bands.map(createBand),
        ...sticky.map(({ top, height, offset, size, bands: ownBands }) => {
            const track = createBox(top, height)
            const strip = createBox(offset, size, 'sticky')
            strip.append(...ownBands.map(createBand))
            track.append(strip)
            return track
        })
    )
}

/**
 * Keeps the layers in step with the page. `sync(insets)` returns the scrollers that carry their own
 * colours, per side (`live`: the fixed strips stay out of their way), and the ones that have colours but
 * could not take them along (`fixed`): the strips beside those have to be measured while they scroll.
 * `redraw()` only brings the colours of the lists in `live` up to date, and returns false when one of them
 * needs a `sync`. `isInLiveList(element)`: a change there cannot move anything outside the list.
 */
export const createInsetScrollLayers = () => {
    const entries = { left: new Map(), right: new Map() }
    // Scrollers whose layout did not survive the change once are left alone.
    const refused = new WeakSet()

    const markThrough = () => {
        const wanted = new Set(
            [...entries.left.values(), ...entries.right.values()].flatMap(({ ancestors }) => ancestors)
        )
        document.querySelectorAll(`[${THROUGH_ATTRIBUTE}]`).forEach(element => {
            if (!wanted.has(element)) element.removeAttribute(THROUGH_ATTRIBUTE)
        })
        wanted.forEach(element => {
            // Only the outermost of several boxes of one height clips up and down. The others need not, and
            // in WebKit a list right inside a box that is open sideways only is drawn 1px too far left.
            const { top, bottom } = element.getBoundingClientRect()
            const isCovered = [...wanted].some(outer => {
                if (outer === element || !outer.contains(element)) return false
                const rect = outer.getBoundingClientRect()
                return near(rect.top, top) && near(rect.bottom, bottom)
            })
            const mode = isCovered ? 'open' : 'clip'
            if (element.getAttribute(THROUGH_ATTRIBUTE) !== mode) element.setAttribute(THROUGH_ATTRIBUTE, mode)
        })
        document.documentElement.toggleAttribute('data-inset-live', wanted.size > 0)
    }

    const release = (side, scroller) => {
        entries[side].get(scroller)?.layer.remove()
        entries[side].delete(scroller)
        scroller.removeAttribute(getScrollerAttribute(side))
        scroller.style.removeProperty(getWidthVariable(side))
        markThrough()
    }

    const attach = (side, inset, scroller, content, ancestors) => {
        const before = content.getBoundingClientRect()
        const entry = { layer: createLayer(side), content, ancestors, inset }
        entries[side].set(scroller, entry)
        scroller.setAttribute(getScrollerAttribute(side), '')
        scroller.style.setProperty(getWidthVariable(side), `${inset}px`)
        content.appendChild(entry.layer)
        markThrough()

        const after = content.getBoundingClientRect()
        const reach = edgeOf(scroller.getBoundingClientRect(), side)
        const unchanged =
            near(before.left, after.left) && near(before.right, after.right) && near(before.height, after.height)
        if (unchanged && near(reach, edgeOf(before, side) + outward(side, inset))) return entry
        refused.add(scroller)
        release(side, scroller)
        return null
    }

    const tryAttach = (side, inset, scroller, content, edgeX) => {
        // Without overflow: clip (before Safari 16) the list would stay cut off at the inset.
        if (!content || refused.has(scroller) || !window.CSS?.supports?.('overflow', 'clip')) return null
        if (window.getComputedStyle(scroller).overflowX !== 'hidden') return null
        if (window.getComputedStyle(content).position === 'static') return null
        if (![scroller, content].every(item => near(edgeOf(item.getBoundingClientRect(), side), edgeX))) return null
        const ancestors = findClippingAncestors(scroller, side, edgeX)
        return ancestors && attach(side, inset, scroller, content, ancestors)
    }

    // The colours of one list, or null when it has none at the edge (only the pane it lies on).
    const readColors = (scroller, content, side, edgeX) => {
        const surfaces = readContentBands(scroller, content, side, edgeX)
        const baseColor = readBaseColor(scroller)
        const allBands = [...surfaces.bands, ...surfaces.sticky.flatMap(({ bands }) => bands)]
        return allBands.some(({ color }) => color !== baseColor) ? { surfaces, baseColor } : null
    }

    const syncSide = (side, inset, viewport, result) => {
        const edgeX = side === 'left' ? inset : viewport.width - inset
        const scrollers = inset ? findScrollers(side, inset, viewport.width, viewport.height, viewport.top) : new Set()

        for (const [scroller, entry] of [...entries[side]]) {
            const kept =
                scrollers.has(scroller) &&
                entry.inset === inset &&
                entry.content.contains(entry.layer) &&
                scroller.firstElementChild === entry.content &&
                near(edgeOf(entry.content.getBoundingClientRect(), side), edgeX) &&
                findClippingAncestors(scroller, side, edgeX)?.every(element => entry.ancestors.includes(element))
            if (!kept) release(side, scroller)
        }

        for (const scroller of scrollers) {
            // React Native's vertical ScrollView has one content element.
            const content = scroller.children.length === 1 ? scroller.firstElementChild : null
            const colors = readColors(scroller, content, side, edgeX)
            if (!colors) {
                if (entries[side].has(scroller)) release(side, scroller)
                continue
            }
            const entry = entries[side].get(scroller) || tryAttach(side, inset, scroller, content, edgeX)
            if (!entry) {
                result.fixed.add(scroller)
                continue
            }
            drawLayer(entry, colors.baseColor, colors.surfaces)
            result.live[side].add(scroller)
        }
    }

    return {
        sync: insets => {
            const result = { live: { left: new Set(), right: new Set() }, fixed: new Set() }
            if (typeof document.elementsFromPoint !== 'function') return result
            const viewport = { width: window.innerWidth, height: window.innerHeight, top: insets.top || 0 }
            syncSide('left', insets.left, viewport, result)
            syncSide('right', insets.right, viewport, result)
            return result
        },
        // Only the colours of the lists that already carry them. Without the hit tests along the edge
        // this is a fraction of `sync`, cheap enough to run before a changed list is painted.
        redraw: () => {
            let isComplete = true
            ;['left', 'right'].forEach(side =>
                entries[side].forEach((entry, scroller) => {
                    if (!scroller.isConnected || !entry.content.contains(entry.layer)) {
                        isComplete = false
                        return
                    }
                    const edgeX = side === 'left' ? entry.inset : window.innerWidth - entry.inset
                    const colors = readColors(scroller, entry.content, side, edgeX)
                    if (colors) drawLayer(entry, colors.baseColor, colors.surfaces)
                    else isComplete = false
                })
            )
            return isComplete
        },
        isInLiveList: element =>
            [...entries.left.values(), ...entries.right.values()].some(
                ({ content }) => content !== element && content.contains(element)
            ),
        clear: () => {
            ;['left', 'right'].forEach(side => [...entries[side].keys()].forEach(item => release(side, item)))
        },
    }
}
