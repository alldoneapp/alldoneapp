import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import Icon from '../Icon'
import { colors } from '../styles/global'
import {
    FLAT_HEADING_PADDING_BOTTOM,
    FLAT_ROW_INSET,
    FLAT_ROW_PADDING,
    flatListStyles,
    useFlatHeadingColor,
} from './flatList'

/**
 * AT-3448: the quiet heading of the flat list. A goal, "General tasks", a milestone and a day all
 * look like this: small, in the project's colour, with an icon or a small ring in front and a grey
 * detail behind. The rows below it are what the eye should land on.
 *
 * `leading` replaces the icon; it stays outside the press area, as it can have a press of its own.
 * `controls` are buttons at the right end; they never make the heading taller.
 */
export default function FlatHeading({
    children,
    icon,
    leading,
    detail,
    color,
    onPress,
    disabled = false,
    controls,
    style,
    testID = 'flat-heading',
}) {
    const projectColor = useFlatHeadingColor()
    const headingColor = color || projectColor

    return (
        <View style={[localStyles.container, style]} testID={testID}>
            {leading}
            <TouchableOpacity
                style={localStyles.content}
                onPress={onPress}
                disabled={disabled || !onPress}
                accessibilityRole={onPress ? 'button' : undefined}
            >
                {!!icon && (
                    <View style={localStyles.icon}>
                        <Icon name={icon} size={16} color={headingColor} />
                    </View>
                )}
                <Text
                    style={[flatListStyles.headingText, localStyles.text, { color: headingColor }]}
                    numberOfLines={1}
                    testID="flat-heading-text"
                >
                    {children}
                </Text>
                {!!detail && (
                    <Text
                        style={[flatListStyles.headingText, localStyles.detail]}
                        numberOfLines={1}
                        testID="flat-heading-detail"
                    >
                        {detail}
                    </Text>
                )}
            </TouchableOpacity>
            {!!controls && <View style={localStyles.controls}>{controls}</View>}
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: FLAT_ROW_INSET,
        paddingRight: FLAT_ROW_INSET,
        paddingTop: FLAT_ROW_PADDING,
        paddingBottom: FLAT_HEADING_PADDING_BOTTOM,
    },
    // `width: 0` plus grow, never `flexBasis`: web-bundler/index.html resets every flex-basis to auto.
    content: {
        flexGrow: 1,
        flexShrink: 1,
        width: 0,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
    },
    icon: {
        marginRight: 8,
    },
    text: {
        flexShrink: 1,
        minWidth: 0,
    },
    detail: {
        flexShrink: 0,
        marginLeft: 8,
        color: colors.Text03,
    },
    controls: {
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 0,
        // The buttons are up to 40px high, the line 20.
        marginVertical: -10,
        marginRight: -8,
    },
})
