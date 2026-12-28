// iPhone Duo P2 (2026-12-11). Wide and short: landscape, at least a large phone's width, and too low
// for the video above the sign-in (480px of video, the logo, the title, the button and the terms).
// The Duo's inner display in landscape (951×669) is one; so are phones and tablets in landscape.
export const isSideBySideLogin = (width, height) => width >= 640 && width > height && height < 760

// What the column needs besides the video: logo, buttons (with Apple's in the iOS app), terms on up to
// three lines, cookie settings and the spacing.
const COLUMN_REST = 460
const COMPACT_COLUMN_REST = 340
const MIN_VIDEO_HEIGHT = 160

// The column (video above the sign-in) fits one page without scrolling (PT-5866: on the iPhone Duo's outer
// display, 466×678, the terms were cut off). Too low a window first tightens the spacing, then
// shrinks the video. Only below about 500px the page scrolls.
export const getLoginColumnLayout = (width, height, { top = 0, bottom = 0 } = {}) => {
    const maxVideoHeight = width < 768 ? 320 : 480
    const available = height - top - bottom
    const compact = available < COLUMN_REST + maxVideoHeight
    const room = available - (compact ? COMPACT_COLUMN_REST : COLUMN_REST)
    return { compact, videoHeight: Math.min(maxVideoHeight, Math.max(MIN_VIDEO_HEIGHT, room)) }
}

// <body> pads each side by its own safe-area inset, so the login centres in what is left. With an
// inset on one side only (the iPhone Duo's status-bar column on the right, a landscape iPhone's
// camera) that is off the middle of the screen. Pad the other side by the difference, so the
// logo, the video and the buttons sit in the middle of the physical screen.
// Null where the insets already match (most screens), so nothing changes there.
export const getLoginInsetBalance = ({ left = 0, right = 0 } = {}) =>
    left === right ? null : { paddingLeft: Math.max(0, right - left), paddingRight: Math.max(0, left - right) }
