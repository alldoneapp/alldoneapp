import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import SVGGenericUser from '../../assets/svg/SVGGenericUser'
import Icon from '../Icon'
import { colors } from '../styles/global'
import { translate } from '../../i18n/TranslationService'
import {
    FLAT_AVATAR_GAP,
    FLAT_AVATAR_SIZE,
    FLAT_LEADING_GAP,
    FLAT_LEADING_WIDTH,
    FLAT_ROW_INSET,
    FLAT_ROW_PADDING,
    FLAT_TITLE_LINE_HEIGHT,
    flatListStyles,
} from './flatList'

/**
 * AT-3448: a note, contact, chat, artifact or wiki page in the flat list. They all have the same
 * shape: an icon or picture in front, the title, one grey line below it and at most one short thing
 * at the right. Everything else about the object is one press away.
 *
 * `leading` is an icon name or an element. `wide` is for 40px pictures (avatars, thumbnails).
 * `title`, `info` and `right` are texts or elements. `unread` draws the dot after the title; `unread="quiet"` a grey one.
 */
export default function FlatObjectRow({
    leading,
    wide = false,
    title,
    titleColor,
    unread = false,
    locked = false,
    info,
    right,
    onPress,
    onLeadingPress,
    disabled = false,
    activeOpacity = 0.5,
    style,
    testID,
}) {
    const leadingElement =
        typeof leading === 'string' ? <Icon name={leading} size={20} color={colors.Text03} /> : leading
    const leadingStyle = [localStyles.leading, wide && localStyles.leadingWide]

    return (
        <TouchableOpacity
            style={[localStyles.row, style]}
            onPress={onPress}
            disabled={disabled}
            activeOpacity={activeOpacity}
            accessible={false}
            testID={testID}
            dataSet={ROW_PART.row}
        >
            {onLeadingPress ? (
                <TouchableOpacity
                    style={leadingStyle}
                    onPress={onLeadingPress}
                    disabled={disabled}
                    activeOpacity={activeOpacity}
                    accessible={false}
                    testID="flat-row-leading"
                >
                    {leadingElement}
                </TouchableOpacity>
            ) : (
                <View style={leadingStyle}>{leadingElement}</View>
            )}
            <View style={localStyles.content}>
                <View style={localStyles.titleLine}>
                    <View style={localStyles.title} dataSet={ROW_PART.title}>
                        {typeof title === 'string' ? (
                            <Text
                                style={[flatListStyles.title, !!titleColor && { color: titleColor }]}
                                numberOfLines={1}
                                testID="flat-row-title"
                            >
                                {title}
                            </Text>
                        ) : (
                            title
                        )}
                    </View>
                    {locked && (
                        <View style={localStyles.lock} testID="flat-row-lock">
                            <Icon name="lock" size={14} color={colors.Text03} />
                        </View>
                    )}
                    {!!unread && (
                        <View
                            style={[localStyles.unreadDot, unread === 'quiet' && localStyles.unreadDotQuiet]}
                            accessibilityLabel={translate('Unread')}
                            testID="flat-row-unread"
                        />
                    )}
                </View>
                {!!info && (
                    <View style={localStyles.info} dataSet={ROW_PART.info}>
                        {typeof info === 'string' ? (
                            <Text style={flatListStyles.secondLine} numberOfLines={1} testID="flat-row-info">
                                {info}
                            </Text>
                        ) : (
                            info
                        )}
                    </View>
                )}
            </View>
            {!!right && (
                <View style={localStyles.right} dataSet={ROW_PART.right}>
                    {typeof right === 'string' ? (
                        <Text style={localStyles.rightText} numberOfLines={1} testID="flat-row-right">
                            {right}
                        </Text>
                    ) : (
                        right
                    )}
                </View>
            )}
        </TouchableOpacity>
    )
}

/** The round picture of a person who has none. `id` must be unique on the page (SVG gradients). */
export const FlatAvatarPlaceholder = ({ id }) => (
    <View style={localStyles.avatar}>
        <SVGGenericUser width={FLAT_AVATAR_SIZE} height={FLAT_AVATAR_SIZE} svgid={id} />
    </View>
)

// For measuring the row in browser tests, whatever its title and second line are made of.
const ROW_PART = {
    row: { flatRow: 'row' },
    title: { flatRow: 'title' },
    info: { flatRow: 'info' },
    right: { flatRow: 'right' },
}

const localStyles = StyleSheet.create({
    avatar: {
        width: FLAT_AVATAR_SIZE,
        height: FLAT_AVATAR_SIZE,
        borderRadius: FLAT_AVATAR_SIZE / 2,
        overflow: 'hidden',
    },
    row: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        paddingHorizontal: FLAT_ROW_INSET,
        paddingVertical: FLAT_ROW_PADDING,
    },
    // As high as a title line, so that the icon sits beside the title and not beside both lines.
    leading: {
        width: FLAT_LEADING_WIDTH,
        height: FLAT_TITLE_LINE_HEIGHT,
        marginRight: FLAT_LEADING_GAP,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    leadingWide: {
        width: FLAT_AVATAR_SIZE,
        height: FLAT_AVATAR_SIZE,
        marginTop: 2,
        marginRight: FLAT_AVATAR_GAP,
    },
    // `width: 0` plus grow, never `flexBasis`: web-bundler/index.html resets every flex-basis to auto.
    content: {
        flexGrow: 1,
        flexShrink: 1,
        width: 0,
        minWidth: 0,
    },
    titleLine: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: FLAT_TITLE_LINE_HEIGHT,
    },
    title: {
        flexShrink: 1,
        minWidth: 0,
        overflow: 'hidden',
    },
    lock: {
        marginLeft: 8,
        flexShrink: 0,
    },
    unreadDot: {
        width: 9,
        height: 9,
        borderRadius: 5,
        marginLeft: 8,
        flexShrink: 0,
        backgroundColor: colors.Primary100,
    },
    unreadDotQuiet: {
        backgroundColor: colors.Gray500,
    },
    info: {
        marginTop: 2,
        minWidth: 0,
        overflow: 'hidden',
    },
    right: {
        flexShrink: 0,
        maxWidth: '40%',
        marginLeft: 12,
    },
    rightText: {
        ...flatListStyles.info,
        lineHeight: FLAT_TITLE_LINE_HEIGHT,
    },
})
