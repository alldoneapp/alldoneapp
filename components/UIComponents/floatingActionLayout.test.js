import {
    getFloatingActionPlacement,
    getInsetColumnRight,
    isFloatingActionInInsetColumn,
    FLOATING_ACTION_CLEARANCE,
    FLOATING_ACTION_COLUMN_BOTTOM,
    FLOATING_ACTION_COLUMN_BOTTOM_SHORT_LANDSCAPE,
    FLOATING_ACTION_POPOVER_GAP,
    getInsetColumnFloatingActionBottom,
    FLOATING_ACTION_SIZE,
    FLOATING_ACTION_STACK_GAP,
    FLOATING_ACTION_VIEWPORT_GAP,
    getFloatingActionBottom,
    getLoadingDataBottom,
    LOADING_DATA_CONTAINER_SIZE,
} from './floatingActionLayout'

describe('floating action layout', () => {
    it('keeps the loader centered vertically with the task action', () => {
        const safeAreaBottom = 5

        expect(getFloatingActionBottom(safeAreaBottom)).toBe(29)
        expect(getLoadingDataBottom(safeAreaBottom)).toBe(45)
        expect(FLOATING_ACTION_SIZE).toBe(56)
        expect(LOADING_DATA_CONTAINER_SIZE).toBe(24)
        expect(getLoadingDataBottom(safeAreaBottom) + LOADING_DATA_CONTAINER_SIZE / 2).toBe(
            getFloatingActionBottom(safeAreaBottom) + FLOATING_ACTION_SIZE / 2
        )
    })

    it('reserves explicit viewport and popup gaps around the task action', () => {
        expect(FLOATING_ACTION_VIEWPORT_GAP).toBe(24)
        expect(FLOATING_ACTION_POPOVER_GAP).toBe(12)
    })

    it('reserves a clear vertical stack above the task action', () => {
        expect(FLOATING_ACTION_STACK_GAP).toBe(12)
        expect(FLOATING_ACTION_CLEARANCE).toBe(
            FLOATING_ACTION_VIEWPORT_GAP + FLOATING_ACTION_SIZE + FLOATING_ACTION_STACK_GAP
        )
    })

    // iPhone Duo, 2026-12-11: the outer display's status-bar column (about 84px) holds the action.
    it('moves the task action into a right inset wide enough for it, centred, with a fixed corner bottom gap', () => {
        expect(isFloatingActionInInsetColumn(84)).toBe(true)
        // Fixed to the viewport, because the app tree's scroll containers clip at the inset's edge:
        // 14px from the screen's right edge puts its centre in the middle of the 84px column.
        expect(getFloatingActionPlacement(84)).toEqual({ position: 'fixed', right: 20 })
        expect(FLOATING_ACTION_COLUMN_BOTTOM).toBe(18)
        expect(FLOATING_ACTION_COLUMN_BOTTOM_SHORT_LANDSCAPE).toBe(68)
        expect(getInsetColumnFloatingActionBottom(466, 678)).toBe(18)
        expect(getInsetColumnFloatingActionBottom(951, 669)).toBe(18)
        // Outer display rotated to landscape (678x466): bottom-right camera cutout sits below "+".
        expect(getInsetColumnFloatingActionBottom(678, 466)).toBe(68)
        expect(isFloatingActionInInsetColumn(FLOATING_ACTION_SIZE + 16)).toBe(true)
    })

    // AT-3322 follow-up: the closed Duo turned 180° in landscape has its empty inset on the left;
    // Karsten wants the "+" at the bottom of a rail there.
    it('mirrors the task action into a left inset wide enough for it, with the 18px corner gap', () => {
        const { getInsetColumnSide } = require('./floatingActionLayout')
        expect(getInsetColumnSide({ right: 0, left: 84 })).toBe('left')
        expect(getInsetColumnSide({ right: 106, left: 0 })).toBe('right')
        // A right column wins; a landscape iPhone's camera inset is never a column on either side.
        expect(getInsetColumnSide({ right: 84, left: 84 })).toBe('right')
        expect(getInsetColumnSide({ right: 59, left: 59 })).toBeNull()
        expect(getInsetColumnSide()).toBeNull()
        expect(getFloatingActionPlacement(0, 84)).toEqual({ position: 'fixed', left: 20 })
        expect(getFloatingActionPlacement(0, 106)).toEqual({ position: 'fixed', left: getInsetColumnRight(106, 56) })
        expect(getFloatingActionPlacement(84, 84)).toEqual({ position: 'fixed', right: 20 })
        expect(getFloatingActionPlacement(0, 59)).toEqual({ position: 'absolute', right: FLOATING_ACTION_VIEWPORT_GAP })
        // The camera sits at the top of the left column, so the "+" is not lifted at its bottom.
        expect(getInsetColumnFloatingActionBottom(678, 466, 'left')).toBe(FLOATING_ACTION_COLUMN_BOTTOM)
        expect(getInsetColumnFloatingActionBottom(678, 466, 'right')).toBe(
            FLOATING_ACTION_COLUMN_BOTTOM_SHORT_LANDSCAPE
        )
    })

    it('takes the screen left inset only for a pane hidden behind the chat', () => {
        const { getFloatingActionInsetLeft } = require('./floatingActionLayout')
        expect(getFloatingActionInsetLeft({ paneInsetLeft: 84, screenInsetLeft: 84 })).toBe(84)
        expect(
            getFloatingActionInsetLeft({
                paneInsetLeft: 0,
                screenInsetLeft: 84,
                viewport: { active: true, hidden: true },
            })
        ).toBe(84)
        expect(
            getFloatingActionInsetLeft({
                paneInsetLeft: 0,
                screenInsetLeft: 84,
                viewport: { active: true, hidden: false },
            })
        ).toBe(0)
    })

    it('keeps the task action in place for no inset or a landscape camera inset', () => {
        const inPlace = { position: 'absolute', right: FLOATING_ACTION_VIEWPORT_GAP }
        expect(getFloatingActionPlacement()).toEqual(inPlace)
        expect(getFloatingActionPlacement(0)).toEqual(inPlace)
        expect(getFloatingActionPlacement(59)).toEqual(inPlace)
        expect(isFloatingActionInInsetColumn(FLOATING_ACTION_SIZE + 15)).toBe(false)
    })
})

