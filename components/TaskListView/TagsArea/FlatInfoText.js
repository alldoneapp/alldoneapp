import React from 'react'
import { Text, TouchableOpacity } from 'react-native'

import { flatListStyles } from '../flatList'

/** One entry of a flat task row's info line, in place of an icon chip whose meaning needs words. */
export default function FlatInfoText({ children, onPress, disabled }) {
    return (
        <TouchableOpacity onPress={onPress} disabled={disabled || !onPress}>
            <Text style={flatListStyles.info} numberOfLines={1}>
                {children}
            </Text>
        </TouchableOpacity>
    )
}
