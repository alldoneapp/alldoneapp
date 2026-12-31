import { createContext, useContext } from 'react'
import { StyleSheet } from 'react-native'
import { useSelector } from 'react-redux'

import Colors from '../../Themes/Colors'
import { contrastRatio, DARK_PALETTE, mixHex, modeColor } from '../../Themes/colorMode'
import styles, { colors } from '../styles/global'

/**
 * AT-3448: the flat list. A project is a coloured strip, everything under it lies directly on the
 * page: no cards, no frames, 1px lines between rows. A goal shows its progress as a ring in the
 * column where tasks have their checkbox.
 *
 * `ProjectSection flat` turns it on for everything inside. Popups opened from a row stay in this
 * React context, so a row that is also drawn in a popup must check its own props too.
 */
export const FlatListContext = createContext(false)
export const useFlatList = () => useContext(FlatListContext)

/** Style of an open edit form inside a flat list, or undefined elsewhere. */
export const useFlatEditorStyle = () => {
    const flat = useFlatList()
    const mobile = useSelector(state => state.smallScreenNavigation)
    return flat ? [flatListStyles.editor, mobile && flatListStyles.editorOnPhone] : undefined
}

/** Rows and lines of text start here; the checkbox and the ring share this edge. */
export const FLAT_ROW_INSET = 16
/** Width of the column with the checkbox or the ring, and its distance to the title. */
export const FLAT_LEADING_WIDTH = 24
export const FLAT_LEADING_GAP = 12
/** Height of a title line. */
export const FLAT_TITLE_LINE_HEIGHT = 20
/** Where every title starts, measured from the row's left edge. */
export const FLAT_TITLE_INSET = FLAT_ROW_INSET + FLAT_LEADING_WIDTH + FLAT_LEADING_GAP

export const FLAT_DIVIDER_COLOR = modeColor('#E6EAEF', '#2B3341')
export const FLAT_FOCUS_BACKGROUND = modeColor('#FFF6EA', '#2C2417')
export const FLAT_FOCUS_BAR_COLOR = modeColor('#F0A53C', '#D08A2C')
export const FLAT_OVERDUE_COLOR = modeColor('#C7281C', '#FF7A6E')
export const FLAT_RING_TRACK_COLOR = modeColor('#E3E7EC', '#333D4D')

// The bright project colours (yellow, lime, green) disappear as a thin line on white. In light mode
// they are darkened with the project's own dark shade until they reach this contrast; dark mode can
// use them as they are.
export const FLAT_RING_CONTRAST = 3

const darkenForContrast = (color, darkShade, background, contrast) => {
    for (let weight = 1; weight > 0; weight -= 0.05) {
        const mixed = mixHex(color, darkShade, weight)
        if (contrastRatio(mixed, background) >= contrast) return mixed
    }
    return darkShade
}

const ringColors = new Map()
export const getFlatRingColor = palette => {
    const { MARKER, MARKER_TEXT } = palette
    if (!ringColors.has(MARKER)) {
        const light = darkenForContrast(MARKER, MARKER_TEXT || Colors.Text01, '#FFFFFF', FLAT_RING_CONTRAST)
        const dark =
            contrastRatio(MARKER, DARK_PALETTE.Surface) >= FLAT_RING_CONTRAST ? MARKER : mixHex(MARKER, '#FFFFFF', 0.7)
        ringColors.set(MARKER, modeColor(light, dark))
    }
    return ringColors.get(MARKER)
}

export const flatListStyles = StyleSheet.create({
    // The page leaves 16px beside the list on a phone; the strip and the rows use the full width.
    sectionOnPhone: {
        marginHorizontal: -FLAT_ROW_INSET,
        borderRadius: 0,
    },
    section: {
        borderRadius: 0,
        marginBottom: 0,
    },
    body: {
        paddingHorizontal: 0,
        paddingBottom: 8,
    },
    // For content of the section that is not a row and brings no inset of its own.
    inset: {
        paddingHorizontal: FLAT_ROW_INSET,
    },
    divider: {
        borderBottomWidth: 1,
        borderBottomColor: FLAT_DIVIDER_COLOR,
    },
    // Day line, "General tasks" and similar small headings between the rows.
    heading: {
        paddingHorizontal: FLAT_ROW_INSET,
        paddingTop: 14,
        paddingBottom: 4,
        minHeight: 0,
    },
    // Header of a section inside a project (calendar, suggested by, observed ...).
    sectionHeading: {
        height: 44,
        marginTop: 8,
        paddingLeft: FLAT_ROW_INSET,
        paddingRight: 8,
        paddingBottom: 0,
    },
    // An open edit form in place of its row: full list width, with a little air on a phone, where the
    // list itself reaches the screen edges.
    editor: {
        marginLeft: 0,
        marginRight: 0,
        marginTop: 8,
    },
    editorOnPhone: {
        marginLeft: 8,
        marginRight: 8,
    },
    taskRow: {
        marginHorizontal: 0,
        paddingHorizontal: FLAT_ROW_INSET,
        paddingVertical: 10,
        borderRadius: 0,
        borderBottomWidth: 1,
        borderBottomColor: FLAT_DIVIDER_COLOR,
    },
    focusBar: {
        position: 'absolute',
        left: 0,
        top: 0,
        bottom: 0,
        width: 3,
        backgroundColor: FLAT_FOCUS_BAR_COLOR,
    },
    title: {
        ...styles.body1,
        fontSize: 15,
        lineHeight: FLAT_TITLE_LINE_HEIGHT,
        letterSpacing: 0,
        color: colors.Text01,
    },
    goalTitle: {
        fontFamily: 'Roboto-Medium',
        fontWeight: '500',
    },
    titleOnDesktop: {
        fontSize: 16,
    },
    info: {
        ...styles.body2,
        fontSize: 13,
        lineHeight: 18,
        letterSpacing: 0,
        color: colors.Text03,
    },
    label: {
        ...styles.subtitle2,
        fontSize: 13,
        lineHeight: 18,
        letterSpacing: 0,
        color: colors.Text02,
    },
})
