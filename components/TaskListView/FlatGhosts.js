import React from 'react'
import { StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'

import GhostBlock from '../UIComponents/Ghosts/GhostBlock'
import {
    FLAT_AVATAR_GAP,
    FLAT_AVATAR_SIZE,
    FLAT_LEADING_GAP,
    FLAT_LEADING_WIDTH,
    FLAT_ROW_INSET,
    FLAT_ROW_PADDING,
    FLAT_STRIP_HEIGHT,
    FLAT_STRIP_HEIGHT_DESKTOP,
    flatListStyles,
} from './flatList'

// Cycled so a multi-row ghost does not look like a stack of identical bars: (title, second line).
const ROW_WIDTHS = [
    ['52%', '78%'],
    ['68%', '58%'],
    ['43%', '84%'],
    ['60%', '70%'],
]

/** A project that is still loading: its strip and its rows, where the real ones will stand. */
export function FlatGhostSection({ children, pulse, reducedMotion, testID }) {
    const mobile = useSelector(state => state.smallScreenNavigation)
    return (
        <View style={[flatListStyles.section, mobile && flatListStyles.sectionOnPhone]}>
            <View
                testID={testID && `${testID}-header`}
                style={[localStyles.strip, !mobile && localStyles.stripDesktop]}
            >
                <GhostBlock
                    testID={testID && `${testID}-leading-edge`}
                    style={[localStyles.stripSurface, !mobile && localStyles.stripSurfaceDesktop]}
                    pulse={pulse}
                    reducedMotion={reducedMotion}
                    soft
                />
                <GhostBlock style={localStyles.dot} pulse={pulse} reducedMotion={reducedMotion} />
                <GhostBlock style={localStyles.name} pulse={pulse} reducedMotion={reducedMotion} />
            </View>
            <View style={flatListStyles.body}>
                <View style={flatListStyles.group}>{children}</View>
            </View>
        </View>
    )
}

/** Same size as FlatObjectRow: a title line and a second line, with an icon or a 40px picture. */
export function FlatGhostRow({ index = 0, picture, pulse, reducedMotion, testID }) {
    const [titleWidth, infoWidth] = ROW_WIDTHS[index % ROW_WIDTHS.length]
    return (
        <View testID={testID} style={localStyles.row}>
            <GhostBlock
                style={[localStyles.icon, !!picture && localStyles.picture, picture === 'avatar' && localStyles.avatar]}
                pulse={pulse}
                reducedMotion={reducedMotion}
            />
            <View style={localStyles.content}>
                <GhostBlock
                    style={[localStyles.title, { width: titleWidth }]}
                    pulse={pulse}
                    reducedMotion={reducedMotion}
                />
                <GhostBlock
                    style={[localStyles.info, { width: infoWidth }]}
                    pulse={pulse}
                    reducedMotion={reducedMotion}
                    soft
                />
            </View>
        </View>
    )
}

const localStyles = StyleSheet.create({
    strip: {
        position: 'relative',
        height: FLAT_STRIP_HEIGHT,
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: FLAT_ROW_INSET,
    },
    stripDesktop: {
        height: FLAT_STRIP_HEIGHT_DESKTOP,
    },
    stripSurface: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
    },
    stripSurfaceDesktop: {
        borderRadius: 12,
    },
    dot: {
        width: 10,
        height: 10,
        borderRadius: 5,
    },
    name: {
        width: '34%',
        height: 12,
        marginLeft: 10,
        borderRadius: 6,
    },
    row: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        height: 2 * FLAT_ROW_PADDING + 44,
        paddingHorizontal: FLAT_ROW_INSET,
        paddingVertical: FLAT_ROW_PADDING,
    },
    icon: {
        width: FLAT_LEADING_WIDTH,
        height: FLAT_LEADING_WIDTH,
        marginRight: FLAT_LEADING_GAP,
        borderRadius: 6,
        flexShrink: 0,
    },
    picture: {
        width: FLAT_AVATAR_SIZE,
        height: FLAT_AVATAR_SIZE,
        marginTop: 2,
        marginRight: FLAT_AVATAR_GAP,
        borderRadius: 10,
    },
    avatar: {
        borderRadius: FLAT_AVATAR_SIZE / 2,
    },
    content: {
        flexGrow: 1,
        flexShrink: 1,
        width: 0,
        minWidth: 0,
    },
    title: {
        height: 12,
        marginTop: 5,
        borderRadius: 6,
    },
    info: {
        height: 10,
        marginTop: 12,
        borderRadius: 5,
    },
})
