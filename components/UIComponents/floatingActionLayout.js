// Shared geometry for controls that sit on the bottom edge of the viewport.
// Keeping the task action and the global loader on the same baseline prevents
// them from colliding while preserving a single, predictable floating layer.
export const FLOATING_ACTION_SIZE = 56
export const FLOATING_ACTION_VIEWPORT_GAP = 24
export const FLOATING_ACTION_POPOVER_GAP = 12
export const FLOATING_ACTION_STACK_GAP = 12
export const FLOATING_ACTION_CLEARANCE = FLOATING_ACTION_VIEWPORT_GAP + FLOATING_ACTION_SIZE + FLOATING_ACTION_STACK_GAP
export const LOADING_DATA_CONTAINER_SIZE = 24

export const getFloatingActionBottom = safeAreaBottom => FLOATING_ACTION_VIEWPORT_GAP + safeAreaBottom

// The smallest margin left on each side of the task action when it sits in a side inset of its own.
export const FLOATING_ACTION_COLUMN_GAP = 8

// iPhone Duo (2026-12-15): in the right status-bar column the home indicator sits centred under the
// content, not in the column — only the display's rounded corner lies below the "+". Adding
// FLOATING_ACTION_VIEWPORT_GAP (24) on top of the 34px bottom safe area left a 48–58px gap under
// the "+" (and varied by 10px between Anna and App via workspace insets). A fixed 18px bottom gap
// sits concentrically in the corner on portrait outer and landscape inner displays and gives the
// capsules above ~30–40px more room.
// When the outer display is rotated to landscape (678x466) with the column on the right, however,
// the physical front camera cutout sits in the bottom-right corner (~20–56pt from the bottom edge)
// and overlaps an 18px "+". Lift the "+" to 68px there so it clears the camera cutout cleanly.
export const FLOATING_ACTION_COLUMN_BOTTOM = 18
export const FLOATING_ACTION_COLUMN_BOTTOM_SHORT_LANDSCAPE = 68
export const FLOATING_ACTION_COLUMN_SHORT_LANDSCAPE_MAX_HEIGHT = 500

export const isShortLandscapeStatusColumn = (windowWidth = 0, windowHeight = 0) =>
    windowWidth > windowHeight && windowHeight > 0 && windowHeight <= FLOATING_ACTION_COLUMN_SHORT_LANDSCAPE_MAX_HEIGHT

// `side` (AT-3322 follow-up): the closed Duo turned 180° from that landscape has the column on the
// LEFT (getInsetColumnSide). The camera then sits in the column's top-left corner instead, and the
// bottom of the column holds only the display's rounded corner, so the "+" keeps the 18px gap there.
export const getInsetColumnFloatingActionBottom = (windowWidth = 0, windowHeight = 0, side = 'right') =>
    side !== 'left' && isShortLandscapeStatusColumn(windowWidth, windowHeight)
        ? FLOATING_ACTION_COLUMN_BOTTOM_SHORT_LANDSCAPE
        : FLOATING_ACTION_COLUMN_BOTTOM

// iPhone Duo (2026-12-11): the status bar takes a column at the right edge of the outer display, empty
// below the clock. Where the right inset holds the task action with that margin, the action sits in
// it, centred, and leaves the whole width to the content. A landscape iPhone's camera inset (47–59px)
// is narrower and keeps the action where it was.
export const isFloatingActionInInsetColumn = (safeAreaRight = 0) =>
    safeAreaRight >= FLOATING_ACTION_SIZE + 2 * FLOATING_ACTION_COLUMN_GAP

// AT-3322 follow-up (2026-12-18): the closed iPhone Duo in landscape has the status-bar column on the
// right in one direction and, turned 180°, the same empty inset on the LEFT (Karsten's screenshot
// 9B1EBA2E: an 84px blank gutter on the left, the navigation in a top row). Karsten: the navigation
// belongs in a rail in that left gutter too, with the "+" at its bottom. A right column wins where both
// sides qualify; a landscape iPhone's camera inset (47–62px) is never wide enough on either side.
export const getInsetColumnSide = ({ right = 0, left = 0 } = {}) =>
    isFloatingActionInInsetColumn(right) ? 'right' : isFloatingActionInInsetColumn(left) ? 'left' : null

