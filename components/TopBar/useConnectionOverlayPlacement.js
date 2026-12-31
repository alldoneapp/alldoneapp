import { useCallback, useLayoutEffect, useRef, useState } from 'react'

import useWindowSize from '../../utils/useWindowSize'
import { placeOnHeaderLine } from './connectionChipPlacement'

// Set by AllProjectsLine and ProjectHeader through `dataSet`.
const HEADER_LINE = '[data-header-line]'
// A line further down is a project's in a list, not the page's header.
const MAX_LINE_TOP = 200

// The boxes of what can be seen on the line: its texts and icons, not the wrappers that fill it.
const readOccupied = (line, originX) => {
    const occupied = []
    const add = rect => rect.width > 0 && occupied.push([rect.left - originX, rect.right - originX])
    const visit = node => {
        if (node.nodeType === Node.TEXT_NODE) {
            if (!node.textContent.trim()) return
            const range = document.createRange()
            range.selectNodeContents(node)
            const text = range.getBoundingClientRect()
            // A cut off name reaches past its own box.
            const box = node.parentElement.getBoundingClientRect()
            add({ width: text.width, left: Math.max(text.left, box.left), right: Math.min(text.right, box.right) })
        } else if (node.nodeType === Node.ELEMENT_NODE) {
            const style = window.getComputedStyle(node)
            if (style.visibility === 'hidden') return
            const isControl = node !== line && node.matches('button, [role="button"], [tabindex="0"]')
            const hasSurface = node !== line && !/rgba\(0, 0, 0, 0\)|transparent/.test(style.backgroundColor)
            const rect = node.getBoundingClientRect()
            const isWrapper = rect.width > line.getBoundingClientRect().width / 2
            if (node.tagName === 'svg' || node.tagName === 'IMG') add(rect)
            else {
                if ((isControl || hasSurface) && !isWrapper) add(rect)
                node.childNodes.forEach(visit)
            }
        }
    }
    visit(line)
    return occupied
}

// The line's place with the list scrolled to its top, where the pill stays while the list scrolls.
const readLineCenter = (line, container, scroller) => {
    const rect = line.getBoundingClientRect()
    let top = rect.top
    // A project's strip sticks to the top; it starts where its section does.
    for (let element = line; element && element !== scroller; element = element.parentElement) {
        if (window.getComputedStyle(element).position !== 'sticky') continue
        top = element.parentElement.getBoundingClientRect().top
        break
    }
    return top + rect.height / 2 - container.getBoundingClientRect().top + scroller.scrollTop
}

/**
 * Places the floating connection pill on the header line of the page it floats over. Returns the ref for
 * the overlay and `{ top, left, compact }`, or null while there is nothing to place it on.
 */
export default function useConnectionOverlayPlacement({ enabled, label }) {
    const overlayRef = useRef(null)
    // The labelled width, kept while the pill shows only its icon.
    const labelled = useRef({ label: null, width: 0 })
    const [placement, setPlacement] = useState(null)
    const [windowWidth, windowHeight] = useWindowSize()

    const place = useCallback(() => {
        const overlay = overlayRef.current
        const container = overlay?.parentElement
        const pill = overlay?.querySelector?.('[data-testid^="connection-status-chip"]')
        if (!container || !pill) return
        if (labelled.current.label !== label) {
            const text = pill.querySelector('[data-connection-label]')
            // Only the icon is there: show the new label once, to learn its width.
            if (!text) return setPlacement(null)
            labelled.current = { label, width: Math.ceil(pill.getBoundingClientRect().width) }
        }
        const line = container.querySelector(HEADER_LINE)
        const scroller = container.firstElementChild
        let next = null
        if (line && scroller?.contains(line)) {
            const lineCenter = readLineCenter(line, container, scroller)
            const rect = container.getBoundingClientRect()
            if (lineCenter > 0 && lineCenter < MAX_LINE_TOP) {
                const occupied = readOccupied(line, rect.left)
                const { width } = labelled.current
                next = placeOnHeaderLine({ lineCenter, occupied, width, containerWidth: rect.width })
            }
        }
        setPlacement(current => (JSON.stringify(current) === JSON.stringify(next) ? current : next))
    }, [label])

    useLayoutEffect(() => {
        const container = overlayRef.current?.parentElement
        if (!enabled || !container?.querySelector) return undefined
        place()
        // The line arrives with the page, and the time left today in it later still.
        let frame = null
        const observer = new MutationObserver(records => {
            if (frame || records.every(({ target }) => overlayRef.current?.contains(target))) return
            frame = requestAnimationFrame(() => {
                frame = null
                place()
            })
        })
        observer.observe(container, { childList: true, characterData: true, subtree: true })
        return () => {
            observer.disconnect()
            if (frame) cancelAnimationFrame(frame)
        }
    }, [enabled, place, placement === null, windowWidth, windowHeight])

    return { overlayRef, placement }
}
