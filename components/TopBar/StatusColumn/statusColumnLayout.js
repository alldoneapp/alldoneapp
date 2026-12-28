import {
    FLOATING_ACTION_SIZE,
    FLOATING_ACTION_STACK_GAP,
    getInsetColumnFloatingActionBottom,
    getInsetColumnRight,
    getInsetColumnSide,
    isFloatingActionInInsetColumn,
    isShortLandscapeStatusColumn,
} from '../../UIComponents/floatingActionLayout'

// iPhone Duo (2026-12-14): the status bar takes a column down the right edge of both displays, empty
// below its clock and Wi-Fi ring. Apple's own apps put their bar buttons there as floating glass
// buttons (Settings: the back button right below the Wi-Fi ring, search at the bottom; Safari: back
// and reader on top, a capsule with new tab and tabs at the bottom) and leave the rest of the screen
// to the content, without a navigation bar. Alldone does the same: where the right inset holds a
// button with room to spare (the column that also holds the "+", isFloatingActionInInsetColumn), the
// top bar's buttons float there and the bar itself goes.

// The buttons' size: the largest that lets every capsule fit between the top of the column and the
// "+" below it. 44 is the touch target Apple asks for; 40, 36 and 32 kick in on shorter heights
// (e.g. outer display in landscape 678x466, or when a Live Activity pushes the system glyphs lower).
export const STATUS_COLUMN_BUTTON_SIZES = [44, 40, 36, 32]
export const STATUS_COLUMN_BUTTON_SIZE = STATUS_COLUMN_BUTTON_SIZES[0]
// Keep Gold as its own capsule whenever all capsules fit at >= 36px; on shorter screens (outer
// display in landscape) Gold folds into the "⋯" glass panel so the capsules stay clear of the "+".
export const STATUS_COLUMN_GOLD_MIN_BUTTON_SIZE = 36
// Inside a glass capsule: 2px around the buttons and between them, inside a 1px border.
export const STATUS_COLUMN_CAPSULE_PADDING = 2
export const STATUS_COLUMN_CAPSULE_BORDER = 1
export const STATUS_COLUMN_BUTTON_GAP = 2
export const STATUS_COLUMN_GROUP_GAP = 10
// Gold: the coin over its amount (GoldArea `vertical`), whatever the button size.
export const STATUS_COLUMN_GOLD_HEIGHT = 52

// Where the buttons start: below what the system draws at the top of the column. Measured in the
// iPhone Duo simulator (iOS 27.2). The outer display (portrait, 466x678) has the front camera, the
// clock and the Wi-Fi ring there and ends them at 150px (Settings puts its back button at 174; 168
// is a little below that). The inner display (landscape, 951x669) has only the
// clock and the ring, which end at 98. When a Live Activity runs in the column, iOS pushes the clock
// and ring ~95px lower; the native iOS shell (StatusColumnInsetObserver.swift) publishes the live
// occlusion bottom on window[NATIVE_STATUS_COLUMN_TOP_GLOBAL] and announces changes via
// STATUS_COLUMN_TOP_CHANGE_EVENT. Safari, the PWA and older shells fall back to the constants below.
export const STATUS_COLUMN_TOP_PORTRAIT = 168
export const STATUS_COLUMN_TOP_LANDSCAPE = 120
// Outer display rotated to landscape (678x466): the clock and signal ring still end around 98pt at
// the top while the camera cutout occupies the bottom-right corner, so start the capsules right
// below the ring to keep the whole column clear of the camera cutout.
export const STATUS_COLUMN_TOP_SHORT_LANDSCAPE = 104
// AT-3322 (2026-12-18): how high the capsules may move when they do not fit below 104 there. On the
// device iOS draws no clock, ring or camera at the top of that column (Karsten's screenshot of the
// outer display in landscape with the column on the right: the column is empty down to the "+"), and
// the phone navigation's menu, view switch (two buttons; one Home button since AT-3356), search, chats,
// updates and ⋯ needed 256px at 32px where 104..330 leaves 226. The overflow made the column a clipped
// scroll box, which the device did not draw at all: no navigation in that orientation, only the "+".
// 24 keeps the capsule clear of the display's rounded corner.
export const STATUS_COLUMN_MIN_TOP_SHORT_LANDSCAPE = 24
// AT-3322 follow-up (2026-12-18): the closed Duo turned 180° from that landscape has the same empty
// inset on the LEFT (Karsten's screenshot 9B1EBA2E: an 84px blank gutter, the navigation in a top row).
// Karsten chose a rail there too, with the "+" at its bottom. iOS draws no clock or ring in landscape
// (none in any of the landscape screenshots); the front camera, which sits in the bottom-right corner
// with the column on the right (FLOATING_ACTION_COLUMN_BOTTOM_SHORT_LANDSCAPE), is in the top-left
// corner after the turn, ~20–56pt from the top edge. The capsules start below it with the same 12px
// clearance the "+" keeps on the right. Inferred from the device's geometry, not measured on it.
export const STATUS_COLUMN_TOP_LEFT_COLUMN = 68
export const NATIVE_STATUS_COLUMN_TOP_GLOBAL = '__alldoneStatusColumnTop'
export const STATUS_COLUMN_TOP_CHANGE_EVENT = 'alldone:status-column-top-change'
// The same reading for the strip across the top (AT-3377, see STATUS_ROW_SYSTEM_WIDTH). Announced by
// the same event.
export const NATIVE_STATUS_ROW_SYSTEM_WIDTH_GLOBAL = '__alldoneStatusRowSystemWidth'

