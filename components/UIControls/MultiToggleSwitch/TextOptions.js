import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import styles, { colors } from '../../styles/global'
import { translate } from '../../../i18n/TranslationService'
import AmountTag from '../../Feeds/FollowSwitchableTag/AmountTag'

/**
 * AT-3447: the toggle as a quiet line of text ("Open 23   Workflow 0   Done 10"), used under the
 * phone's icon tabs. Every option keeps its name, so nothing has to be guessed from an icon.
 */
export default function TextOptions({ currentIndex, options, onSelectOption }) {
    return (
        <View style={localStyles.row} testID="section-text-filter">
            {options.map((option, index) => {
                if (!option) return null
                const { text, badge, unreadAmount, unreadFollowed } = option
                const active = currentIndex === index
                return (
                    <TouchableOpacity
                        key={text}
                        style={localStyles.option}
                        onPress={() => onSelectOption(index, text)}
                        accessibilityRole="button"
                        aria-pressed={active}
                        testID={`section-text-filter-${text}`}
                    >
                        <Text style={[localStyles.text, active && localStyles.textActive]} numberOfLines={1}>
                            {badge != null ? `${translate(text)} ${badge}` : translate(text)}
                        </Text>
                        {unreadAmount > 0 && (
                            <AmountTag
                                feedAmount={unreadAmount}
                                isFollowedButton={unreadFollowed}
                                style={localStyles.unread}
                            />
                        )}
                    </TouchableOpacity>
                )
            })}
        </View>
    )
}

const localStyles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
    },
    // The padding is part of the touch target; the row's edge options line up through the parent.
    option: {
        height: 32,
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 10,
    },
    text: {
        ...styles.body2,
        fontSize: 14,
        lineHeight: 20,
        letterSpacing: 0,
        color: colors.Text02,
    },
    textActive: {
        fontFamily: 'Roboto-Medium',
        color: colors.Primary100,
    },
    unread: {
        marginLeft: 4,
    },
})
