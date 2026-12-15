import {
    getNativeStatusColumnTop,
    getStatusColumnBottomLimit,
    getStatusColumnButtonSize,
    getStatusColumnCapsuleWidth,
    getStatusColumnHeight,
    getStatusColumnRight,
    getStatusColumnTop,
    hasStatusColumn,
    NATIVE_STATUS_COLUMN_TOP_GLOBAL,
    resolveStatusColumnLayout,
    STATUS_COLUMN_GOLD_HEIGHT,
    STATUS_COLUMN_TOP_LANDSCAPE,
    STATUS_COLUMN_TOP_PORTRAIT,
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

    it('adds up capsules, their 2px gaps and padding, the 1px border and the 10px between capsules', () => {
        expect(getStatusColumnHeight([{ buttons: 1 }], 44)).toBe(44 + 6)
        expect(getStatusColumnHeight([{ buttons: 3 }], 44)).toBe(3 * 44 + 2 * 2 + 6)
        expect(getStatusColumnHeight([{ buttons: 2 }, { height: 52 }], 40)).toBe(2 * 40 + 2 + 6 + 10 + 52 + 6)
    })

    it('ends a stack gap above the "+" in the column (18px from the bottom, 56px high, 12px gap)', () => {
        expect(getStatusColumnBottomLimit(OUTER.height)).toBe(678 - 18 - 56 - 12)
        expect(getStatusColumnBottomLimit(OUTER.height, 34)).toBe(678 - 18 - 56 - 12)
    })

    describe('button size on the outer display', () => {
        const bottomLimit = getStatusColumnBottomLimit(OUTER.height)
        const sizeFor = (navigationButtons, top = STATUS_COLUMN_TOP_PORTRAIT) =>
            getStatusColumnButtonSize({
                groups: [{ buttons: navigationButtons }, { buttons: 4 }, { height: STATUS_COLUMN_GOLD_HEIGHT }],
                top,
                bottomLimit,
            })

        it('keeps the 44px touch target with menu and home, and with the Anna | App switch', () => {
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

    describe('short landscape outer display (678x466)', () => {
        const bottomLimit = getStatusColumnBottomLimit(466)

        it('folds Gold into the more panel so the navigation and notification capsules stay clear of the "+"', () => {
            const layout = resolveStatusColumnLayout({
                groups: [{ buttons: 2 }, { buttons: 4 }, { height: STATUS_COLUMN_GOLD_HEIGHT }],
                top: STATUS_COLUMN_TOP_LANDSCAPE,
                bottomLimit,
                collapsibleGold: true,
            })
            expect(layout).toEqual({ buttonSize: 36, goldInMore: true, maxHeight: null })
            expect(
                STATUS_COLUMN_TOP_LANDSCAPE + getStatusColumnHeight([{ buttons: 2 }, { buttons: 4 }], layout.buttonSize)
            ).toBeLessThanOrEqual(bottomLimit)
        })

        it('fits the 3-button Anna | App switch in landscape at 32px without overlapping the "+"', () => {
            const layout = resolveStatusColumnLayout({
                groups: [{ buttons: 3 }, { buttons: 4 }, { height: STATUS_COLUMN_GOLD_HEIGHT }],
                top: STATUS_COLUMN_TOP_LANDSCAPE,
                bottomLimit,
                collapsibleGold: true,
            })
            expect(layout).toEqual({ buttonSize: 32, goldInMore: true, maxHeight: null })
            expect(
                STATUS_COLUMN_TOP_LANDSCAPE + getStatusColumnHeight([{ buttons: 3 }, { buttons: 4 }], layout.buttonSize)
            ).toBeLessThanOrEqual(bottomLimit)
        })

        it('caps maxHeight when a Live Activity also runs in landscape so capsules scroll above the "+"', () => {
            const layout = resolveStatusColumnLayout({
                groups: [{ buttons: 2 }, { buttons: 4 }, { height: STATUS_COLUMN_GOLD_HEIGHT }],
                top: 200,
                bottomLimit,
                collapsibleGold: true,
            })
            expect(layout).toEqual({ buttonSize: 32, goldInMore: true, maxHeight: bottomLimit - 200 })
        })
    })

    it('centres the capsule under the system’s clock and Wi-Fi ring, 48px from the edge', () => {
        expect(getStatusColumnCapsuleWidth(44)).toBe(50)
        expect(getStatusColumnRight(84, 44)).toBe(23)
        expect(getStatusColumnRight(84, 40)).toBe(25)
    })
})
