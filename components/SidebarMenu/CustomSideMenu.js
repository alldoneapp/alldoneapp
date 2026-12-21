import React, { useContext, useEffect, useRef } from 'react'
import { Animated, Dimensions, StyleSheet, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'

import { setWebSideBarLayout } from '../../redux/actions'
import { SIDEBAR_MENU_COLLAPSED_WIDTH, SIDEBAR_MENU_WIDTH, SIDEBAR_ROW_HEIGHT } from '../styles/global'
import { getTheme } from '../../Themes/Themes'
import { Themes } from './Themes/index'
import CollapseButton from './ProjectFolding/Common/CollapseButton'
import useCollapsibleSidebar from './Collapsible/UseCollapsibleSidebar'
import LoggedUserSidebar from './LoggedUserSidebar/LoggedUserSidebar'
import AnonymousUserSidebar from './AnonymousUserSidebar/AnonymousUserSidebar'
import Backdrop from './Backdrop'
import { AnnaShellSidebarContext } from '../Anna/AnnaShellSidebarContext'

// AT-3121: while AnnaShell draws the sidebar left of the chat, the screens in its workspace leave
// theirs out, so there is only one.
export default function CustomSideMenu(props) {
    const shellDrawsSidebar = useContext(AnnaShellSidebarContext)
    return shellDrawsSidebar ? null : <SideMenu {...props} />
}

function SideMenu({ navigation }) {
    const dispatch = useDispatch()
    // Docked beside the phone layout (responsiveLayout.js) the sidebar sits in the row like the desktop
    // one, without the drawer's backdrop, and the content beside it narrows.
    const floating = useSelector(state => state.smallScreenNavigation && !state.sidebarDocked)
    const isAnonymous = useSelector(state => state.loggedUser.isAnonymous)
    const themeName = useSelector(state => state.loggedUser.themeName)

    const { expanded, overlay } = useCollapsibleSidebar()

    const customSideMenu = useRef()
    const floatingWidth = useRef(new Animated.Value(0)).current

    const theme = getTheme(Themes, themeName, 'CustomSideMenu')
    const backdropStl = floating ? [styles.backdrop, theme.backdrop] : theme.backdropDesktop
    const backdropOverlayStl = [styles.backdropOverlay, { width: floatingWidth }]
    const floatingContainerStl = floating
        ? [styles.floatingContainer, { width: floatingWidth }, theme.floatingContainer]
        : overlay
          ? [
                styles.overlayContainer,
                expanded && styles.overlayExpanded,
                { width: floatingWidth },
                theme.overlayContainer,
            ]
          : [styles.container, theme.container, { width: floatingWidth }]

    useEffect(() => {
        const targetWidth = expanded ? SIDEBAR_MENU_WIDTH : SIDEBAR_MENU_COLLAPSED_WIDTH
        dispatch(
            setWebSideBarLayout({
                x: 0,
                y: 0,
                width: targetWidth,
                height: Dimensions.get('window').height,
            })
        )
        Animated.timing(floatingWidth, {
            toValue: targetWidth,
            duration: 100,
            // width is a layout prop, so the native driver cannot drive it.
            useNativeDriver: false,
        }).start()
    }, [expanded])

    return (
        <>
            <Animated.View ref={customSideMenu} style={[backdropStl, overlay && backdropOverlayStl]}>
                {floating && <Backdrop />}
                {isAnonymous ? (
                    <AnonymousUserSidebar containerStyle={floatingContainerStl} />
                ) : (
                    <LoggedUserSidebar
                        containerStyle={floatingContainerStl}
                        expanded={expanded}
                        navigation={navigation}
                    />
                )}
                <CollapseButton targetWidth={floatingWidth} />
            </Animated.View>
        </>
    )
}

// The sidebar body ends exactly where the "Collapse sidebar" row (CollapseButton, SIDEBAR_ROW_HEIGHT
// high, absolute at the bottom) starts. AT-3338: a hard-coded 56px outlived the row's move to 48px and
// left an 8px strip between them, where the floating row's upward shadow showed as a dark bar that
// looked like a horizontal scrollbar.
const SIDEBAR_BODY_HEIGHT = `calc(100% - ${SIDEBAR_ROW_HEIGHT}px)`

const styles = StyleSheet.create({
    container: {
        height: SIDEBAR_BODY_HEIGHT,
        width: SIDEBAR_MENU_WIDTH,
        zIndex: 10,
        overflow: 'hidden',
    },
    floatingContainer: {
        height: SIDEBAR_BODY_HEIGHT,
        position: 'absolute',
        zIndex: 10,
        boxShadow: '0px -16px 16px rgba(0,0,0,0.56)',
        elevation: 3,
        overflow: 'hidden',
    },
    overlayContainer: {
        height: SIDEBAR_BODY_HEIGHT,
        position: 'absolute',
        left: 0,
        zIndex: 100,
        overflow: 'hidden',
    },
    overlayExpanded: {
        boxShadow: '0px -16px 16px rgba(0,0,0,0.56)',
    },
    backdrop: {
        width: '100%',
        height: '100%',
        position: 'absolute',
        zIndex: 5,
    },
    backdropOverlay: {
        height: '100%',
        position: 'absolute',
        left: 0,
        top: 0,
        zIndex: 10000,
        overflow: 'hidden',
    },
})
