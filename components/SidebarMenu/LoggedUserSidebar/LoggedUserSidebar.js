import React, { useEffect, useRef } from 'react'
import { Animated } from 'react-native'
import { useSelector, useDispatch } from 'react-redux'
import { useSidebarShownExpanded } from '../Collapsible/UseCollapsibleSidebar'

import LoggedUserSidebarHeader from './LoggedUserSidebarHeader'
import LoggedUserSidebarBody from './LoggedUserSidebarBody'
import { setHoverSidebar } from '../../../redux/actions'
import { isCapacitorIosShell } from '../../../utils/CapacitorShell'
import { listenForTouchFloatDismiss } from './touchFloatDismiss'

export default function LoggedUserSidebar({ navigation, expanded, containerStyle }) {
    const dispatch = useDispatch()
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const sidebarHovered = useSelector(state => state.sidebarHovered)
    const sidebarExpanded = useSidebarShownExpanded()
    const scrollView = useRef()

    // A mouse event can arrive after the tap has already switched between Anna and the app.
    // Only allow hover on a browser whose primary input supports it (AT-3282).
    const canHover = !sidebarExpanded && !smallScreenNavigation
    const handlePointerEnter = event => {
        if (event.pointerType !== 'mouse' || isCapacitorIosShell() || window.matchMedia?.('(hover: none)').matches)
            return
        dispatch(setHoverSidebar(true))
    }

    const handlePointerLeave = event => {
        if (event.pointerType === 'mouse') dispatch(setHoverSidebar(false))
    }

    // A user can still switch to touch while the mouse is over the sidebar.
    useEffect(() => {
        if (!sidebarHovered) return
        return listenForTouchFloatDismiss(
            () => document.getElementById('app-sidebar'),
            () => dispatch(setHoverSidebar(false))
        )
    }, [sidebarHovered, dispatch])

    return (
        <Animated.View
            nativeID="app-sidebar"
            style={containerStyle}
            onPointerEnter={canHover && !sidebarHovered ? handlePointerEnter : undefined}
            onPointerLeave={canHover && sidebarHovered ? handlePointerLeave : undefined}
        >
            <LoggedUserSidebarHeader expanded={expanded} navigation={navigation} scrollView={scrollView} />
            <LoggedUserSidebarBody expanded={expanded} navigation={navigation} scrollView={scrollView} />
        </Animated.View>
    )
}
