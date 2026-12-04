/**
 * AT-3217 — where a goal header in the task list puts its metadata chips (desktop layout).
 *
 * Beside the title's last line when they fit there; otherwise on a line of their own under the
 * title, inside the header, wrapping right-aligned. The decision has to be made from the chips'
 * width on ONE row: on their own line they wrap to the header width, and that wrapped box would
 * report "they fit beside the title", flip the row back, overflow again, and so on forever.
 */

// A title that ends lower than this (from the header's top) has used its three lines; chips
// beside it would sit on top of the text.
export const GOAL_TITLE_MULTILINE_BOTTOM = 80

// On their own line the chips stay right of the progress box column (GoalProgress: 52px + 8px
// margin), so they never run under the percentage box and line up with the title's column.
export const GOAL_TAGS_OWN_LINE_INSET = 60

const px = value => {
    const number = parseFloat(value)
    return Number.isFinite(number) ? number : 0
}

/**
 * The width `node`'s children need on one row: their border boxes plus horizontal margins.
 * Independent of whether the row currently wraps.
 */
export const measureUnwrappedRowWidth = node => {
    if (!node || !node.children) return 0
    const getStyle = typeof window !== 'undefined' && window.getComputedStyle ? window.getComputedStyle : null
    let width = 0
    for (const child of Array.from(node.children)) {
        const rect = child.getBoundingClientRect ? child.getBoundingClientRect() : null
        if (!rect) continue
        const style = getStyle ? getStyle(child) : null
        width += rect.width + (style ? px(style.marginLeft) + px(style.marginRight) : 0)
    }
    return width
}

/**
 * @param containerPos  the header's client rect
 * @param titleEndPos   the title's end-of-text marker's client rect
 * @param tagsWidth     `measureUnwrappedRowWidth` of the chips container
 */
export const shouldPutGoalTagsOnOwnLine = ({ containerPos, titleEndPos, tagsWidth }) => {
    // No chips at all: nothing to place, and an own line would only add empty space under the title.
    if (!containerPos || !titleEndPos || !(tagsWidth > 0)) return false
    const lastLineWidth = titleEndPos.x - containerPos.x
    return (
        containerPos.width < lastLineWidth + tagsWidth ||
        titleEndPos.bottom - containerPos.top > GOAL_TITLE_MULTILINE_BOTTOM
    )
}