export const hasStatusColumn = (safeAreaRight = 0) => isFloatingActionInInsetColumn(safeAreaRight)

// The column on the left (see STATUS_COLUMN_TOP_LEFT_COLUMN): only where the right inset is no column.
export const hasLeftStatusColumn = (insets = {}) => getInsetColumnSide(insets) === 'left'

const isValidNativeTop = value => typeof value === 'number' && Number.isFinite(value) && value > 0

const readNativeValue = name => {
    if (typeof window === 'undefined') return null
    const value = window[name]
    return isValidNativeTop(value) ? value : null
}

export const getNativeStatusColumnTop = () => readNativeValue(NATIVE_STATUS_COLUMN_TOP_GLOBAL)
export const getNativeStatusRowSystemWidth = () => readNativeValue(NATIVE_STATUS_ROW_SYSTEM_WIDTH_GLOBAL)

export const getStatusColumnTop = (windowWidth, windowHeight, nativeTop = getNativeStatusColumnTop()) =>
    isValidNativeTop(nativeTop)
        ? nativeTop
        : windowHeight > windowWidth
          ? STATUS_COLUMN_TOP_PORTRAIT
          : isShortLandscapeStatusColumn(windowWidth, windowHeight)
            ? STATUS_COLUMN_TOP_SHORT_LANDSCAPE
            : STATUS_COLUMN_TOP_LANDSCAPE

// The highest the capsules may start when they do not fit below `getStatusColumnTop`: only on the
// outer display in landscape, and only without a native reading (a Live Activity's pill, or the
// system glyphs, sit there then). Everywhere else the capsules never move above their usual top.
export const getStatusColumnMinTop = (windowWidth, windowHeight, nativeTop = getNativeStatusColumnTop()) => {
    const top = getStatusColumnTop(windowWidth, windowHeight, nativeTop)
    if (isValidNativeTop(nativeTop) || !isShortLandscapeStatusColumn(windowWidth, windowHeight)) return top
    return Math.min(top, STATUS_COLUMN_MIN_TOP_SHORT_LANDSCAPE)
}

const CAPSULE_CHROME = 2 * (STATUS_COLUMN_CAPSULE_PADDING + STATUS_COLUMN_CAPSULE_BORDER)

export const getStatusColumnCapsuleWidth = buttonSize => buttonSize + CAPSULE_CHROME

// `groups`: one entry per capsule, either `{ buttons: n }` or `{ height }` for a capsule of its own size.
export const getStatusColumnHeight = (groups, buttonSize) =>
    groups.reduce((total, group, index) => {
        const content =
            group.height ?? group.buttons * buttonSize + Math.max(0, group.buttons - 1) * STATUS_COLUMN_BUTTON_GAP
        return total + content + CAPSULE_CHROME + (index > 0 ? STATUS_COLUMN_GROUP_GAP : 0)
    }, 0)

