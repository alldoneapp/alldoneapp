import {
    GOAL_TAGS_OWN_LINE_INSET,
    GOAL_TITLE_MULTILINE_BOTTOM,
    measureUnwrappedRowWidth,
    shouldPutGoalTagsOnOwnLine,
} from './goalHeaderTagsLayout'

/**
 * AT-3217 — at narrow widths the goal header's chips ran past the header's LEFT border: they sat
 * on one absolutely positioned, right-anchored row that could not wrap. They now take a wrapping
 * line of their own inside the header, and the decision "beside the title or own line" has to be
 * made from their ONE-ROW width, or a wrapped row would flip the decision back on every layout.
 */

const rect = (x, width, top = 0, height = 24) => ({ x, left: x, width, right: x + width, top, bottom: top + height })

const child = (width, marginLeft = 0, marginRight = 0) => ({
    getBoundingClientRect: () => rect(0, width),
    style: { marginLeft: `${marginLeft}px`, marginRight: `${marginRight}px` },
})

describe('measureUnwrappedRowWidth', () => {
    const realGetComputedStyle = window.getComputedStyle
    beforeEach(() => {
        window.getComputedStyle = node => node.style
    })
    afterEach(() => {
        window.getComputedStyle = realGetComputedStyle
    })

    it('adds every chip and its horizontal margins, the width the chips need on one row', () => {
        const node = { children: [child(0), child(54, 8), child(88, 8), child(24, 8)] }
        expect(measureUnwrappedRowWidth(node)).toBe(0 + 62 + 96 + 32)
    })

    it('does not depend on how the chips are currently wrapped', () => {
        // Same chips, wrapped onto two lines: their own widths and margins do not change.
        const oneRow = { children: [child(120, 8), child(120, 8), child(120, 8)] }
        const twoRows = {
            children: oneRow.children.map((c, i) => ({
                ...c,
                getBoundingClientRect: () => rect(i === 2 ? 300 : i * 128, 120, i === 2 ? 32 : 0),
            })),
        }
        expect(measureUnwrappedRowWidth(twoRows)).toBe(measureUnwrappedRowWidth(oneRow))
    })

    it('answers 0 without a node', () => {
        expect(measureUnwrappedRowWidth(null)).toBe(0)
    })
})

describe('shouldPutGoalTagsOnOwnLine', () => {
    const header = rect(100, 448, 50, 40)

    it('keeps chips beside a short title when they fit', () => {
        expect(
            shouldPutGoalTagsOnOwnLine({ containerPos: header, titleEndPos: rect(200, 0, 60), tagsWidth: 300 })
        ).toBe(false)
    })

    it('moves them to their own line when title end + chips exceed the header', () => {
        expect(
            shouldPutGoalTagsOnOwnLine({ containerPos: header, titleEndPos: rect(300, 0, 60), tagsWidth: 300 })
        ).toBe(true)
    })

    it('moves them to their own line under a title that used its three lines', () => {
        const titleEndPos = rect(150, 0, 50 + GOAL_TITLE_MULTILINE_BOTTOM - 10)
        expect(shouldPutGoalTagsOnOwnLine({ containerPos: header, titleEndPos, tagsWidth: 10 })).toBe(true)
    })

    it('adds no empty chip line under a long title that has no chips', () => {
        const titleEndPos = rect(150, 0, 50 + GOAL_TITLE_MULTILINE_BOTTOM + 10)
        expect(shouldPutGoalTagsOnOwnLine({ containerPos: header, titleEndPos, tagsWidth: 0 })).toBe(false)
    })

    it('stays put when the layout is not measurable yet', () => {
        expect(shouldPutGoalTagsOnOwnLine({ containerPos: header, titleEndPos: undefined, tagsWidth: 300 })).toBe(false)
        expect(shouldPutGoalTagsOnOwnLine({ containerPos: undefined, titleEndPos: rect(0, 0), tagsWidth: 300 })).toBe(
            false
        )
    })

    it('keeps the own-line chips right of the 52px progress box and its 8px margin', () => {
        expect(GOAL_TAGS_OWN_LINE_INSET).toBe(60)
    })
})
