import React, { useEffect, useRef, useState } from 'react'
import v4 from 'uuid/v4'
import { StyleSheet, View } from 'react-native'
import { useSelector, useDispatch } from 'react-redux'

import LoadingData from '../UIComponents/LoadingData'
import CustomSideMenu from '../SidebarMenu/CustomSideMenu'
import TopBarColumn from '../TopBar/TopBarColumn'
import DetailViewStatusColumn from '../TopBar/StatusColumn/DetailViewStatusColumn'
import Header from './ChatDV/Header'
import NavigationBar from '../NavigationBar/NavigationBar'
import { DV_TAB_CHAT_BOARD, DV_TAB_CHAT_NOTE, DV_TAB_CHAT_PROPERTIES } from '../../utils/TabNavigationConstants'
import ChatBoard from './ChatDV/ChatBoard'
import CustomScrollView from '../UIControls/CustomScrollView'
import PropertiesView from './ChatDV/Properties/PropertiesView'
import NoteIntegration from '../NoteIntegration/NoteIntegration'
import SharedHelper from '../../utils/SharedHelper'
import {
    navigateToAllProjectsTasks,
    resetFloatPopup,
    setNavigationRoute,
    setShowAccessDeniedPopup,
    storeCurrentUser,
} from '../../redux/actions'
import store from '../../redux/store'
import { PROJECT_TYPE_SHARED } from '../SettingsView/ProjectsSettings/ProjectsSettings'
import NavigationService from '../../utils/NavigationService'
import { FEED_PUBLIC_FOR_ALL } from '../Feeds/Utils/FeedsConstants'
import usePrivateProject from '../../hooks/usePrivateProject'
import useMarkObjectUpdatesRead from '../../hooks/useMarkObjectUpdatesRead'
import GoldAnimationsContainer from '../RootView/GoldAnimationsContainer'
import { watchChat } from '../../utils/backends/Chats/chatsFirestore'
import { unwatch } from '../../utils/backends/firestore'
import { SIDEBAR_MENU_COLLAPSED_WIDTH, CONTENT_MARGIN, CONTENT_MARGIN_TABLET } from '../styles/global'
import useCollapsibleSidebar from '../SidebarMenu/Collapsible/UseCollapsibleSidebar'
import useResetDetailedViewScroll from '../../hooks/useResetDetailedViewScroll'

import { themed } from '../../Themes/colorMode'

