import React from 'react'
import { StyleSheet, Text, TouchableOpacity } from 'react-native'

import styles, { colors } from '../styles/global'
import Icon from '../Icon'
import { translate } from '../../i18n/TranslationService'

// "From chats" (AT-3209): narrows the Artifacts tab to what assistants made in chats. A toggle next
// to the kind chips, in the same look; one switch for every project (artifactsNavigationState.js).
export default function ArtifactsFromChatsChip({ active, onChange }) {
    return (
        <TouchableOpacity
            testID="artifacts-from-chats"
            accessibilityRole="checkbox"
            accessibilityState={{ checked: active }}
            onPress={() => onChange(!active)}
            style={[localStyles.chip, active && localStyles.chipSelected]}
        >
            <Icon name="message-circle" size={12} color={active ? '#FFFFFF' : colors.Text02} />
            <Text style={[localStyles.chipText, active && localStyles.chipTextSelected]}>
                {translate('Artifacts from chats')}
            </Text>
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    chip: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: colors.Grey300,
        marginRight: 6,
        marginBottom: 6,
    },
    chipSelected: {
        backgroundColor: colors.Primary100,
        borderColor: colors.Primary100,
    },
    chipText: {
        ...styles.caption1,
        color: colors.Text02,
        marginLeft: 4,
    },
    chipTextSelected: {
        color: '#FFFFFF',
    },
})
