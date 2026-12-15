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

    it('ends a stack gap above the "+" (24px from the bottom, 56px high, 12px gap)', () => {
        expect(getStatusColumnBottomLimit(OUTER.height)).toBe(678 - 24 - 56 - 12)
        expect(getStatusColumnBottomLimit(OUTER.height, 20)).toBe(678 - 44 - 56 - 12)
    })

    describe('button size on the outer display', () => {
        const bottomLimit = getStatusColumnBottomLimit(OUTER.height, OUTER.insetBottom)
        const sizeFor = navigationButtons =>
            getStatusColumnButtonSize({
                groups: [{ buttons: navigationButtons }, { buttons: 4 }, { height: STATUS_COLUMN_GOLD_HEIGHT }],
                top: STATUS_COLUMN_TOP_PORTRAIT,
                bottomLimit,
            })

        it('keeps the 44px touch target with menu and home', () => {
            expect(sizeFor(2)).toBe(44)
        })

        it('shrinks to 40px when the Anna | App switch adds a button, so gold stays clear of the "+"', () => {
            expect(sizeFor(3)).toBe(40)
        })

        it('never goes below its smallest size', () => {
            expect(getStatusColumnButtonSize({ groups: [{ buttons: 40 }], top: 0, bottomLimit: 100 })).toBe(36)
        })
    })

    it('centres the capsule under the system’s clock and Wi-Fi ring, 48px from the edge', () => {
        expect(getStatusColumnCapsuleWidth(44)).toBe(50)
        expect(getStatusColumnRight(84, 44)).toBe(23)
        expect(getStatusColumnRight(84, 40)).toBe(25)
    })
})
