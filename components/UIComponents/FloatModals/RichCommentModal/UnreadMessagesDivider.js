import React, { forwardRef } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import styles, { colors } from '../../../styles/global'
import { translate } from '../../../../i18n/TranslationService'

/**
 * AT-3309: the line above the first message that was unread when the popup opened. The popup
 * opens with it near the top of the thread, so the unread messages read in order below it. It
 * stays while the popup is open, also after opening has marked the messages as read.
 *
 * The popup card is dark (`Secondary400`) in both color modes; the red is the unread badge's.
 */
const UnreadMessagesDivider = (_props, ref) => (
    <View
        ref={ref}
        testID="unread-messages-divider"
        accessibilityRole="header"
        style={localStyles.container}
        dataSet={{ unreadDivider: 'true' }}
    >
        <View style={localStyles.line} />
        <Text style={localStyles.label}>{translate('Unread messages')}</Text>
        <View style={localStyles.line} />
    </View>
)

export default forwardRef(UnreadMessagesDivider)

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 4,
        marginBottom: 8,
    },
    line: {
        width: 0,
        flexGrow: 1,
        height: 1,
        backgroundColor: colors.UtilityRed200,
    },
    label: {
        ...styles.caption2,
        color: '#FFFFFF',
        marginHorizontal: 8,
    },
})
