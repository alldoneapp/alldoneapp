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

// Phones (2026-12-14, Karsten, iPhone Duo outer display): the summary chips (milestone date and the
// tag count) always took a row of their own under the title, even beside a short last line such as
// "Co". They now sit at the right of the title's last line when they fit there with this gap to the
// text; otherwise they keep their own row. Absolutely placed, so moving them never re-wraps the
// title and the decision cannot flip back and forth.
export const GOAL_MOBILE_TAGS_GAP = 12
// The chips' distance from the header's right edge (`tagsArea` right: 8).
export const GOAL_TAGS_RIGHT_OFFSET = 8

/**
 * @param containerPos  the header's client rect
 * @param titleEndPos   the title's end-of-text marker's client rect
 * @param tagsWidth     `measureUnwrappedRowWidth` of the collapsed chip row
 */
export const shouldPutMobileGoalTagsBesideTitle = ({ containerPos, titleEndPos, tagsWidth }) => {
    if (!containerPos || !titleEndPos || !(tagsWidth > 0)) return false
    const lastLineWidth = titleEndPos.x - containerPos.x
    return lastLineWidth + GOAL_MOBILE_TAGS_GAP + tagsWidth + GOAL_TAGS_RIGHT_OFFSET <= containerPos.width
}
