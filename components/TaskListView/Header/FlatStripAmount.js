import React from 'react'
import { StyleSheet, Text } from 'react-native'
import { useSelector } from 'react-redux'

import { colors } from '../../styles/global'
import { flatListStyles } from '../flatList'

/** AT-3448: how many open tasks (today) or goals the project has, after its name in the strip. `amount` is the count of a list that has its own. */
export default function FlatStripAmount({ projectId, goals = false, amount: ownAmount }) {
    const amount = useSelector(state =>
        ownAmount !== undefined
            ? ownAmount
            : goals
              ? state.openGoalsAmountByProject?.[projectId]
              : state.sidebarNumbers?.[projectId]?.[state.currentUser.uid]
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
        fontSize: 15,
        color: colors.Text02,
        marginLeft: 8,
        flexShrink: 0,
    },
})
