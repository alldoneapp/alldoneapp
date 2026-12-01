import React from 'react'
import { StyleSheet, Text, View } from 'react-native'

import styles, { colors } from '../../../styles/global'
import { translate } from '../../../../i18n/TranslationService'

function getCopy({ isLastUser, isSelf, confirmingDeletion }) {
    if (isLastUser) {
        return {
            title: 'Be careful, this action is permanent',
            body: 'Do you really want to kick out this last user, take into account this action will delete also the project?',
        }
    }
    if (confirmingDeletion) {
        return {
            title: 'memberRemoval confirm title',
            body: isSelf ? 'memberRemoval confirm own body' : 'memberRemoval confirm body',
        }
    }
    return isSelf
        ? { title: 'memberRemoval leave title', body: 'memberRemoval leave body' }
        : { title: 'memberRemoval remove title', body: 'memberRemoval remove body' }
}

export default function Header({ isLastUser, isSelf, confirmingDeletion }) {
    const { title, body } = getCopy({ isLastUser, isSelf, confirmingDeletion })

    return (
        <View style={localStyles.header}>
            <Text style={[styles.title7, { color: '#ffffff' }]}>{translate(title)}</Text>
            <Text style={[styles.body2, { color: colors.Text03 }]}>{translate(body)}</Text>
        </View>
    )
}

const localStyles = StyleSheet.create({
    header: {
        paddingTop: 16,
        paddingHorizontal: 16,
    },
})
