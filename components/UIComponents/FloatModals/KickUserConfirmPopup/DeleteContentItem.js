import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'

import styles, { colors } from '../../../styles/global'
import Icon from '../../../Icon'
import { translate } from '../../../../i18n/TranslationService'

// AT-3189: an explicit opt-in, unchecked by default. Checking it only moves the dialog to a
// second confirmation step; nothing is deleted from here.
export default function DeleteContentItem({ isSelf, checked, onToggle, inProgress }) {
    return (
        <TouchableOpacity
            style={localStyles.container}
            onPress={onToggle}
            disabled={inProgress}
            role="checkbox"
            aria-checked={!!checked}
            testID="kick-user-delete-content-toggle"
        >
            <View style={localStyles.row}>
                <Icon name={checked ? 'check-square' : 'square'} size={24} color="white" />
                <View style={localStyles.texts}>
                    <Text style={[styles.subtitle1, { color: '#ffffff' }]}>
                        {translate(isSelf ? 'memberRemoval delete own option' : 'memberRemoval delete option')}
                    </Text>
                    <Text style={[styles.caption2, { color: colors.Text03 }]}>
                        {translate('memberRemoval delete option hint')}
                    </Text>
                </View>
            </View>
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    container: {
        paddingHorizontal: 16,
        width: '100%',
    },
    row: {
        minHeight: 40,
        paddingVertical: 8,
        marginTop: 20,
        flexDirection: 'row',
        alignItems: 'center',
    },
    texts: {
        marginLeft: 8,
        flex: 1,
    },
})
