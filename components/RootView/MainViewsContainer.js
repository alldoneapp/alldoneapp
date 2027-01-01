import React, { useContext } from 'react'
import { View, StyleSheet } from 'react-native'
import { useSelector } from 'react-redux'

import { createLazyScreen } from '../LazyScreen/LazyScreen'
import MainTasksView from '../TaskListView/MainTasksView'
import {
    DV_TAB_ROOT_CONTACTS,
    DV_TAB_ROOT_GOALS,
    DV_TAB_ROOT_NOTES,
    DV_TAB_ROOT_TASKS,
    DV_TAB_ROOT_UPDATES,
    DV_TAB_ROOT_CHATS,
    DV_TAB_ROOT_WIKI,
    DV_TAB_ROOT_ARTIFACTS,
} from '../../utils/TabNavigationConstants'
import CustomScrollView from '../UIControls/CustomScrollView'
import useCollapsibleSidebar from '../SidebarMenu/Collapsible/UseCollapsibleSidebar'
import { SIDEBAR_MENU_COLLAPSED_WIDTH } from '../styles/global'
import RootSectionNavigation from './RootSectionNavigation'
import { checkIfSelectedAllProjects } from '../SettingsView/ProjectsSettings/ProjectHelper'
import ConnectionStatusChip from '../TopBar/ConnectionStatusChip'
import { showConnectionChipBelowHeader } from '../TopBar/connectionChipPlacement'
import { hasStatusColumn } from '../TopBar/StatusColumn/statusColumnLayout'
import AnnaTopStripContext from '../Anna/AnnaTopStripContext'
import { getSafeAreaInsets } from '../../utils/safeAreaInsets'
import useWindowSize from '../../utils/useWindowSize'
import FloatingAddTaskButton from '../TaskListView/FloatingAddTaskButton'
import ChatsEmailConnectionStatus from '../ChatsView/ChatsEmailConnectionStatus'
import { isSectionsTopSidebarNavigation } from '../../utils/SidebarNavigationModes'

// The task board is the start screen; the other sections load when first opened.
const ContactsView = createLazyScreen('ContactsView')
const GoalsView = createLazyScreen('GoalsView')
const RootViewFeedsGlobalProject = createLazyScreen('RootViewFeedsGlobalProject')
const NotesView = createLazyScreen('NotesView')
const ChatsView = createLazyScreen('ChatsView')
const WikiView = createLazyScreen('WikiView')
const ArtifactsView = createLazyScreen('ArtifactsView')

// AT-3121: the All projects screens that start with AllProjectsLine. In the "Anna on top" sidebar that
// line carries the section card below itself, as a project's line does, so it is not drawn above.
const TABS_WITH_ALL_PROJECTS_LINE = [
    DV_TAB_ROOT_TASKS,
    DV_TAB_ROOT_GOALS,
    DV_TAB_ROOT_NOTES,
    DV_TAB_ROOT_CONTACTS,
    DV_TAB_ROOT_CHATS,
    DV_TAB_ROOT_ARTIFACTS,
    DV_TAB_ROOT_WIKI,
]

export const isMainViewScrollEnabled = state => !(state.smallScreen && state.showFloatPopup > 0)

// Children pinned over the scrolling viewport: the add-task button, the Chats
// email connection status overlay, and — where the header has no room for it —
// the connection status overlay.
const getFixedChildren = (selectedTab, showConnectionOverlay) => {
    const addTaskButton = selectedTab === DV_TAB_ROOT_TASKS ? <FloatingAddTaskButton /> : null
    const emailConnectionStatus = selectedTab === DV_TAB_ROOT_CHATS ? <ChatsEmailConnectionStatus /> : null
    const connectionOverlay = showConnectionOverlay ? <ConnectionStatusChip overlay /> : null
    if (!addTaskButton && !emailConnectionStatus && !connectionOverlay) return null
    return (
        <>
            {connectionOverlay}
            {emailConnectionStatus}
            {addTaskButton}
        </>
    )
}

// Anna's top strip carries the status itself, so a pill below it would say it twice (AT-3449). Only in the
// iPhone Duo's status-bar column its buttons leave no room for one (AnnaTopStrip).
const useStripShowsConnection = () => {
    const underStrip = useContext(AnnaTopStripContext)
    useWindowSize()
    return underStrip && !hasStatusColumn(getSafeAreaInsets().right)
}

export default function MainViewsContainer() {
    const selectedTab = useSelector(state => state.selectedSidebarTab)
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const enableScroll = useSelector(isMainViewScrollEnabled)
    // smallScreen is the <= 970px content breakpoint, which covers phone, tablet,
    // and compact desktop layouts. React Native Web blocks touch/wheel events here.
    // The connection chip uses its own, narrower band (AT-2426) — see
    // `showConnectionChipBelowHeader`. There it floats over the top of the viewport
    // instead of taking a row of the content, so a slow or lost connection never
    // shifts the list.
    const chipBelowHeader = useSelector(showConnectionChipBelowHeader)
    const stripShowsConnection = useStripShowsConnection()

    const { overlay } = useCollapsibleSidebar()
    const annaOnTop = useSelector(state => isSectionsTopSidebarNavigation(state.loggedUser?.sidebarNavigationMode))
    const inAllProjects = checkIfSelectedAllProjects(selectedProjectIndex)
    const lineCarriesNavigation = annaOnTop && TABS_WITH_ALL_PROJECTS_LINE.includes(selectedTab)
    const showGlobalRootSectionNavigation = inAllProjects && !lineCarriesNavigation

    return (
        <CustomScrollView
            nativeID="main-task-list-viewport"
            style={[localStyles.subContainer, overlay && { marginLeft: SIDEBAR_MENU_COLLAPSED_WIDTH }]}
            scrollEnabled={enableScroll}
            fixedChildren={getFixedChildren(selectedTab, chipBelowHeader && !stripShowsConnection)}
        >
            <View>
                {showGlobalRootSectionNavigation && <RootSectionNavigation />}
                {/* The gap the card's own top padding left above the All projects line, as above a
                    project's line. */}
                {inAllProjects && lineCarriesNavigation && <View style={localStyles.allProjectsTopGap} />}
                {(() => {
                    switch (selectedTab) {
                        case DV_TAB_ROOT_TASKS:
                            return <MainTasksView />
                        case DV_TAB_ROOT_NOTES:
                            return <NotesView />
                        case DV_TAB_ROOT_GOALS:
                            return <GoalsView />
                        case DV_TAB_ROOT_CONTACTS:
                            return <ContactsView />
                        case DV_TAB_ROOT_CHATS:
                            return <ChatsView />
                        case DV_TAB_ROOT_UPDATES:
                            return <RootViewFeedsGlobalProject />
                        case DV_TAB_ROOT_WIKI:
                            return <WikiView />
                        case DV_TAB_ROOT_ARTIFACTS:
                            return <ArtifactsView />
                    }
                })()}
            </View>
        </CustomScrollView>
    )
}

const localStyles = StyleSheet.create({
    allProjectsTopGap: {
        height: 24,
    },
    subContainer: {
        flex: 1,
    },
})
