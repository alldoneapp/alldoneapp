import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSelector } from 'react-redux'

import Icon from '../../../Icon'
import styles, { colors } from '../../../styles/global'
import { translate } from '../../../../i18n/TranslationService'
import { setUserMeetingSummaryEnabled } from '../../../../utils/backends/Users/usersFirestore'

// On by default: functions/Notes/meetingSummaryPrompt.js treats a missing field as on. It also applies to the
// recordings of the Anna menubar app (alldone.team).
export default function MeetingSummary({ userId, meetingSummaryEnabled }) {
    const mobileNav = useSelector(state => state.smallScreenNavigation)

    const toggle = () => {
        setUserMeetingSummaryEnabled(userId, !meetingSummaryEnabled)
    }

    return (
        <View style={localStyles.wrapper}>
            <TouchableOpacity onPress={toggle} style={localStyles.settingRow} accessibilityRole="switch">
                <View style={[localStyles.settingRowSection, localStyles.settingRowLeft]}>
                    <Icon name={'mic'} size={24} color={colors.Text03} style={{ marginHorizontal: 8 }} />
                    <Text style={[mobileNav ? styles.body1 : styles.subtitle2, { color: colors.Text03 }]}>
                        {translate('Meeting summary')}
                    </Text>
                </View>
                <View style={[localStyles.settingRowSection, localStyles.settingRowRight]}>
                    {!mobileNav && (
                        <Text style={[styles.body1, { marginRight: 8, color: colors.Text02 }]}>
                            {translate(meetingSummaryEnabled ? 'Meeting summary enabled' : 'Meeting summary disabled')}
                        </Text>
                    )}
                    {meetingSummaryEnabled && <Icon name="check" size={20} color={colors.Primary100} />}
                </View>
            </TouchableOpacity>
            <Text style={localStyles.infoText}>{translate('Meeting summary description')}</Text>
        </View>
    )
}

const localStyles = StyleSheet.create({
    wrapper: {
        marginTop: 8,
        minWidth: 0,
        width: '100%',
    },
    settingRow: {
        minHeight: 56,
        justifyContent: 'space-between',
        alignItems: 'center',
        flexDirection: 'row',
        minWidth: 0,
        width: '100%',
    },
    settingRowSection: {
        flexDirection: 'row',
        alignItems: 'center',
        minWidth: 0,
    },
    settingRowLeft: {
        flex: 1,
        justifyContent: 'flex-start',
        minWidth: 0,
        flexShrink: 1,
    },
    settingRowRight: {
        justifyContent: 'flex-end',
    },
    infoText: {
        ...styles.caption1,
        color: colors.Text03,
        marginHorizontal: 8,
        marginTop: 4,
        minWidth: 0,
        width: '100%',
        flexShrink: 1,
    },
})
