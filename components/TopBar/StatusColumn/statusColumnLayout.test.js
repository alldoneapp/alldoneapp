import {
    getNativeStatusColumnTop,
    getNativeStatusRowSystemWidth,
    getStatusColumnBottomLimit,
    getStatusColumnButtonSize,
    getStatusColumnCapsuleWidth,
    getStatusColumnHeight,
    getStatusColumnMinTop,
    getStatusColumnRight,
    getStatusColumnTop,
    getStatusRowGeometry,
    getStatusRowMinWidth,
    hasStatusColumn,
    hasStatusRow,
    NATIVE_STATUS_COLUMN_TOP_GLOBAL,
    NATIVE_STATUS_ROW_SYSTEM_WIDTH_GLOBAL,
    resolveStatusColumnLayout,
    STATUS_COLUMN_GOLD_HEIGHT,
    STATUS_COLUMN_MIN_TOP_SHORT_LANDSCAPE,
    STATUS_COLUMN_TOP_LANDSCAPE,
    STATUS_COLUMN_TOP_PORTRAIT,
    STATUS_COLUMN_TOP_SHORT_LANDSCAPE,
    STATUS_ROW_GOLD_WIDTH,
} from './statusColumnLayout'

// The iPhone Duo as measured in the simulator (iOS 27.2): outer display 466x678 with an 84px column,
// inner display 951x669.
const OUTER = { width: 466, height: 678, insetRight: 84, insetBottom: 34 }
const INNER = { width: 951, height: 669 }