export const STATUS_COLUMN_PRIMARY_SIZE = getStatusColumnCapsuleWidth(STATUS_COLUMN_BUTTON_SIZE)

// The keyboard hides the floating "+" and covers the bottom corner. Reserving
// its space on a shortened 951×391 inner display also applied the outer display's
// landscape camera clearance, cutting 124px off the column while typing.
export const getStatusColumnBottomLimit = (visibleHeight, windowWidth = 0, keyboardVisible = false, side = 'right') => {
    const reserved = keyboardVisible
        ? 0
        : getInsetColumnFloatingActionBottom(windowWidth, visibleHeight, side) + FLOATING_ACTION_SIZE
    return visibleHeight - reserved - FLOATING_ACTION_STACK_GAP
}

export const getStatusColumnButtonSize = ({ groups, top, bottomLimit }) =>
    STATUS_COLUMN_BUTTON_SIZES.find(size => top + getStatusColumnHeight(groups, size) <= bottomLimit) ??
    STATUS_COLUMN_BUTTON_SIZES[STATUS_COLUMN_BUTTON_SIZES.length - 1]

// Every capsule at the largest size that fits between `start` and `bottomLimit` (Gold folded into the
// ⋯ panel first where allowed), or null where nothing fits without scrolling.
const fitStatusColumn = (groups, start, bottomLimit, collapsibleGold) => {
    const available = Math.max(0, bottomLimit - start)
    const fullSizes = collapsibleGold
        ? STATUS_COLUMN_BUTTON_SIZES.filter(size => size >= STATUS_COLUMN_GOLD_MIN_BUTTON_SIZE)
        : STATUS_COLUMN_BUTTON_SIZES
    const fullMatch = fullSizes.find(size => getStatusColumnHeight(groups, size) <= available)
    if (fullMatch !== undefined) return { buttonSize: fullMatch, goldInMore: false, shown: groups }
    if (collapsibleGold && groups.length > 1) {
        const trimmed = groups.slice(0, -1)
        const trimmedMatch = STATUS_COLUMN_BUTTON_SIZES.find(size => getStatusColumnHeight(trimmed, size) <= available)
        if (trimmedMatch !== undefined) return { buttonSize: trimmedMatch, goldInMore: true, shown: trimmed }
    }
    return null
}

// `top` is where the capsules usually start; `minTop` (getStatusColumnMinTop) how high they may move
// when they do not fit below it. They then end right above the "+" and start no higher than needed.
// Only where even that fails does the bar scroll (`maxHeight`); a top bar treats that as "no column"
// (useStatusColumn `rowIfClipped`), because a clipped scroll box hid all of its buttons (AT-3322).
export const resolveStatusColumnLayout = ({ groups = [], top, bottomLimit, collapsibleGold = false, minTop = top }) => {
    const fit = fitStatusColumn(groups, top, bottomLimit, collapsibleGold)
    if (fit) return { buttonSize: fit.buttonSize, goldInMore: fit.goldInMore, maxHeight: null, top }
    if (minTop < top) {
        const lifted = fitStatusColumn(groups, minTop, bottomLimit, collapsibleGold)
        if (lifted) {
            const height = getStatusColumnHeight(lifted.shown, lifted.buttonSize)
            return {
                buttonSize: lifted.buttonSize,
                goldInMore: lifted.goldInMore,
                maxHeight: null,
                top: Math.max(minTop, Math.min(top, bottomLimit - height)),
            }
        }
    }
    const available = Math.max(0, bottomLimit - top)
    const smallest = STATUS_COLUMN_BUTTON_SIZES[STATUS_COLUMN_BUTTON_SIZES.length - 1]
    if (collapsibleGold && groups.length > 1) {
        return { buttonSize: smallest, goldInMore: true, maxHeight: available, top }
    }
    return {
        buttonSize: smallest,
        goldInMore: false,
        maxHeight: getStatusColumnHeight(groups, smallest) > available ? available : null,
        top,
    }
}