const ChatDetailedView = ({ navigation }) => {
    const dispatch = useDispatch()
    const loggedUser = useSelector(state => state.loggedUser)
    const showWebSideBar = useSelector(state => state.showWebSideBar)
    const mobile = useSelector(state => state.smallScreenNavigation)
    const isMiddleScreen = useSelector(state => state.isMiddleScreen)
    const selectedTab = useSelector(state => state.selectedNavItem)

    const navigationTabs = [DV_TAB_CHAT_BOARD, DV_TAB_CHAT_PROPERTIES, DV_TAB_CHAT_NOTE]
    const projectId = navigation.getParam('projectId', {})
    const [chat, setChat] = useState(navigation.getParam('chat', {}))
    const [isFullscreen, setFullscreen] = useState(false)
    const [assistantId, setAssistantId] = useState(chat?.assistantId || '')
    const CustomView = selectedTab === DV_TAB_CHAT_BOARD || selectedTab === DV_TAB_CHAT_NOTE ? View : CustomScrollView
    const scrollRef = useRef()
    useResetDetailedViewScroll(selectedTab, scrollRef)
    // Members get the full tabbed view; shared-resource viewers (anonymous + logged-in non-members)
    // are locked to the specifically shared chat board.
    const accessGranted = SharedHelper.accessGranted(loggedUser, projectId)
    usePrivateProject(projectId)
    useMarkObjectUpdatesRead(projectId, chat?.id)

    const { overlay } = useCollapsibleSidebar()

    const redirectOut = showAccessDeniedModal => {
        if (loggedUser.isAnonymous) {
            SharedHelper.redirectToPrivateResource()
        } else {
            const { selectedTypeOfProject } = store.getState()
            NavigationService.navigate('Root')
            dispatch([resetFloatPopup(), navigateToAllProjectsTasks()])
            if (selectedTypeOfProject !== PROJECT_TYPE_SHARED && showAccessDeniedModal)
                dispatch(setShowAccessDeniedPopup(true))
        }
    }

    const checkIfIsPrivateChat = isPublicFor => {
        const isPrivateForUser =
            !isPublicFor.includes(FEED_PUBLIC_FOR_ALL) &&
            (loggedUser.isAnonymous || !isPublicFor.includes(loggedUser.uid))
        return isPrivateForUser
    }

    const updateChat = chatUpdated => {
        if (chatUpdated) {
            const isPrivateForUser = checkIfIsPrivateChat(chatUpdated.isPublicFor)
            if (isPrivateForUser) {
                redirectOut(true)
            } else {
                setChat(chatUpdated)
                setAssistantId(chatUpdated.assistantId || '')
            }
        } else {
            // A project move navigates this mounted detail screen to the new project before
            // deleting the source document. Ignore the old watcher's final delete event.
            if (navigation.getParam('projectId', {}) === projectId) redirectOut(false)
        }
    }

    useEffect(() => {
        const { currentUser, loggedUser } = store.getState()
        if (!!currentUser.recorderUserId || !!currentUser.temperature) {
            dispatch(storeCurrentUser(loggedUser))
        }
    }, [])

    useEffect(() => {
        dispatch(setNavigationRoute('ChatDetailedView'))
    }, [])

    useEffect(() => {
        if (chat) {
            const isPrivateForUser = checkIfIsPrivateChat(chat.isPublicFor)
            if (isPrivateForUser) redirectOut(true)
        }
    }, [])

    useEffect(() => {
        const watcherKey = v4()
        watchChat(projectId, chat.id, watcherKey, updateChat)
        return () => {
            unwatch(watcherKey)
        }
    }, [projectId, chat.id])

    return (
        <View style={localStyles.container}>
            <LoadingData />

            {((!loggedUser.isAnonymous && !mobile) || (mobile && showWebSideBar.visible)) && (
                <CustomSideMenu navigation={navigation} isWeb />
            )}
            <TopBarColumn>
                <CustomView
                    ref={scrollRef}
                    style={[
                        localStyles.scrollPanel,
                        mobile ? localStyles.scrollPanelMobile : isMiddleScreen && localStyles.scrollPanelTablet,
                        overlay && { marginLeft: SIDEBAR_MENU_COLLAPSED_WIDTH },
                    ]}
                >
                    <DetailViewStatusColumn
                        enabled={!isFullscreen || selectedTab === DV_TAB_CHAT_BOARD}
                        actionCount={isFullscreen ? 1 : 4}
                        withPrimary={selectedTab === DV_TAB_CHAT_BOARD && accessGranted}
                    >
                        <View style={{ flexDirection: 'column', flex: 1 }}>
                            <Header
                                navigation={navigation}
                                projectId={projectId}
                                chat={chat}
                                assistantId={assistantId}
                                setAssistantId={setAssistantId}
                                isFullscreen={isFullscreen}
                                setFullscreen={setFullscreen}
                            />

                            <View style={{ flex: 1 }}>
                                {!isFullscreen && accessGranted && (
                                    <View style={mobile ? localStyles.navigationBar : undefined}>
                                        <NavigationBar isSecondary tabs={navigationTabs} />
                                    </View>
                                )}

                                {(() => {
                                    switch (selectedTab) {
                                        case DV_TAB_CHAT_BOARD:
                                            return (
                                                <ChatBoard
                                                    chat={chat}
                                                    projectId={projectId}
                                                    chatTitle={chat?.title}
                                                    members={chat?.usersFollowing}
                                                    assistantId={assistantId}
                                                    setAssistantId={setAssistantId}
                                                    objectType={'chats'}
                                                    isFullscreen={isFullscreen}
                                                    setFullscreen={setFullscreen}
                                                />
                                            )
                                        case DV_TAB_CHAT_PROPERTIES:
                                            return <PropertiesView chat={chat} projectId={projectId} />
                                        case DV_TAB_CHAT_NOTE:
                                            return (
                                                <NoteIntegration
                                                    project={{ id: projectId }}
                                                    noteId={chat?.noteId}
                                                    objectId={chat.id}
                                                    objectName={chat.title}
                                                    objectPrivacy={chat.isPublicFor}
                                                    isFullscreen={isFullscreen}
                                                    setFullscreen={setFullscreen}
                                                    objectType="topics"
                                                    object={chat}
                                                    creatorId={chat.creatorId}
                                                />
                                            )
                                    }
                                })()}
                            </View>
                        </View>
                    </DetailViewStatusColumn>
                </CustomView>
            </TopBarColumn>
            {!mobile && loggedUser.isAnonymous && <CustomSideMenu navigation={navigation} isWeb />}
            <GoldAnimationsContainer />
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flex: 1,
        flexDirection: 'row',
        backgroundColor: themed.Surface,
    },
    scrollPanel: {
        flex: 1,
        flexDirection: 'column',
        backgroundColor: themed.Surface,
        paddingHorizontal: CONTENT_MARGIN,
    },
    scrollPanelMobile: {
        paddingHorizontal: 16,
    },
    scrollPanelTablet: {
        paddingHorizontal: CONTENT_MARGIN_TABLET,
    },
    navigationBar: {
        marginHorizontal: -16,
    },
})

export default ChatDetailedView
