import React from 'react'
import { StyleSheet, TouchableOpacity } from 'react-native'

import Icon from '../../Icon'
import { colors } from '../../styles/global'
import { taskHierarchyStyles } from '../TaskHierarchy'

/** AT-3448: a button in the project's strip, beside ⋮. The "+" adds to the list below. */
export default function FlatStripButton({ icon = 'plus', label, onPress, disabled = false, testID }) {
    return (
        <TouchableOpacity
            style={[taskHierarchyStyles.plainHeaderButton, localStyles.button, disabled && localStyles.disabled]}
            onPress={onPress}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled }}
            testID={testID}
        >
            <Icon name={icon} size={20} color={colors.Text02} />
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    button: {
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        marginLeft: 6,
    },
    disabled: {
        opacity: 0.5,
    },
})
