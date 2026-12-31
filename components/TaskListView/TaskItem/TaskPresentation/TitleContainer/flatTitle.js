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

/**
 * AT-3448: cuts a task title in the flat list after `maxLines` lines and ends it in "…"
 * (`data-title-cut`, popupTitle.css).
 *
 * A title is not one text but a wrapping row of words, links, mentions and chips (SocialText), so
 * CSS line clamping does not apply. Lines are read from where the items really are, not from a line
 * height, because a chip can make its line a little taller.
 *
 * `root` is the title's own container: the comment popup shows the same task with the same element
 * id. Every run first undoes the previous one, so it always measures the whole title and gives the
 * same answer again. Web only; returns whether the title was cut.
 */
export const clampFlatTitle = ({ root, elementId, maxLines }) => {
    if (typeof document === 'undefined' || !elementId || !root?.querySelectorAll) return false
    const marker = Array.from(root.querySelectorAll('[id]')).find(node => node.id === elementId)
    const row = marker?.parentElement
    if (!row?.getBoundingClientRect || !row.children) return false

    const items = Array.from(row.children)
    items.forEach(restore)

    const rowRight = row.getBoundingClientRect().right
    const drawn = []
    let line = 0
    let lineCenter = null
    for (const node of items) {
        if (node === marker) break
        const rect = node.getBoundingClientRect?.()
        if (!isDrawn(rect)) continue
        const center = (rect.top + rect.bottom) / 2
        if (lineCenter !== null && center - lineCenter > SAME_LINE_TOLERANCE) line++
        lineCenter = center
        drawn.push({ node, line, right: rect.right })
    }
    if (line < maxLines) return false

    const lastLine = maxLines - 1
    const kept = drawn.filter(
        (item, index) =>
            item.line < lastLine ||
            (item.line === lastLine &&
                // A single long word or link can fill the line; it stays, it is all there is.
                (item.right <= rowRight - FLAT_TITLE_ELLIPSIS_WIDTH || drawn[index - 1]?.line !== lastLine))
    )
    const keptNodes = new Set(kept.map(item => item.node))
    drawn.forEach(({ node }) => {
        if (keptNodes.has(node)) return
        node.style.display = 'none'
        node.dataset.flatTitleHidden = 'true'
    })
    const last = kept[kept.length - 1]
    if (last?.node.dataset) last.node.dataset.titleCut = 'true'
    return true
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
