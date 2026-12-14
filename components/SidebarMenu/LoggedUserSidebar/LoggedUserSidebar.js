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

    const handleMouseEnter = e => {
        dispatch(setHoverSidebar(true))
    }

    const handleMouseLeave = e => {
        dispatch(setHoverSidebar(false))
    }

    // A touch screen never sends the mouseleave that ends the float (touchFloatDismiss.js).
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
            onMouseEnter={!sidebarExpanded && !smallScreenNavigation && !sidebarHovered ? handleMouseEnter : undefined}
            onMouseLeave={!sidebarExpanded && !smallScreenNavigation && sidebarHovered ? handleMouseLeave : undefined}
        >
            <LoggedUserSidebarHeader expanded={expanded} navigation={navigation} scrollView={scrollView} />
            <LoggedUserSidebarBody expanded={expanded} navigation={navigation} scrollView={scrollView} />
        </Animated.View>
    )
}
