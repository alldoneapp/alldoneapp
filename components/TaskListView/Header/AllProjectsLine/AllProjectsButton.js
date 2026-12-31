import React from 'react'
import { StyleSheet, Text, TouchableOpacity } from 'react-native'
import { useSelector } from 'react-redux'

import styles, { colors } from '../../../styles/global'
import { translate } from '../../../../i18n/TranslationService'
import HeaderPickerArrow from '../HeaderPickerArrow'

export default function AllProjectsButton({ onPress }) {
    const mobile = useSelector(state => state.smallScreenNavigation)
    return (
        <TouchableOpacity style={localStyles.titleContainer} onPress={onPress} accessible={false}>
            <Text style={[localStyles.text, mobile && localStyles.textMobile]} numberOfLines={1}>
                {translate('All projects')}
            </Text>
            <HeaderPickerArrow />
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    titleContainer: {
        alignItems: 'center',
        justifyContent: 'flex-start',
        flexDirection: 'row',
        // Views do not shrink by default in flexbox, so without this the title would overflow the
        // header row (and run under the action buttons) instead of truncating (AT-2263).
        flexShrink: 1,
        minWidth: 0,
    },
    text: {
        ...styles.subtitle1,
        fontSize: 20,
        lineHeight: 28,
        color: colors.Text01,
        flexShrink: 1,
    },
    textMobile: {
        fontSize: 18,
    },
})
