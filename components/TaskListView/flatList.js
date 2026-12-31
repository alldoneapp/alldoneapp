import { createContext, useContext } from 'react'
import { StyleSheet } from 'react-native'
import { useSelector } from 'react-redux'

import Colors from '../../Themes/Colors'
import { contrastRatio, DARK_PALETTE, mixHex, modeColor } from '../../Themes/colorMode'
import styles, { colors } from '../styles/global'

/**
 * AT-3448: the flat list. A project is a coloured strip, everything under it lies directly on the
 * page: no cards, no frames, no lines. What groups rows (a goal, a milestone, a day) is a quiet
 * heading in the project's colour (FlatHeading); the rows below it are normal text.
 *
 * The distance above something says how high it ranks: 64px above a project, 40 above a heading,
 * 24 above a row, 16 between a heading and its first row. The numbers below add up to that. Every
 * group ends with FLAT_GROUP_GAP, also the last one, so nothing has to know what follows it.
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
export const FLAT_LEADING_WIDTH = 22
export const FLAT_LEADING_GAP = 12
/** Height of a title line. */
export const FLAT_TITLE_LINE_HEIGHT = 22
/** Where every title starts, measured from the row's left edge. */
export const FLAT_TITLE_INSET = FLAT_ROW_INSET + FLAT_LEADING_WIDTH + FLAT_LEADING_GAP

/** Rows with a picture instead of an icon: contacts, chats, artifacts. */
export const FLAT_AVATAR_SIZE = 40
export const FLAT_AVATAR_GAP = 14
export const FLAT_WIDE_TITLE_INSET = FLAT_ROW_INSET + FLAT_AVATAR_SIZE + FLAT_AVATAR_GAP

/** The project's strip. */
export const FLAT_STRIP_HEIGHT = 44
export const FLAT_STRIP_HEIGHT_DESKTOP = 48
export const FLAT_STRIP_RADIUS_DESKTOP = 12

/** Above and below a row's content. */
export const FLAT_ROW_PADDING = 12
export const FLAT_HEADING_PADDING_BOTTOM = 4
/** Below the last row of a group. */
export const FLAT_GROUP_GAP = 16
const FLAT_PROJECT_GAP = 64
const FLAT_SECTION_MARGIN_TOP = 8

export const FLAT_OVERDUE_COLOR = modeColor('#C7281C', '#FF7A6E')
export const FLAT_RING_TRACK_COLOR = modeColor('#E3E7EC', '#333D4D')

// The bright project colours (yellow, lime, green) disappear on white as a thin line, and even more
// as text. In light mode they are darkened with the project's own dark shade until they reach this
// contrast; dark mode can use most of them as they are.
export const FLAT_RING_CONTRAST = 3
export const FLAT_HEADING_CONTRAST = 4.5

const mixForContrast = (color, shade, background, contrast) => {
    for (let weight = 1; weight > 0; weight -= 0.05) {
        const mixed = mixHex(color, shade, weight)
        if (contrastRatio(mixed, background) >= contrast) return mixed
    }
    return shade
}

const projectColors = new Map()
const getReadableProjectColor = ({ MARKER, MARKER_TEXT }, contrast) => {
    const key = `${MARKER}-${contrast}`
    if (!projectColors.has(key)) {
        const light = mixForContrast(MARKER, MARKER_TEXT || Colors.Text01, '#FFFFFF', contrast)
        const dark = mixForContrast(MARKER, '#FFFFFF', DARK_PALETTE.Surface, contrast)
        projectColors.set(key, modeColor(light, dark))
    }
    return projectColors.get(key)
}
export const getFlatRingColor = palette => getReadableProjectColor(palette, FLAT_RING_CONTRAST)
export const getFlatHeadingColor = palette => getReadableProjectColor(palette, FLAT_HEADING_CONTRAST)

/** The project's colour as readable text, for the headings inside its section. */
export const FlatHeadingColorContext = createContext(colors.Text02)
export const useFlatHeadingColor = () => useContext(FlatHeadingColorContext)

/** Text style for a heading that brings its own layout, or undefined outside a flat list. */
export const useFlatHeadingText = () => {
    const flat = useFlatList()
    const color = useFlatHeadingColor()
    return flat ? [flatListStyles.headingText, { color }] : undefined
}

export const flatListStyles = StyleSheet.create({
    // The page leaves 16px beside the list on a phone; the strip and the rows use the full width.
    sectionOnPhone: {
        marginHorizontal: -FLAT_ROW_INSET,
        borderRadius: 0,
    },
    section: {
        borderRadius: 0,
        marginTop: FLAT_SECTION_MARGIN_TOP,
        marginBottom: 0,
    },
    body: {
        paddingHorizontal: 0,
        paddingTop: 12,
        paddingBottom: FLAT_PROJECT_GAP - FLAT_SECTION_MARGIN_TOP - FLAT_GROUP_GAP - FLAT_ROW_PADDING,
    },
    group: {
        marginBottom: FLAT_GROUP_GAP,
    },
    // For content of the section that is not a row and brings no inset of its own.
    inset: {
        paddingHorizontal: FLAT_ROW_INSET,
    },
    // Header of a section inside a project that brings its own layout (calendar, suggested by ...).
    sectionHeading: {
        height: 'auto',
        minHeight: 36,
        marginTop: 0,
        paddingLeft: FLAT_ROW_INSET,
        paddingRight: 8,
        paddingTop: FLAT_ROW_PADDING,
        paddingBottom: FLAT_HEADING_PADDING_BOTTOM,
    },
    headingText: {
        ...styles.body2,
        fontSize: 14,
        lineHeight: 20,
        letterSpacing: 0,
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
        paddingVertical: FLAT_ROW_PADDING,
        borderRadius: 0,
    },
    checkBox: {
        width: FLAT_LEADING_WIDTH,
        height: FLAT_LEADING_WIDTH,
        borderRadius: 6,
        borderWidth: 1.5,
        borderColor: colors.Text03,
    },
    // Around the whole focus task, drawn over the row so that its content stays in line.
    focusOutline: {
        position: 'absolute',
        left: 6,
        right: 6,
        top: 1,
        bottom: 1,
        borderWidth: 2,
        borderColor: colors.Primary100,
        borderRadius: 12,
    },
    title: {
        ...styles.body1,
        fontSize: 16,
        lineHeight: FLAT_TITLE_LINE_HEIGHT,
        letterSpacing: 0,
        color: colors.Text01,
    },
    // Under the title of a note, contact, chat, artifact or wiki page.
    secondLine: {
        ...styles.body2,
        fontSize: 14,
        lineHeight: 20,
        letterSpacing: 0,
        color: colors.Text02,
    },
    info: {
        ...styles.body2,
        fontSize: 13,
        lineHeight: 18,
        letterSpacing: 0,
        color: colors.Text03,
    },
})
