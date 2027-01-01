/** Room kept for the "…" at the end of a cut title's last line. */
export const FLAT_TITLE_ELLIPSIS_WIDTH = 16

// Items of one line are centred on each other; a chip and a word differ by a pixel or two at most.
const SAME_LINE_TOLERANCE = 6

const isDrawn = rect => !!rect && rect.width > 0 && rect.height > 0

const restore = node => {
    if (!node.dataset) return
    if (node.dataset.flatTitleHidden) {
        node.style.display = ''
        delete node.dataset.flatTitleHidden
    }
    if (node.dataset.titleCut) delete node.dataset.titleCut
}

const findRow = ({ root, elementId }) => {
    if (typeof document === 'undefined' || !elementId || !root?.querySelectorAll) return null
    const marker = Array.from(root.querySelectorAll('[id]')).find(node => node.id === elementId)
    const row = marker?.parentElement
    return row?.getBoundingClientRect && row.children ? { row, marker } : null
}

// What to hide and where the "…" goes, or null for a title that fits. Only reads.
const readCut = ({ row, marker, maxLines }) => {
    const rowRight = row.getBoundingClientRect().right
    const drawn = []
    let line = 0
    let lineCenter = null
    for (const node of Array.from(row.children)) {
        if (node === marker) break
        const rect = node.getBoundingClientRect?.()
        if (!isDrawn(rect)) continue
        const center = (rect.top + rect.bottom) / 2
        if (lineCenter !== null && center - lineCenter > SAME_LINE_TOLERANCE) line++
        lineCenter = center
        drawn.push({ node, line, right: rect.right })
    }
    if (line < maxLines) return null

    const lastLine = maxLines - 1
    const kept = drawn.filter(
        (item, index) =>
            item.line < lastLine ||
            (item.line === lastLine &&
                // A single long word or link can fill the line; it stays, it is all there is.
                (item.right <= rowRight - FLAT_TITLE_ELLIPSIS_WIDTH || drawn[index - 1]?.line !== lastLine))
    )
    const keptNodes = new Set(kept.map(item => item.node))
    return {
        hidden: drawn.map(({ node }) => node).filter(node => !keptNodes.has(node)),
        last: kept[kept.length - 1]?.node,
    }
}

// The titles as the last cut left them.
const lastCuts = new WeakMap()

/**
 * AT-3448: cuts task titles in the flat list after `maxLines` lines and ends them in "…"
 * (`data-title-cut`, popupTitle.css).
 *
 * A title is not one text but a wrapping row of words, links, mentions and chips (SocialText), so
 * CSS line clamping does not apply. Lines are read from where the items really are, not from a line
 * height, because a chip can make its line a little taller.
 *
 * `root` is the title's own container: the comment popup shows the same task with the same element
 * id. Every run first undoes the previous one, so it always measures the whole title and gives the
 * same answer again. Web only; returns for each title whether it was cut.
 *
 * AT-3457: all titles are undone, then all are read, then all are written. Title by title, each
 * read after the previous one's write made the browser lay out the whole page again.
 */
export const clampFlatTitles = titles => {
    const found = titles.map(title => {
        const place = findRow(title)
        return place && { ...place, maxLines: title.maxLines }
    })
    const rows = found.filter(Boolean)
    rows.forEach(({ row }) => Array.from(row.children).forEach(restore))
    rows.forEach(item => {
        item.cut = readCut(item)
    })
    rows.forEach(({ row, maxLines, cut }) => {
        cut?.hidden.forEach(node => {
            node.style.display = 'none'
            node.dataset.flatTitleHidden = 'true'
        })
        if (cut?.last?.dataset) cut.last.dataset.titleCut = 'true'
        lastCuts.set(row, { maxLines, markup: row.innerHTML })
    })
    return found.map(item => !!item?.cut)
}

const isAsLastCut = title => {
    const row = findRow(title)?.row
    const last = row && lastCuts.get(row)
    return !!last && last.maxLines === title.maxLines && last.markup === row.innerHTML
}

// By root, so a title asked for twice is cut once, with its latest values.
const waiting = new Map()
const cutWaiting = () => {
    if (!waiting.size) return
    const titles = [...waiting.values()]
    waiting.clear()
    clampFlatTitles(titles)
}

/**
 * After a render: cuts the title before the browser paints, together with the other rows of the same
 * commit. A row that rendered without touching its title costs no layout (AT-3457: most renders of a
 * list are like that, and each one used to measure every title again).
 */
export const cutFlatTitleAfterRender = title => {
    if (!title.root || isAsLastCut(title)) return
    waiting.set(title.root, title)
    queueMicrotask(cutWaiting)
}

let frame = null
/**
 * After the title's box or the fonts changed, so the same title may need another cut: in the next
 * frame. These calls come one task per row, a microtask would not collect them.
 */
export const cutFlatTitleInNextFrame = title => {
    if (!title.root) return
    waiting.set(title.root, title)
    if (frame === null) {
        frame = requestAnimationFrame(() => {
            frame = null
            cutWaiting()
        })
    }
}

/**
 * Calls back whenever web fonts have finished loading; returns the unsubscribe function. The words
 * change their width then, and a layout event does not always follow: the title can grow back to
 * exactly the height that was reported last, just before it was cut.
 */
export const subscribeToFontsLoaded = callback => {
    const fonts = typeof document === 'undefined' ? null : document.fonts
    if (!fonts?.addEventListener) return () => {}
    fonts.addEventListener('loadingdone', callback)
    return () => fonts.removeEventListener('loadingdone', callback)
}
