import { getGlobalSearchSheetLayout } from './globalSearchSheetLayout'

describe('getGlobalSearchSheetLayout', () => {
    it('tightens the layout (no title, one row of chips) while the keyboard is up on a short sheet (Duo outer display)', () => {
        // Measured: 678 high, keyboard and accessory bar 372, maxHeight 274.
        expect(getGlobalSearchSheetLayout({ isPhone: true, keyboardInset: 372, sheetMaxHeight: 274 })).toEqual({
            compact: true,
            keyboardTight: true,
        })
    })

    it('also hides them when the keyboard shrank the layout itself (iOS 27.3 iPhone Duo)', () => {
        // The web view becomes 306 high, so the inset reads 0 while the keyboard is up.
        expect(
            getGlobalSearchSheetLayout({ isPhone: true, keyboardInset: 0, keyboardVisible: true, sheetMaxHeight: 290 })
        ).toEqual({
            compact: true,
            keyboardTight: true,
        })
    })

    it('keeps everything once the keyboard is down', () => {
        expect(getGlobalSearchSheetLayout({ isPhone: true, keyboardInset: 0, sheetMaxHeight: 612 })).toEqual({
            compact: false,
            keyboardTight: false,
        })
    })

    it('keeps the chips on a tall phone with the keyboard up', () => {
        // iPhone Pro Max: 932 high, keyboard about 336.
        expect(getGlobalSearchSheetLayout({ isPhone: true, keyboardInset: 336, sheetMaxHeight: 474 })).toEqual({
            compact: true,
            keyboardTight: false,
        })
    })

    it('never applies to the centred card on wider screens', () => {
        expect(getGlobalSearchSheetLayout({ isPhone: false, keyboardInset: 372, sheetMaxHeight: 274 })).toEqual({
            compact: false,
            keyboardTight: false,
        })
    })
})
