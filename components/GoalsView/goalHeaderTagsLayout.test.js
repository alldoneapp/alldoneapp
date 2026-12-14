import {
    GOAL_TAGS_OWN_LINE_INSET,
    GOAL_TITLE_MULTILINE_BOTTOM,
    measureUnwrappedRowWidth,
    shouldPutGoalTagsOnOwnLine,
    shouldPutMobileGoalTagsBesideTitle,
    GOAL_MOBILE_TAGS_GAP,
    GOAL_TAGS_RIGHT_OFFSET,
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

// iPhone Duo outer display, 2026-12-14: "Product Management for Daily Standup & Co" wrapped to two
// lines and its milestone date and tag count took a third line although "Co" left most of the
// second line free.
describe('shouldPutMobileGoalTagsBesideTitle', () => {
    const header = rect(16, 360, 0, 120)

    it('puts the chips beside a short last title line', () => {
        const titleEnd = rect(16 + 40, 0, 70, 24)
        expect(
            shouldPutMobileGoalTagsBesideTitle({ containerPos: header, titleEndPos: titleEnd, tagsWidth: 200 })
        ).toBe(true)
    })

    it('keeps their own row when they would touch the text', () => {
        const titleEnd = rect(16 + 200, 0, 70, 24)
        expect(
            shouldPutMobileGoalTagsBesideTitle({ containerPos: header, titleEndPos: titleEnd, tagsWidth: 200 })
        ).toBe(false)
    })

    it('fits exactly with the gap and the right offset', () => {
        const tagsWidth = 200
        const room = 360 - GOAL_MOBILE_TAGS_GAP - tagsWidth - GOAL_TAGS_RIGHT_OFFSET
        const fits = rect(16 + room, 0, 70, 24)
        const tooFar = rect(16 + room + 1, 0, 70, 24)
        expect(shouldPutMobileGoalTagsBesideTitle({ containerPos: header, titleEndPos: fits, tagsWidth })).toBe(true)
        expect(shouldPutMobileGoalTagsBesideTitle({ containerPos: header, titleEndPos: tooFar, tagsWidth })).toBe(false)
    })

    it('does nothing without chips or measurements', () => {
        const titleEnd = rect(56, 0, 70, 24)
        expect(shouldPutMobileGoalTagsBesideTitle({ containerPos: header, titleEndPos: titleEnd, tagsWidth: 0 })).toBe(
            false
        )
        expect(shouldPutMobileGoalTagsBesideTitle({ containerPos: null, titleEndPos: titleEnd, tagsWidth: 100 })).toBe(
            false
        )
        expect(shouldPutMobileGoalTagsBesideTitle({ containerPos: header, titleEndPos: null, tagsWidth: 100 })).toBe(
            false
        )
    })
})