// iPhone Duo P2 (2026-12-11): beside the chat, Alldone's pane is the app's viewport and has no right
// inset of its own; the measured pane ends 19px (its frame) before the 84px column.
describe('getFloatingActionInsetRight', () => {
    const { getFloatingActionInsetRight } = require('./floatingActionLayout')
    const both = { paneInsetRight: 0, screenInsetRight: 84, windowWidth: 951 }

    it('keeps the inset as it is outside the assistant workspace', () => {
        expect(
            getFloatingActionInsetRight({ paneInsetRight: 84, screenInsetRight: 84, viewport: { active: false } })
        ).toBe(84)
    })

    it("gives the screen's column to a shown pane that reaches it", () => {
        expect(getFloatingActionInsetRight({ ...both, viewport: { active: true, right: 848 } })).toBe(84)
    })

    it("gives the screen's column beside the chat alone, whose pane is hidden", () => {
        expect(getFloatingActionInsetRight({ ...both, viewport: { active: true, right: 848, hidden: true } })).toBe(84)
        expect(
            getFloatingActionInsetRight({
                paneInsetRight: 0,
                screenInsetRight: 0,
                windowWidth: 390,
                viewport: { active: true, right: 390, hidden: true },
            })
        ).toBe(0)
    })

    it('keeps the pane inset for a pane that ends further in', () => {
        expect(getFloatingActionInsetRight({ ...both, viewport: { active: true, right: 600 } })).toBe(0)
    })
})

// iPhone Duo (2026-12-14): the system centres its column 48px from the right edge, 6px left of the 84px
// inset's middle; the "+" and the capsules sit under it, not in the inset's middle.
describe('getInsetColumnRight', () => {
    it('centres a control 48px from the edge in the Duo’s 84px column', () => {
        expect(getInsetColumnRight(84, 56) + 56 / 2).toBe(48)
        expect(getInsetColumnRight(84, 50) + 50 / 2).toBe(48)
    })

    it('keeps the column gap on the left in a narrower column, and never goes right of the middle', () => {
        expect(72 - getInsetColumnRight(72, 56) - 56).toBe(8)
        expect(getInsetColumnRight(72, 56)).toBe(8)
        expect(getInsetColumnRight(60, 56)).toBe(2)
    })
})