// iPhone Duo P2 (2026-12-11): beside the chat, Anna's workspace publishes Alldone's pane as the app's
// viewport and takes the right inset off Alldone's insets (getWorkspaceInsets), so in Both the task
// action never saw the inner display's status-bar column. The column is still the action's while
// Alldone's pane is shown and only its frame separates it from the column (10px margin, 1px bezel,
// 8px gutter: 19px, measured on the Duo). Beside the chat alone (a hidden pane) the column is the
// screen's too, so the action shows there as well; without a column it stays hidden with the pane.
export const PANE_FRAME_SLACK = 24

export const getFloatingActionInsetRight = ({ paneInsetRight = 0, screenInsetRight = 0, viewport, windowWidth }) => {
    if (!viewport?.active) return paneInsetRight
    if (viewport.hidden) return screenInsetRight
    const frame = windowWidth - viewport.right - screenInsetRight
    return frame >= 0 && frame <= PANE_FRAME_SLACK ? screenInsetRight : paneInsetRight
}

// The left column's counterpart: Anna's workspace only ever takes the right inset off the pane (Both),
// and Both never opens on the closed Duo, so the pane's left inset is the screen's unless the pane is
// hidden behind the chat (then the column is the screen's, as on the right).
export const getFloatingActionInsetLeft = ({ paneInsetLeft = 0, screenInsetLeft = 0, viewport }) =>
    viewport?.active && viewport.hidden ? screenInsetLeft : paneInsetLeft

// Where a control sits across the status-bar column: under the system's own column, not in the inset's
// middle. Measured in the iPhone Duo simulator (iOS 27.2, 2026-12-14, Karsten: the buttons felt "ein
// Tick zu weit rechts und nicht richtig mittig unter dem Wifi symbol"): on both displays the inset is
// 84px and the camera, clock, Wi-Fi ring and the system's own search button are centred 48px from the
// screen's right edge, 6px left of the inset's middle. Centred in the inset, the "+" and the capsules
// sat those 6px right of the ring. The shift never leaves less than the column gap on the left.
export const STATUS_COLUMN_CENTER_SHIFT = 6

export const getInsetColumnRight = (safeAreaRight, width) => {
    const centre = Math.min(
        safeAreaRight / 2 + STATUS_COLUMN_CENTER_SHIFT,
        safeAreaRight - FLOATING_ACTION_COLUMN_GAP - width / 2
    )
    return Math.max(safeAreaRight / 2, centre) - width / 2
}

// The task action's horizontal placement. It sits inside the app tree, which <body> pads by the side
// insets, so the right inset is not added again. In the column it is fixed to the viewport instead:
// the tree ends where the padding starts, and its scroll containers clip whatever reaches past that.
// In a left column (getInsetColumnSide) it is mirrored: the same distance from the left edge.
export const getFloatingActionPlacement = (safeAreaRight = 0, safeAreaLeft = 0) => {
    const side = getInsetColumnSide({ right: safeAreaRight, left: safeAreaLeft })
    if (side === 'right') return { position: 'fixed', right: getInsetColumnRight(safeAreaRight, FLOATING_ACTION_SIZE) }
    if (side === 'left') return { position: 'fixed', left: getInsetColumnRight(safeAreaLeft, FLOATING_ACTION_SIZE) }
    return { position: 'absolute', right: FLOATING_ACTION_VIEWPORT_GAP }
}

export const getLoadingDataBottom = safeAreaBottom =>
    getFloatingActionBottom(safeAreaBottom) + (FLOATING_ACTION_SIZE - LOADING_DATA_CONTAINER_SIZE) / 2
