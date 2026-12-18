import { StyleSheet } from 'react-native'

import { colors } from '../../styles/global'

export const ACTION_BAR_HORIZONTAL_PADDING = 9

// On a phone (`smallScreen`) every control in the editor's action bar is a 40x40 icon-only button,
// spaced 8px apart, with 4px more after the first one (OpenDvButton's wrapper).
export const ACTION_BAR_BUTTON_SIZE = 40
export const ACTION_BAR_REGULAR_GAP = 8
export const ACTION_BAR_FIRST_EXTRA_GAP = 4
export const ACTION_BAR_MIN_GAP = 2
export const ACTION_BAR_MIN_BUTTON_WIDTH = 32

/**
 * Spacing for the secondary controls of the action bar when they do not fit in their regular size
 * (AT-3324). `availableWidth` is what the bar leaves them: its width minus its padding minus Save
 * (MainButtonsArea). Returns null when the regular layout fits (or nothing is measured yet), so wide
 * layouts stay exactly as they were. Otherwise the gaps shrink first, down to 2px; only below that
 * the buttons get narrower (never under 32px, and always 40px high), so Save stays inside the bar.
 */
export const getActionBarSpacing = ({ availableWidth, controlCount }) => {
    if (!(availableWidth > 0) || !(controlCount > 0)) return null
    const regularWidth = controlCount * (ACTION_BAR_BUTTON_SIZE + ACTION_BAR_REGULAR_GAP) + ACTION_BAR_FIRST_EXTRA_GAP
    if (availableWidth >= regularWidth) return null

    // Every control keeps a trailing gap: the last one is the minimum distance to Save.
    const gap = Math.floor((availableWidth - controlCount * ACTION_BAR_BUTTON_SIZE) / controlCount)
    if (gap >= ACTION_BAR_MIN_GAP) {
        return { gap: Math.min(gap, ACTION_BAR_REGULAR_GAP), buttonWidth: ACTION_BAR_BUTTON_SIZE }
    }
    const buttonWidth = Math.max(
        ACTION_BAR_MIN_BUTTON_WIDTH,
        Math.floor(availableWidth / controlCount - ACTION_BAR_MIN_GAP)
    )
    return { gap: ACTION_BAR_MIN_GAP, buttonWidth: Math.min(buttonWidth, ACTION_BAR_BUTTON_SIZE) }
}

export const taskEditorLayout = StyleSheet.create({
    addTaskSection: {
        paddingHorizontal: 8,
    },
    inlineEditor: {
        flex: 1,
        marginLeft: -16,
        marginRight: -16,
        marginBottom: 0,
        backgroundColor: 'transparent',
        borderWidth: 0,
        borderRadius: 0,
        boxShadow: '0px 0px 0px rgba(0,0,0,0.00)',
        elevation: 0,
    },
    actionBar: {
        flex: 1,
        height: 55,
        flexDirection: 'row',
        justifyContent: 'space-between',
        backgroundColor: colors.Grey100,
        borderTopWidth: 1,
        borderStyle: 'solid',
        borderTopColor: colors.Gray300,
        paddingVertical: 7,
        paddingHorizontal: ACTION_BAR_HORIZONTAL_PADDING,
    },
    inlineActionBar: {
        marginHorizontal: 8,
        borderBottomLeftRadius: 4,
        borderBottomRightRadius: 4,
    },
})
