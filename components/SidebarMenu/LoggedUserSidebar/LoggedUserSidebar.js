import React, { useEffect, useRef } from 'react'
import { Animated } from 'react-native'
import { useSelector, useDispatch } from 'react-redux'
import { useSidebarShownExpanded } from '../Collapsible/UseCollapsibleSidebar'

import LoggedUserSidebarHeader from './LoggedUserSidebarHeader'
import LoggedUserSidebarBody from './LoggedUserSidebarBody'
import { setHoverSidebar } from '../../../redux/actions'
import { listenForTouchFloatDismiss } from './touchFloatDismiss'

export default function LoggedUserSidebar({ navigation, expanded, containerStyle }) {
    const dispatch = useDispatch()
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const sidebarHovered = useSelector(state => state.sidebarHovered)
    const sidebarExpanded = useSidebarShownExpanded()
    const scrollView = useRef()

    // A tap can synthesize mouseenter after pointerdown, before the float's dismiss listener exists.
    // Only a mouse or trackpad should open the rail. Let touch presses reach the collapsed icons.
    const canHover = !sidebarExpanded && !smallScreenNavigation
    const handlePointerEnter = event => {
        if (event.pointerType === 'mouse') dispatch(setHoverSidebar(true))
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
