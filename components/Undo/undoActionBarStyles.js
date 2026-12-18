import { StyleSheet } from 'react-native'

import { colors, hexColorToRGBa } from '../styles/global'
import { themed } from '../../Themes/colorMode'
import {
    FLOATING_ACTION_SIZE,
    FLOATING_ACTION_STACK_GAP,
    FLOATING_ACTION_VIEWPORT_GAP,
    getFloatingActionBottom,
    getInsetColumnSide,
} from '../UIComponents/floatingActionLayout'

// Leave the same edge gap as the task action, and reserve its width plus a gap
// so the two controls can share a row even on a narrow phone.
//
// Only the bottom inset is added. The bar is positioned inside the app tree,
// which <body> already pads by the left and right safe-area insets (AT-2314),
// while the bottom (home indicator) is deliberately not reserved. Adding the side
// insets again moved the bar a whole inset in from a landscape iPhone's camera
// side and from the iPhone Duo's status-bar column, and out of line with the
// task action, which follows the same rule.
// With the task action in the iPhone Duo's status-bar column (floatingActionLayout.js), the bar
// keeps no room for it and runs to the same gap on both sides; so too in the closed Duo's left column
// (AT-3322 follow-up, getInsetColumnSide).
export const getUndoOverlayPosition = ({ bottom = 0, right: safeAreaRight = 0, left: safeAreaLeft = 0 } = {}) => ({
    left: FLOATING_ACTION_VIEWPORT_GAP,
    right: getInsetColumnSide({ right: safeAreaRight, left: safeAreaLeft })
        ? FLOATING_ACTION_VIEWPORT_GAP
        : FLOATING_ACTION_VIEWPORT_GAP + FLOATING_ACTION_SIZE + FLOATING_ACTION_STACK_GAP,
    bottom: getFloatingActionBottom(bottom),
})

const undoActionBarStyles = StyleSheet.create({
    overlay: {
        position: 'absolute',
        zIndex: 100000,
        alignItems: 'flex-start',
    },
    viewport: {
        width: '100%',
        alignItems: 'flex-start',
    },
    container: {
        minHeight: 48,
        maxWidth: 560,
        width: '100%',
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderRadius: 8,
        // Its own token: `Text01` is near-white in dark mode, which turned the bar light grey
        // under its white text.
        backgroundColor: themed.Snackbar,
        flexDirection: 'row',
        alignItems: 'center',
        boxShadow: themed.SnackbarShadow,
        elevation: 8,
        // AT-2503 — clips the countdown line to the card's rounded corners. `overflow` clips
        // descendants only; an element's own `box-shadow` is painted outside its border box and is
        // unaffected, so the banner keeps its drop shadow.
        overflow: 'hidden',
    },
    dismissArea: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        borderRadius: 8,
    },
    /**
     * AT-2626 — the message must be able to shrink below its longest unbreakable word. A flex
     * item's `min-width: auto` resolves to its min-content width, and react-native-web's
     * `overflow-wrap: break-word` does not lower that, so a label containing a long link grew
     * wider than the card and the card's `overflow: hidden` clipped the Undo button off the end.
     * `minWidth: 0` lets the text give way, and `anywhere` lets the link wrap inside the two
     * clamped lines instead of overflowing them.
     */
    message: {
        color: '#FFFFFF',
        flex: 1,
        minWidth: 0,
        overflowWrap: 'anywhere',
        wordBreak: 'break-word',
        marginRight: 16,
    },
    // The action (Undo / Redo / Dismiss / spinner) is never the thing that yields space.
    actionSlot: {
        flexShrink: 0,
    },
    action: {
        color: colors.UtilityBlue200,
    },
    /**
     * AT-2503 — the auto-hide countdown, drawn. A bare draining fill with NO track behind it: a
     * grey rail would announce a UI control in what is otherwise a sentence and a button, and it
     * would still be sitting there after the bar had emptied. Same reasoning as the task-completion
     * progress bar in AT-2404.
     *
     * `transformOrigin` is what makes the line drain from the right edge leftwards rather than
     * shrinking towards its own middle; react-native-web passes it through to CSS `transform-origin`.
     */
    countdown: {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        height: 2,
        backgroundColor: hexColorToRGBa(colors.UtilityBlue200, 0.85),
        transformOrigin: 'left center',
    },
})

export default undoActionBarStyles