// The capsules sit in the column, which is the right inset itself (or, mirrored, the left one: the
// same value is then the distance from the left edge), centred under the system's clock
// and Wi-Fi ring like the "+" (getInsetColumnRight): <body> pads the app tree by the inset, so the bar
// is fixed to the viewport (like the "+" in getFloatingActionPlacement).
export const getStatusColumnRight = (safeAreaRight, buttonSize = STATUS_COLUMN_BUTTON_SIZE) =>
    getInsetColumnRight(safeAreaRight, getStatusColumnCapsuleWidth(buttonSize))

// iPhone Duo, inner display in portrait (669x951, AT-3318, 2026-12-18; Karsten: "nicht oben die ganze
// graue Leiste mit der Zeit nutzen, sondern diese Leiste genauso wie die Seitenleiste"): turned
// upright, the status bar is not a column on the right but a strip of the same 84px across the top,
// empty left of the clock and the 5G/Wi-Fi ring. The top bar's buttons float there in one row, as they
// do in the column, and the bar's own row goes. Measured on the device's screenshot: the clock and
// ring take x 549-642 (120px from the right edge) and y 28-66, centred 48px from the top, the same
// 6px past the inset's middle as in the column. No iPhone's notch or island inset (47-62px) holds a
// button with this margin, so a plain phone keeps its bar. A right column wins where both exist.
export const STATUS_ROW_SYSTEM_WIDTH = 120
export const STATUS_ROW_SYSTEM_GAP = 12
export const STATUS_ROW_EDGE_GAP = 12
// AT-3377 (2026-12-27): a Live Activity (Karsten's Wolt delivery, IMG_0835) puts its pill right of the
// clock and ring and pushes both left: the clock then starts at x 474, 195px from the right edge, and
// covered the bell and the ⋯. The safe-area insets do not change. The iOS shell measures the width the
// system takes (StatusColumnInsetObserver.swift) and includes iOS's own clearance: 144 without a Live
// Activity, the 120 above plus 24. Taking those 24 off leaves the glyphs' width, so the row stays where
// it was in the normal state. Without a reading (Safari, the PWA, older shells) the 120 stands, as
// decided with Karsten: no extra room on a guess.
export const STATUS_ROW_NATIVE_CLEARANCE = 24
// Gold beside its coin in the row, up to a seven-digit amount.
export const STATUS_ROW_GOLD_WIDTH = 120

export const hasStatusRow = (insets = {}) => !hasStatusColumn(insets.right) && isFloatingActionInInsetColumn(insets.top)

// Where the row sits: across the top inset, centred on the clock's line (getInsetColumnRight measures
// from the near edge, here the top), from the left edge to just before the clock. Fixed to the
// viewport like the column: <body> pads the app tree by the top inset.
// `nativeSystemWidth` is measured from the screen's right edge, so it already holds the right inset. It
// only ever moves the row further left: a reading below the usual width never lets it under the clock.
export const getStatusRowGeometry = (
    insets,
    windowWidth,
    buttonSize = STATUS_COLUMN_BUTTON_SIZE,
    nativeSystemWidth = getNativeStatusRowSystemWidth()
) => {
    const height = getStatusColumnCapsuleWidth(buttonSize)
    const left = (insets.left || 0) + STATUS_ROW_EDGE_GAP
    const usual = (insets.right || 0) + STATUS_ROW_SYSTEM_WIDTH
    const system = isValidNativeTop(nativeSystemWidth)
        ? Math.max(usual, nativeSystemWidth - STATUS_ROW_NATIVE_CLEARANCE)
        : usual
    const right = system + STATUS_ROW_SYSTEM_GAP
    return {
        top: getInsetColumnRight(insets.top, height),
        left,
        right,
        height,
        width: Math.max(0, windowWidth - left - right),
    }
}

// The room the row's capsules need side by side. `groups` as for the column; a capsule that is no row
// of buttons gives its `rowWidth`.
export const getStatusRowMinWidth = (groups, buttonSize = STATUS_COLUMN_BUTTON_SIZE) =>
    groups.reduce((total, group, index) => {
        const content =
            group.rowWidth ??
            (group.buttons || 0) * buttonSize + Math.max(0, (group.buttons || 0) - 1) * STATUS_COLUMN_BUTTON_GAP
        return total + content + CAPSULE_CHROME + (index > 0 ? STATUS_COLUMN_GROUP_GAP : 0)
    }, 0)
