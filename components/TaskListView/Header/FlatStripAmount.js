import React from 'react'
import { StyleSheet, Text } from 'react-native'
import { useSelector } from 'react-redux'

import { flatListStyles } from '../flatList'

/** AT-3448: how many open tasks (today) or goals the project has, after its name in the strip. */
export default function FlatStripAmount({ projectId, goals = false }) {
    const amount = useSelector(state =>
        goals ? state.openGoalsAmountByProject?.[projectId] : state.sidebarNumbers?.[projectId]?.[state.currentUser.uid]
    )
    if (!(amount > 0)) return null
    return (
        <Text style={[flatListStyles.title, localStyles.amount]} testID="flat-strip-amount">
            {amount}
        </Text>
    )
}

const localStyles = StyleSheet.create({
    amount: {
        ...flatListStyles.label,
        fontFamily: 'Roboto-Regular',
        fontWeight: '400',
        fontSize: 15,
        lineHeight: 20,
        marginLeft: 8,
        flexShrink: 0,
    },
})
