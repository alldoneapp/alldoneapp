import React from 'react'
import { StyleSheet, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'

import ModalItem from '../../MorePopupsOfEditModals/Common/ModalItem'
import store from '../../../../../redux/store'
import { storeLoggedUser } from '../../../../../redux/actions'
import { updateShowAllProjectsByTime } from '../../../../../utils/backends/Users/usersFirestore'

const OPTIONS = [
    { text: 'by project', icon: 'folder', byTime: false },
    { text: 'by time', icon: 'clock', byTime: true },
]

/**
 * AT-3439: how the task boards of All projects are grouped, "by project" or "by time" (My Day). A pair of
 * menu items for the ⋯ of the All projects line; the active one carries the check. `firstShortcut` is the
 * number key of the first item.
 */
export default function ProjectGroupingModalItems({ firstShortcut = 1, onPress }) {
    const dispatch = useDispatch()
    const showAllProjectsByTime = useSelector(state => !!state.loggedUser.showAllProjectsByTime)

    const select = byTime => {
        // Close first: the switch replaces the whole board, and this menu with it.
        onPress?.()
        if (byTime === showAllProjectsByTime) return
        const { loggedUser } = store.getState()
        dispatch(storeLoggedUser({ ...loggedUser, showAllProjectsByTime: byTime }))
        updateShowAllProjectsByTime(loggedUser.uid, byTime)
    }

    return (
        <View accessibilityRole="radiogroup" style={localStyles.group}>
            {OPTIONS.map(({ text, icon, byTime }, index) => (
                <ModalItem
                    key={text}
                    icon={icon}
                    text={text}
                    shortcut={(firstShortcut + index).toString()}
                    checked={byTime === showAllProjectsByTime}
                    onPress={() => select(byTime)}
                />
            ))}
        </View>
    )
}

const localStyles = StyleSheet.create({
    // The group is there for screen readers only: its items stay cells of the menu's own (two column) layout.
    group: {
        display: 'contents',
    },
})
