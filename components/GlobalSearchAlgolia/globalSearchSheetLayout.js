// Global search on a phone is a bottom sheet that rides the keyboard. On a short screen (the iPhone
// Duo's outer display: 678px, of which the keyboard and its accessory bar take about 370) the sheet
// keeps under 300px. The title, two rows of filter chips and the divider then filled it, and no
// result was visible while typing (2026-12-14). With the keyboard up on such a sheet the title and
// the divider go and the chips shrink to one horizontally scrolling row (Karsten: the filters, e.g.
// archived, must stay reachable while typing); the scrim, a swipe down and Escape still close it, and
// the full layout comes back as soon as the keyboard goes.
export const KEYBOARD_TIGHT_SHEET_MAX_HEIGHT = 400
// Below this the sheet only trims its paddings (it fits the chips, but just).
export const COMPACT_SHEET_MAX_HEIGHT = 480

// `keyboardVisible` covers a keyboard that shrank the layout viewport itself: the inset is then 0
// (Android, and iOS 27.3 with the shell's `interactive-widget=resizes-content`; see
// utils/virtualKeyboard.js).
export const getGlobalSearchSheetLayout = ({ isPhone, keyboardInset = 0, keyboardVisible = false, sheetMaxHeight }) => {
    const compact = !!isPhone && sheetMaxHeight < COMPACT_SHEET_MAX_HEIGHT
    const keyboardUp = keyboardInset > 0 || !!keyboardVisible
    const keyboardTight = !!isPhone && keyboardUp && sheetMaxHeight < KEYBOARD_TIGHT_SHEET_MAX_HEIGHT
    return { compact, keyboardTight }
}
