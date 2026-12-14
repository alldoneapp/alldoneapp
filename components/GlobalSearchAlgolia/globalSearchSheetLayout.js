// Global search on a phone is a bottom sheet that rides the keyboard. On a short screen (the iPhone
// Duo's outer display: 678px, of which the keyboard and its accessory bar take about 370) the sheet
// keeps under 300px. The title, two rows of filter chips and the divider then filled it, and no
// result was visible while typing (2026-12-14). With the keyboard up on such a sheet only the input,
// the tabs and the results stay; the scrim, a swipe down and Escape still close it, and the chips
// come back as soon as the keyboard goes.
export const KEYBOARD_TIGHT_SHEET_MAX_HEIGHT = 400
// Below this the sheet only trims its paddings (it fits the chips, but just).
export const COMPACT_SHEET_MAX_HEIGHT = 480

export const getGlobalSearchSheetLayout = ({ isPhone, keyboardInset = 0, sheetMaxHeight }) => {
    const compact = !!isPhone && sheetMaxHeight < COMPACT_SHEET_MAX_HEIGHT
    const keyboardTight = !!isPhone && keyboardInset > 0 && sheetMaxHeight < KEYBOARD_TIGHT_SHEET_MAX_HEIGHT
    return { compact, keyboardTight }
}
