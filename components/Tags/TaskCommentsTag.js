import React from 'react'
import { useFlatList } from '../TaskListView/flatList'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import Icon from '../Icon'
import { translate } from '../../i18n/TranslationService'
import styles, { colors, windowTagStyle } from '../styles/global'
import { dismissAllPopups, getCustomStyle } from '../../utils/HelperFunctions'
import { getCommentTagColors, getCommentTagParsed } from '../Feeds/Utils/HelperFunctions'
import { UNREAD_DOT_FOLLOWED } from './taskCommentUnreadDot'

const UNREAD_DOT_SIZE = 8
// How far the dot pokes out past the pill's top and right edges.
const UNREAD_DOT_OVERHANG = 2

const numericMargin = (...values) => {
    const value = values.find(v => v !== undefined && v !== null)
    return typeof value === 'number' ? value : 0
}

/**
 * The pill keeps `overflow: hidden` (it truncates the preview), so the dot cannot live inside it.
 * It sits in an unstyled anchor around the pill instead; the anchor's box includes the pill's
 * margins, so the dot is offset by them to land on the pill's own top-right corner.
 */
export const getUnreadDotOffsets = pillStyle => {
    const flat = StyleSheet.flatten(pillStyle) || {}
    return {
        top: numericMargin(flat.marginTop, flat.marginVertical, flat.margin) - UNREAD_DOT_OVERHANG,
        right: numericMargin(flat.marginRight, flat.marginHorizontal, flat.margin) - UNREAD_DOT_OVERHANG,
    }
}

export default function TaskCommentsTag({
    commentsData,
    isOpen,
    onOpen,
    onClose,
    style,
    isInDetailView,
    accessibilityLabel,
    disabled,
    inTextInput,
    inDetailView,
    outline,
    compact,
    unreadDot,
}) {
    const { lastComment, lastCommentType, amount } = commentsData
    const { backgroundColor, fontColor } = getCommentTagColors(lastCommentType)
    // AT-3448: a task row in the flat list says "5 comments" instead of quoting the last one.
    const flat = useFlatList() && !!compact
    const parsedComment = flat
        ? `${amount} ${translate(amount === 1 ? 'Comment' : 'Comments')}`
        : getCommentTagParsed(lastComment, amount, compact ? 0.6 : 1)

    // Nothing to say, unless the popup opened from here still hangs on it.
    if (flat && !(amount > 0) && !unreadDot && !isOpen) return null

    const onPress = () => {
        if (isOpen && !isInDetailView) {
            onClose()
        } else {
            dismissAllPopups()
            onOpen()
        }
    }

    const outlineStyle = (border = true) => {
        return border
            ? {
                  borderWidth: 1,
                  borderColor:
                      backgroundColor === colors.Grey300
                          ? colors.UtilityBlue200
                          : backgroundColor === colors.UtilityGreen112
                            ? colors.UtilityGreen150
                            : backgroundColor === colors.UtilityOrange112
                              ? colors.UtilityOrange150
                              : backgroundColor,
              }
            : fontColor === colors.Text03
              ? colors.UtilityBlue200
              : fontColor
    }

    const pillStyle = [
        inTextInput ? localStyles.inTextInput : (outline ? otl : localStyles).container,
        { backgroundColor: outline ? 'transparent' : backgroundColor },
        outline && outlineStyle(),
        getCustomStyle(inDetailView, null, false),
        compact && !outline && !inTextInput && compactStyles.container,
        style,
    ]

    const pill = (
        <TouchableOpacity
            accessibilityLabel={accessibilityLabel}
            style={pillStyle}
            onPress={onPress}
            disabled={disabled}
        >
            {!flat && (
                <Icon
                    accessibilityLabel={accessibilityLabel}
                    name={'message-circle'}
                    color={outline ? outlineStyle(false) : fontColor}
                    size={outline ? 14 : inDetailView ? 18 : 16}
                />
            )}
            <Text
                accessibilityLabel={accessibilityLabel}
                numberOfLines={1}
                style={[
                    (outline ? otl : localStyles).text,
                    inDetailView && { ...styles.title6 },
                    compact && !outline && !inTextInput && compactStyles.text,
                    { color: outline ? outlineStyle(false) : fontColor },
                    windowTagStyle(),
                ]}
            >
                {parsedComment}
            </Text>
        </TouchableOpacity>
    )

    // `unreadDot` undefined: this placement never shows a dot (feeds, mentions), render as before.
    // null: a task row with nothing unread. The anchor stays mounted then, because the comment
    // popover captures this DOM node once when it opens, and opening it is what marks the comments
    // read; swapping the node as the dot clears would leave the popover holding a detached target.
    if (unreadDot === undefined) return pill

    return (
        <View style={localStyles.unreadDotAnchor}>
            {pill}
            {!!unreadDot && (
                <View
                    testID="task-comments-unread-dot"
                    dataSet={{ unreadDot }}
                    pointerEvents="none"
                    style={[
                        localStyles.unreadDot,
                        getUnreadDotOffsets(pillStyle),
                        {
                            backgroundColor: unreadDot === UNREAD_DOT_FOLLOWED ? colors.UtilityRed200 : colors.Gray500,
                        },
                    ]}
                />
            )}
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        borderRadius: 50,
        paddingLeft: 5.33,
        paddingRight: 8,
        flexDirection: 'row',
        alignItems: 'center',
        marginLeft: 8,
        overflow: 'hidden',
    },
    inTextInput: {
        ...styles.subtitle2,
        display: 'inline-flex',
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 50,
        fontSize: 18,
        paddingLeft: 4,
        paddingRight: 8,
        maxWidth: '100%',
    },
    text: {
        ...styles.subtitle2,
        marginLeft: 5.33,
    },
    unreadDotAnchor: {
        position: 'relative',
    },
    unreadDot: {
        position: 'absolute',
        width: UNREAD_DOT_SIZE,
        height: UNREAD_DOT_SIZE,
        borderRadius: UNREAD_DOT_SIZE / 2,
        borderWidth: 1,
        borderColor: colors.Surface,
    },
})

const otl = StyleSheet.create({
    container: {
        borderRadius: 50,
        paddingLeft: 5.33,
        paddingRight: 8,
        flexDirection: 'row',
        alignItems: 'center',
        marginLeft: 2,
        overflow: 'hidden',
        height: 20,
        maxHeight: 20,
        minHeight: 20,
    },
    text: {
        ...styles.caption1,
        marginLeft: 5.33,
    },
})

const compactStyles = StyleSheet.create({
    container: {
        paddingLeft: 3.2,
        paddingRight: 4.8,
    },
    text: {
        marginLeft: 3.2,
    },
})
