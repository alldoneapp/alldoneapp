import React, { useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'
import v4 from 'uuid/v4'

import Header from './Header/Header'
import BackButton from './Header/BackButton'
import CustomSideMenu from '../SidebarMenu/CustomSideMenu'
import TopBarColumn from '../TopBar/TopBarColumn'
import NavigationBar from '../NavigationBar/NavigationBar'
import {
    navigateToAllProjectsTasks,
    resetFloatPopup,
    setNavigationRoute,
    setSelectedNavItem,
    setSelectedSidebarTab,
    setShowAccessDeniedPopup,
    storeCurrentUser,
} from '../../redux/actions'
import CustomScrollView from '../UIControls/CustomScrollView'
import {
    DV_TAB_ASSISTANT_BACKLINKS,
    DV_TAB_ASSISTANT_CHAT,
    DV_TAB_ASSISTANT_CUSTOMIZATIONS,
    DV_TAB_ASSISTANT_WORKFLOW,
    DV_TAB_ASSISTANT_NOTE,
    DV_TAB_ASSISTANT_UPDATES,
    DV_TAB_ROOT_TASKS,
} from '../../utils/TabNavigationConstants'
import { watchAssistant } from '../../utils/backends/Assistants/assistantsFirestore'
import { getProjectData, unwatch } from '../../utils/backends/firestore'
import AssistantCustomizations from './Customizations/AssistantCustomizations'
import ProjectHelper from '../SettingsView/ProjectsSettings/ProjectHelper'
import { PROJECT_TYPE_SHARED } from '../SettingsView/ProjectsSettings/ProjectsSettings'
import store from '../../redux/store'
import LoadingData from '../UIComponents/LoadingData'
import BacklinksView from '../BacklinksView/BacklinksView'
import { LINKED_OBJECT_TYPE_ASSISTANT } from '../../utils/LinkingHelper'
import NoteIntegration from '../NoteIntegration/NoteIntegration'
import { FEED_PUBLIC_FOR_ALL } from '../Feeds/Utils/FeedsConstants'
import ChatBoard from '../ChatsView/ChatDV/ChatBoard'
import RootViewFeedsAssistant from '../Feeds/RootViewFeedsAssistant'
import { GLOBAL_PROJECT_ID } from '../AdminPanel/Assistants/assistantsHelper'
import useCollapsibleSidebar from '../SidebarMenu/Collapsible/UseCollapsibleSidebar'
import { SIDEBAR_MENU_COLLAPSED_WIDTH, CONTENT_MARGIN, CONTENT_MARGIN_TABLET } from '../styles/global'
import WorkflowView from '../WorkflowView/WorkflowView'
import useResetDetailedViewScroll from '../../hooks/useResetDetailedViewScroll'
import useMarkObjectUpdatesRead from '../../hooks/useMarkObjectUpdatesRead'

import { themed } from '../../Themes/colorMode'

export default function AssistantDetailedView({ navigation }) {
    const assistantId = navigation.getParam('assistantId', undefined)
    const projectId = navigation.getParam('projectId', undefined)
    useMarkObjectUpdatesRead(projectId, assistantId)

    const dispatch = useDispatch()
    const selectedNavItem = useSelector(state => state.selectedNavItem)
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    // Phones: the sidebar the top bar's menu button opens, as in RootView.
    const showWebSideBar = useSelector(state => state.showWebSideBar)
    const isMiddleScreen = useSelector(state => state.isMiddleScreen)
    const loggedUser = useSelector(state => state.loggedUser)
    const administratorUserId = useSelector(state => state.administratorUser.uid)
    const [assistant, setAssistant] = useState(null)
    const [projectOriginId, setProjectOriginId] = useState('')
    const [isFullscreen, setFullscreen] = useState(false)
    const scrollRef = useRef()
    useResetDetailedViewScroll(selectedNavItem, scrollRef)

    const isGlobalAsisstant = projectId !== projectOriginId
    const isInGlobalProject = projectId === GLOBAL_PROJECT_ID
    const canManageWorkflow =
        !isInGlobalProject &&
        !isGlobalAsisstant &&
        !loggedUser.isAnonymous &&
        Array.isArray(loggedUser.realProjectIds) &&
        loggedUser.realProjectIds.includes(projectId)

    const navigationTabs = [DV_TAB_ASSISTANT_CUSTOMIZATIONS]
    if (canManageWorkflow) navigationTabs.push(DV_TAB_ASSISTANT_WORKFLOW)
    if (!isInGlobalProject) navigationTabs.push(DV_TAB_ASSISTANT_BACKLINKS)
    if (!isInGlobalProject && !isGlobalAsisstant) navigationTabs.push(DV_TAB_ASSISTANT_NOTE)
    if (!isInGlobalProject && !isGlobalAsisstant) navigationTabs.push(DV_TAB_ASSISTANT_CHAT)
    if (!isInGlobalProject && !isGlobalAsisstant) navigationTabs.push(DV_TAB_ASSISTANT_UPDATES)

    const accessGranted = !isInGlobalProject || (!loggedUser.isAnonymous && loggedUser.uid === administratorUserId)

    const { overlay } = useCollapsibleSidebar()

    const updateAssistant = assistantUpdated => {
        if (assistantUpdated) {
            setAssistant(assistantUpdated)
        } else {
            const { selectedTypeOfProject } = store.getState()

            navigation.navigate('Root')
            if (selectedTypeOfProject === PROJECT_TYPE_SHARED) {
                dispatch([resetFloatPopup(), navigateToAllProjectsTasks()])
            } else {
                dispatch([resetFloatPopup(), setShowAccessDeniedPopup(true), navigateToAllProjectsTasks()])
            }
        }
    }

    const loadProjectAnddAssistantData = async watcherKey => {
        let projectOriginId = projectId
        if (!isInGlobalProject) {
            const project = await getProjectData(projectId)
            if (project.globalAssistantIds.includes(assistantId)) projectOriginId = GLOBAL_PROJECT_ID
        }
        watchAssistant(projectOriginId, assistantId, watcherKey, updateAssistant)
        setProjectOriginId(projectOriginId)
    }

    useEffect(() => {
        if (accessGranted) {
            const watcherKey = v4()
            loadProjectAnddAssistantData(watcherKey)
            return () => {
                unwatch(watcherKey)
            }
        }
    }, [accessGranted, assistantId, projectId])

    useEffect(() => {
        const { currentUser, loggedUser } = store.getState()
        if (!!currentUser.recorderUserId || !!currentUser.temperature) {
            dispatch(storeCurrentUser(loggedUser))
        }
    }, [])

    useEffect(() => {
        if (accessGranted && projectOriginId) {
            const tab = navigationTabs.includes(selectedNavItem) ? selectedNavItem : DV_TAB_ASSISTANT_CUSTOMIZATIONS
            dispatch(setSelectedNavItem(tab))
        }
    }, [projectOriginId, accessGranted, selectedNavItem])

    useEffect(() => {
        if (accessGranted) {
            dispatch(setNavigationRoute('AssistantDetailedView'))
        } else {
            navigation.navigate('Root')
            dispatch([resetFloatPopup(), setSelectedSidebarTab(DV_TAB_ROOT_TASKS), setShowAccessDeniedPopup(true)])
        }
    }, [accessGranted])

    const linkedParentObject = {
        type: LINKED_OBJECT_TYPE_ASSISTANT,
        id: assistantId,
        idsField: 'linkedParentAssistantIds',
    }

    //check here
    const globalProject = { id: GLOBAL_PROJECT_ID }
    const project = isInGlobalProject ? globalProject : ProjectHelper.getProjectById(projectId)

    const CustomView =
        selectedNavItem === DV_TAB_ASSISTANT_NOTE || selectedNavItem === DV_TAB_ASSISTANT_CHAT ? View : CustomScrollView

    return (
        <View style={localStyles.container}>
            {(!smallScreenNavigation || showWebSideBar.visible) && <CustomSideMenu navigation={navigation} isWeb />}
            <TopBarColumn>
                {!!assistant && !!projectOriginId && (
                    <View style={{ flex: 1 }}>
                        {!smallScreenNavigation && !isMiddleScreen && <BackButton assistant={assistant} />}

                        <CustomView
                            ref={scrollRef}
                            style={[
                                localStyles.scrollPanel,
                                smallScreenNavigation
                                    ? localStyles.scrollPanelMobile
                                    : isMiddleScreen && localStyles.scrollPanelTablet,
                                overlay && { marginLeft: SIDEBAR_MENU_COLLAPSED_WIDTH },
                            ]}
                        >
                            <View style={{ backgroundColor: themed.Surface, flex: 1 }}>
                                {(!isFullscreen || selectedNavItem !== DV_TAB_ASSISTANT_NOTE) && (
                                    <Header
                                        isGlobalAsisstant={isGlobalAsisstant}
                                        projectId={projectOriginId}
                                        projectDetailedId={projectId}
                                        assistant={assistant}
                                        navigation={navigation}
                                        isFullscreen={isFullscreen}
                                        setFullscreen={setFullscreen}
                                    />
                                )}
                                <View style={{ flex: 1 }}>
                                    {!isFullscreen && (
                                        <View style={smallScreenNavigation ? localStyles.navigationBar : undefined}>
                                            <NavigationBar
                                                taskDetail
                                                isSecondary
                                                tabs={navigationTabs}
                                                style={{ height: 56 }}
                                            />
                                        </View>
                                    )}

                                    {(() => {
                                        switch (selectedNavItem) {
                                            case DV_TAB_ASSISTANT_CUSTOMIZATIONS:
                                                return (
                                                    <AssistantCustomizations
                                                        projectDetailedId={projectId}
                                                        projectId={projectOriginId}
                                                        assistant={assistant}
                                                        isGlobalAsisstant={isGlobalAsisstant}
                                                        isInGlobalProject={isInGlobalProject}
                                                        isAdmin={loggedUser.uid === administratorUserId}
                                                    />
                                                )
                                            case DV_TAB_ASSISTANT_WORKFLOW:
                                                return (
                                                    <WorkflowView
                                                        user={assistant}
                                                        projectIndex={project.index}
                                                        projectId={projectId}
                                                        ownerType="assistant"
                                                    />
                                                )
                                            case DV_TAB_ASSISTANT_BACKLINKS:
                                                return (
                                                    <BacklinksView
                                                        project={project}
                                                        linkedParentObject={linkedParentObject}
                                                        externalStyle={{ marginHorizontal: 0 }}
                                                    />
                                                )
                                            case DV_TAB_ASSISTANT_NOTE:
                                                return (
                                                    <NoteIntegration
                                                        project={project}
                                                        noteId={assistant.noteIdsByProject[projectId]}
                                                        objectId={assistant.uid}
                                                        objectName={assistant.displayName}
                                                        objectPrivacy={[FEED_PUBLIC_FOR_ALL]}
                                                        isFullscreen={isFullscreen}
                                                        setFullscreen={setFullscreen}
                                                        objectType="assistants"
                                                        object={assistant}
                                                        creatorId={assistant.creatorId}
                                                        isInGlobalProject={isInGlobalProject}
                                                    />
                                                )
                                            case DV_TAB_ASSISTANT_CHAT:
                                                return (
                                                    <ChatBoard
                                                        chat={{ id: assistant.uid, type: 'assistants' }}
                                                        projectId={project.id}
                                                        chatTitle={assistant.displayName}
                                                        assistantId={assistant.uid}
                                                        objectType={'assistants'}
                                                        isFullscreen={isFullscreen}
                                                        setFullscreen={setFullscreen}
                                                    />
                                                )
                                            case DV_TAB_ASSISTANT_UPDATES:
                                                return (
                                                    <RootViewFeedsAssistant
                                                        projectId={project.id}
                                                        assistant={assistant}
                                                    />
                                                )
                                        }
                                    })()}
                                </View>
                            </View>
                        </CustomView>
                    </View>
                )}
            </TopBarColumn>
            <LoadingData />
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
