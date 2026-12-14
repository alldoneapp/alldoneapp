import React from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'

import Icon from '../../Icon'
import { hideWebSideBar, setShowWebSideBar } from '../../../redux/actions'
import store from '../../../redux/store'
import { getTheme } from '../../../Themes/Themes'
import { Themes } from '../Themes'
import GoldArea from '../GoldArea'

// The menu button that opens the phone drawer. Beside a docked sidebar (responsiveLayout.js) there is
// no drawer for it to open, so it renders nothing there. Also used in the status-bar column (TopBarMobile).
export function MobileMenuButton({ expandSecondaryBar, style }) {
    const dispatch = useDispatch()
    const themeName = useSelector(state => state.loggedUser.themeName)
    const sidebarDocked = useSelector(state => state.sidebarDocked)
    const theme = getTheme(Themes, themeName, 'TopBarMobile.TopBarMobileStatisticArea')

    // A toggle: in the iPhone Duo's status-bar column the button stays visible beside the open drawer,
    // and a second press closes it again (2026-12-14). DismissibleModal leaves presses on it alone.
    const toggleSideBar = e => {
        e?.preventDefault()
        const { showWebSideBar, smallScreenNavigation } = store.getState()
        if (smallScreenNavigation && showWebSideBar?.visible) {
            dispatch(hideWebSideBar())
            return
        }
        dispatch(setShowWebSideBar())
        if (store.getState().expandedNavPicker) expandSecondaryBar?.()
    }

    if (sidebarDocked) return null
    return (
        <TouchableOpacity
            style={[localStyle.menu, style]}
            onPress={toggleSideBar}
            accessible={false}
            testID="top-bar-menu-button"
        >
            <Icon name={'menu'} size={24} color={theme.menuIcon} />
        </TouchableOpacity>
    )
}

export default function TopBarMobileStatisticArea({ expandSecondaryBar, showMenu = true }) {
    const isAnonymous = useSelector(state => state.loggedUser.isAnonymous)

    return (
        <View style={localStyle.container}>
            {showMenu && <MobileMenuButton expandSecondaryBar={expandSecondaryBar} />}

            {/* AT-3044: Gold stays top left on every phone width, also on narrow (compact) ones. */}
            {!isAnonymous && <GoldArea containerStyle={localStyle.gold} />}
        </View>
    )
}

const localStyle = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        overflow: 'hidden',
        flexShrink: 1,
        minWidth: 0,
    },
    menu: {
        alignItems: 'center',
        justifyContent: 'center',
        width: 28,
        height: 28,
        marginRight: 8,
        overflow: 'hidden',
    },
    gold: {
        // Last item before the centred Home button: no trailing margin, and allowed to shrink.
        marginRight: 0,
        flexShrink: 1,
        minWidth: 0,
    },
})