describe('statusColumnLayout', () => {
    it('finds a column only where the right inset holds a button with room (not a landscape camera inset)', () => {
        expect(hasStatusColumn(OUTER.insetRight)).toBe(true)
        expect(hasStatusColumn(72)).toBe(true)
        expect(hasStatusColumn(59)).toBe(false)
        expect(hasStatusColumn(0)).toBe(false)
        expect(hasStatusColumn()).toBe(false)
    })

    it('starts below the camera, clock and Wi-Fi ring on the outer display and below the ring on the inner one', () => {
        expect(getStatusColumnTop(OUTER.width, OUTER.height)).toBe(STATUS_COLUMN_TOP_PORTRAIT)
        expect(getStatusColumnTop(INNER.width, INNER.height)).toBe(STATUS_COLUMN_TOP_LANDSCAPE)
    })

    describe('native live occlusion top (iOS 27 Live Activity in the status-bar column)', () => {
        afterEach(() => {
            delete window[NATIVE_STATUS_COLUMN_TOP_GLOBAL]
        })

        it('uses the native shell reading when valid so a Live Activity pushes capsules below the 4G ring', () => {
            window[NATIVE_STATUS_COLUMN_TOP_GLOBAL] = 210
            expect(getNativeStatusColumnTop()).toBe(210)
            expect(getStatusColumnTop(INNER.width, INNER.height)).toBe(210)
            expect(getStatusColumnTop(OUTER.width, OUTER.height)).toBe(210)
        })

        it('ignores invalid or cleared native values and falls back to the static orientation constants', () => {
            for (const invalid of [null, undefined, 0, -10, Number.NaN, '210']) {
                window[NATIVE_STATUS_COLUMN_TOP_GLOBAL] = invalid
                expect(getNativeStatusColumnTop()).toBeNull()
                expect(getStatusColumnTop(INNER.width, INNER.height)).toBe(STATUS_COLUMN_TOP_LANDSCAPE)
                expect(getStatusColumnTop(OUTER.width, OUTER.height)).toBe(STATUS_COLUMN_TOP_PORTRAIT)
            }
        })
    })

    // AT-3322 follow-up: the closed Duo turned 180° in landscape has the empty inset on the left.
    it('finds a left column only where the right inset is none, and keeps the "+" low there', () => {
        const { hasLeftStatusColumn, STATUS_COLUMN_TOP_LEFT_COLUMN } = require('./statusColumnLayout')
        expect(hasLeftStatusColumn({ left: 84, right: 0 })).toBe(true)
        expect(hasLeftStatusColumn({ left: 106, right: 0 })).toBe(true)
        expect(hasLeftStatusColumn({ left: 84, right: 84 })).toBe(false)
        expect(hasLeftStatusColumn({ left: 59, right: 59 })).toBe(false)
        expect(hasLeftStatusColumn({ top: 84 })).toBe(false)
        // Below the camera that sits at the top of that column (~20–56pt) with a 12px gap.
        expect(STATUS_COLUMN_TOP_LEFT_COLUMN).toBe(68)
        expect(getStatusColumnBottomLimit(466, 678, false, 'left')).toBe(466 - 18 - 56 - 12)
        expect(getStatusColumnBottomLimit(466, 678, false, 'right')).toBe(466 - 68 - 56 - 12)
        // Menu + Anna | App, search … ⋯ fit at 40px between them, Gold in the ⋯ panel.
        const groups = [{ buttons: 3 }, { buttons: 4 }, { height: STATUS_COLUMN_GOLD_HEIGHT }]
        expect(
            resolveStatusColumnLayout({
                groups,
                top: STATUS_COLUMN_TOP_LEFT_COLUMN,
                bottomLimit: getStatusColumnBottomLimit(466, 678, false, 'left'),
                collapsibleGold: true,
            })
        ).toEqual({ buttonSize: 40, goldInMore: true, maxHeight: null, top: STATUS_COLUMN_TOP_LEFT_COLUMN })
    })

    it('adds up capsules, their 2px gaps and padding, the 1px border and the 10px between capsules', () => {
        expect(getStatusColumnHeight([{ buttons: 1 }], 44)).toBe(44 + 6)
        expect(getStatusColumnHeight([{ buttons: 3 }], 44)).toBe(3 * 44 + 2 * 2 + 6)
        expect(getStatusColumnHeight([{ buttons: 2 }, { height: 52 }], 40)).toBe(2 * 40 + 2 + 6 + 10 + 52 + 6)
    })

    it('ends a stack gap above the "+" in the column (18px portrait/inner, 68px short landscape above camera cutout)', () => {
        expect(getStatusColumnBottomLimit(OUTER.height, OUTER.width)).toBe(678 - 18 - 56 - 12)
        expect(getStatusColumnBottomLimit(INNER.height, INNER.width)).toBe(669 - 18 - 56 - 12)
        expect(getStatusColumnBottomLimit(466, 678)).toBe(466 - 68 - 56 - 12)
    })

    describe('button size on the outer display', () => {
        const bottomLimit = getStatusColumnBottomLimit(OUTER.height)
        const sizeFor = (navigationButtons, top = STATUS_COLUMN_TOP_PORTRAIT) =>
            getStatusColumnButtonSize({
                groups: [{ buttons: navigationButtons }, { buttons: 4 }, { height: STATUS_COLUMN_GOLD_HEIGHT }],
                top,
                bottomLimit,
            })

        it('keeps the 44px touch target with two navigation buttons, and with three', () => {
            expect(sizeFor(2)).toBe(44)
            expect(sizeFor(3)).toBe(44)
        })

        it('shrinks to 40px when a Live Activity pushes the system glyphs lower', () => {
            expect(sizeFor(3, 212)).toBe(40)
        })

        it('never goes below its smallest size', () => {
            expect(getStatusColumnButtonSize({ groups: [{ buttons: 40 }], top: 0, bottomLimit: 100 })).toBe(32)
        })
    })

    describe('short landscape outer display (678x466, camera cutout at bottom-right)', () => {
        const top = getStatusColumnTop(678, 466)
        const bottomLimit = getStatusColumnBottomLimit(466, 678)

        it('starts higher (104px) right below the signal ring and clears the bottom-right camera cutout', () => {
            expect(top).toBe(STATUS_COLUMN_TOP_SHORT_LANDSCAPE)
            expect(bottomLimit).toBe(466 - 68 - 56 - 12)
        })

        it('folds Gold into the more panel and fits menu, home and notifications at 32px above the lifted "+"', () => {
            const layout = resolveStatusColumnLayout({
                groups: [{ buttons: 2 }, { buttons: 4 }, { height: STATUS_COLUMN_GOLD_HEIGHT }],
                top,
                bottomLimit,
                collapsibleGold: true,
            })
            expect(layout).toEqual({ buttonSize: 32, goldInMore: true, maxHeight: null, top })
            expect(
                top + getStatusColumnHeight([{ buttons: 2 }, { buttons: 4 }], layout.buttonSize)
            ).toBeLessThanOrEqual(bottomLimit)
        })

        // AT-3322: on the device the phone navigation is menu + Anna | App (3) and search to ⋯ (4): 256px
        // at 32px where 104..330 leaves 226. It used to become a clipped scroll box (maxHeight 226),
        // which the iPhone Duo did not draw at all: no navigation in that orientation, only the "+".
        const PHONE_NAVIGATION = [{ buttons: 3 }, { buttons: 4 }, { height: STATUS_COLUMN_GOLD_HEIGHT }]

        it('may start higher than the usual top only there, and only without a native reading', () => {
            expect(getStatusColumnMinTop(678, 466, null)).toBe(STATUS_COLUMN_MIN_TOP_SHORT_LANDSCAPE)
            expect(getStatusColumnMinTop(678, 466, 150)).toBe(150)
            expect(getStatusColumnMinTop(OUTER.width, OUTER.height, null)).toBe(STATUS_COLUMN_TOP_PORTRAIT)
            expect(getStatusColumnMinTop(INNER.width, INNER.height, null)).toBe(STATUS_COLUMN_TOP_LANDSCAPE)
        })

        it('starts the menu, the switch and the notifications higher instead of scrolling them', () => {
            const minTop = getStatusColumnMinTop(678, 466, null)
            const layout = resolveStatusColumnLayout({
                groups: PHONE_NAVIGATION,
                top,
                minTop,
                bottomLimit,
                collapsibleGold: true,
            })
            expect(layout.maxHeight).toBeNull()
            expect(layout.goldInMore).toBe(true)
            expect(layout.buttonSize).toBe(36)
            expect(layout.top).toBeGreaterThanOrEqual(minTop)
            expect(layout.top).toBeLessThan(top)
            // It ends right above the "+": no higher than it has to.
            expect(layout.top + getStatusColumnHeight(PHONE_NAVIGATION.slice(0, -1), layout.buttonSize)).toBe(
                bottomLimit
            )
        })

        it('keeps the usual top where everything fits there (menu and home, 2 buttons)', () => {
            const layout = resolveStatusColumnLayout({
                groups: [{ buttons: 2 }, { buttons: 4 }, { height: STATUS_COLUMN_GOLD_HEIGHT }],
                top,
                minTop: STATUS_COLUMN_MIN_TOP_SHORT_LANDSCAPE,
                bottomLimit,
                collapsibleGold: true,
            })
            expect(layout).toEqual({ buttonSize: 32, goldInMore: true, maxHeight: null, top })
        })

        it('still caps maxHeight where even the higher start is too short (a Live Activity pushes the top)', () => {
            const liveTop = 260
            const layout = resolveStatusColumnLayout({
                groups: PHONE_NAVIGATION,
                top: liveTop,
                minTop: getStatusColumnMinTop(678, 466, liveTop),
                bottomLimit,
                collapsibleGold: true,
            })
            expect(layout).toEqual({ buttonSize: 32, goldInMore: true, maxHeight: bottomLimit - liveTop, top: liveTop })
        })
    })

    it('centres the capsule under the system’s clock and Wi-Fi ring, 48px from the edge', () => {
        expect(getStatusColumnCapsuleWidth(44)).toBe(50)
        expect(getStatusColumnRight(84, 44)).toBe(23)
        expect(getStatusColumnRight(84, 40)).toBe(25)
    })

    // AT-3318: the inner display in portrait (669x951) has the status bar as an 84px strip on top.
    describe('the strip across the top', () => {
        it('is found only where the top inset holds a button with room and no right column exists', () => {
            expect(hasStatusRow({ top: 84, right: 0 })).toBe(true)
            // A plain iPhone's island (59-62) or notch (47) inset, and an iPad's status bar.
            expect(hasStatusRow({ top: 62, right: 0 })).toBe(false)
            expect(hasStatusRow({ top: 47, right: 0 })).toBe(false)
            expect(hasStatusRow({ top: 24, right: 0 })).toBe(false)
            // The right column wins (outer display, inner landscape).
            expect(hasStatusRow({ top: 84, right: 84 })).toBe(false)
            expect(hasStatusRow({ top: 0, right: 84 })).toBe(false)
            expect(hasStatusRow()).toBe(false)
        })

        it('sits on the clock line and stops 12px before the clock', () => {
            // Measured on the device: clock and ring at x 549-642 and y 28-66 of 669x951.
            const row = getStatusRowGeometry({ top: 84, right: 0, left: 0 }, 669)
            expect(row).toEqual({ top: 23, left: 12, right: 132, height: 50, width: 525 })
            // Its middle is the clock's (48px down), and it ends inside the strip.
            expect(row.top + row.height / 2).toBe(48)
            expect(row.top + row.height).toBeLessThanOrEqual(84)
            expect(669 - row.right).toBeLessThanOrEqual(549 - 12)
        })

        // AT-3377: a Live Activity pushes the clock and ring left; the iOS shell reports the width.
        describe('with a native reading of the width the system takes', () => {
            const insets = { top: 84, right: 0, left: 0 }
            const usual = getStatusRowGeometry(insets, 669, 44, null)

            afterEach(() => {
                delete window[NATIVE_STATUS_ROW_SYSTEM_WIDTH_GLOBAL]
            })

            it('does not move the row in the normal state (144 = the glyphs plus the 24 clearance of iOS)', () => {
                expect(getStatusRowGeometry(insets, 669, 44, 144)).toEqual(usual)
            })

            it('ends 12px before the clock a Live Activity pushed to x 474 (IMG_0835)', () => {
                const row = getStatusRowGeometry(insets, 669, 44, 669 - 474 + 24)
                expect(669 - row.right).toBe(474 - 12)
                expect(row).toMatchObject({ top: usual.top, left: usual.left, height: usual.height })
                expect(row.width).toBe(474 - 12 - 12)
            })

            it('never comes closer to the system than usual, and ignores invalid readings', () => {
                for (const value of [80, 0, -5, NaN, Infinity, null, '219']) {
                    expect(getStatusRowGeometry(insets, 669, 44, value)).toEqual(usual)
                }
            })

            it('reads the value the shell publishes', () => {
                expect(getNativeStatusRowSystemWidth()).toBeNull()
                window[NATIVE_STATUS_ROW_SYSTEM_WIDTH_GLOBAL] = 219
                expect(getNativeStatusRowSystemWidth()).toBe(219)
                expect(getStatusRowGeometry(insets, 669).right).toBe(207)
            })

            it('models the room the capsules need', () => {
                const groups = buttons => [
                    { buttons },
                    { buttons: 4 },
                    { height: STATUS_COLUMN_GOLD_HEIGHT, rowWidth: STATUS_ROW_GOLD_WIDTH },
                ]
                // 50 + 188 + 126 and two 10px gaps; the menu button adds 46.
                expect(getStatusRowMinWidth(groups(1))).toBe(384)
                expect(getStatusRowMinWidth(groups(2))).toBe(430)
                expect(getStatusRowGeometry(insets, 669, 44, 219).width).toBeGreaterThanOrEqual(430)
            })
        })
    })
})
