import React, { useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Header from './Header/Header'
import NavigationBar from '../NavigationBar/NavigationBar'
import {
    resetFloatPopup,
    setAssignee,
    setNavigationRoute,
    setScreenDimensions,
    setSelectedNavItem,
    setSelectedSidebarTab,
    setTaskInDetailView,
    setShowAccessDeniedPopup,
    storeCurrentUser,
    unsetSharedMode,
    navigateToAllProjectsTasks,
} from '../../redux/actions'
import store from '../../redux/store'
import PropertiesView from './Properties/PropertiesView'
import SubtasksView from './SubtasksView/SubtasksView'
import WorkflowEstimation from './Estimations/WorkflowEstimation'
import CustomSideMenu from '../SidebarMenu/CustomSideMenu'
import TopBarColumn from '../TopBar/TopBarColumn'
import Backend from '../../utils/BackendBridge'
import BackButton from './Header/BackButton'
import ProjectHelper from '../SettingsView/ProjectsSettings/ProjectHelper'
import { useDispatch, useSelector } from 'react-redux'
import LoadingData from '../UIComponents/LoadingData'
import RootViewFeedsTask from '../Feeds/RootViewFeedsTask'
import NavigationService from '../../utils/NavigationService'
import CustomScrollView from '../UIControls/CustomScrollView'
import { LINKED_OBJECT_TYPE_TASK } from '../../utils/LinkingHelper'
import BacklinksView from '../BacklinksView/BacklinksView'
import SharedHelper from '../../utils/SharedHelper'
import TasksHelper, { TASK_ASSIGNEE_ASSISTANT_TYPE } from '../TaskListView/Utils/TasksHelper'
import {
    DV_TAB_ROOT_TASKS,
    DV_TAB_TASK_BACKLINKS,
    DV_TAB_TASK_CHAT,
    DV_TAB_TASK_ESTIMATIONS,
    DV_TAB_TASK_PROPERTIES,
    DV_TAB_TASK_SUBTASKS,
    DV_TAB_TASK_UPDATES,
    DV_TAB_TASK_NOTE,
} from '../../utils/TabNavigationConstants'
import ChatBoard from '../ChatsView/ChatDV/ChatBoard'
import NoteIntegration from '../NoteIntegration/NoteIntegration'
import usePrivateProject from '../../hooks/usePrivateProject'
import useMarkObjectUpdatesRead from '../../hooks/useMarkObjectUpdatesRead'
import { objectIsLockedForUser } from '../Guides/guidesHelper'
import GoldAnimationsContainer from '../RootView/GoldAnimationsContainer'
import { PROJECT_TYPE_SHARED } from '../SettingsView/ProjectsSettings/ProjectsSettings'
import useCollapsibleSidebar from '../SidebarMenu/Collapsible/UseCollapsibleSidebar'
import { SIDEBAR_MENU_COLLAPSED_WIDTH, CONTENT_MARGIN, CONTENT_MARGIN_TABLET } from '../styles/global'
import { getAssistant } from '../AdminPanel/Assistants/assistantsHelper'
import TaskChatWorkflowControls from './TaskChatWorkflowControls'
import useResetDetailedViewScroll from '../../hooks/useResetDetailedViewScroll'
import useTaskProjectMoveHandoff from './useTaskProjectMoveHandoff'

import { themed } from '../../Themes/colorMode'

const TaskDetailedView = ({ navigation }) => {
    const dispatch = useDispatch()
    const projectId = navigation.getParam('projectId', undefined)
    const loggedUserProjectsMap = useSelector(state => state.loggedUserProjectsMap)
    const project = useSelector(state => state.loggedUserProjectsMap[projectId])
    const loggedUser = useSelector(state => state.loggedUser)
    const selectedTab = useSelector(state => state.selectedNavItem)
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const isMiddleScreen = useSelector(state => state.isMiddleScreen)
    const showWebSideBar = useSelector(state => state.showWebSideBar)
    const taskInDetailView = useSelector(state => state.taskInDetailView)
    const [isFullscreen, setFullscreen] = useState(false)
    const [task, setTask] = useState(navigation.getParam('task', undefined))
    const [assistantId, setAssistantId] = useState(navigation.getParam('assistantId', '') || task?.assistantId || '')
    usePrivateProject(projectId)
    useMarkObjectUpdatesRead(projectId, task?.id)
    const scrollRef = useRef()
    const isAssistant = task?.assigneeType === TASK_ASSIGNEE_ASSISTANT_TYPE
    useResetDetailedViewScroll(selectedTab, scrollRef)

    const {
        handoff: taskProjectMoveHandoff,
        isHandoffActive: taskProjectMoveHandoffActive,
        isMovePending: taskProjectMovePending,
        startTaskProjectMove,
        taskProjectMoveEnqueued,
        taskProjectMoveEnqueueFailed,
        handleSourceTaskChange,
    } = useTaskProjectMoveHandoff({
        sourceProjectId: projectId,
        taskId: task.id,
        selectedTab,
        loggedUser,
        loggedUserProjectsMap,
        dispatch,
    })

    const { overlay } = useCollapsibleSidebar()

    const navigationTabs = [
        DV_TAB_TASK_PROPERTIES,
        DV_TAB_TASK_ESTIMATIONS,
        DV_TAB_TASK_SUBTASKS,
        DV_TAB_TASK_BACKLINKS,
        DV_TAB_TASK_NOTE,
        DV_TAB_TASK_CHAT,
        DV_TAB_TASK_UPDATES,
    ]

    const projectIndex = project.index

    const accessGranted = SharedHelper.accessGranted(loggedUser, projectId)
    if (!accessGranted) {
        const indexBL = navigationTabs.indexOf(DV_TAB_TASK_BACKLINKS)
        navigationTabs.splice(indexBL, 1)
    }

    if (isAssistant) {
        const indexBL = navigationTabs.indexOf(DV_TAB_TASK_SUBTASKS)
        navigationTabs.splice(indexBL, 1)
    }

    const afterAssigneeFetch = user => {
        // If user not found via backend, try finding assistant across all projects
        // This handles cases where the assistant is from another project
        if (!user && task?.userId) {
            const assistant = getAssistant(task.userId)
            if (assistant) {
                user = assistant
            }
        }

        // Only set assignee if user was found
        if (user) {
            user.uid = task.userId
            dispatch([setAssignee(user)])
        }
    }

    useEffect(() => {
        const { currentUser, loggedUser } = store.getState()
        if (!!currentUser.recorderUserId || !!currentUser.temperature) {
            dispatch(storeCurrentUser(loggedUser))
        }
    }, [])

    useEffect(() => {
        setAssistantId(task?.assistantId || '')
    }, [task?.assistantId])

    useEffect(() => {
        dispatch(setNavigationRoute('TaskDetailedView'))
    }, [])

    useEffect(() => {
        dispatch(setTaskInDetailView(task))

        TasksHelper.changeSharedMode(accessGranted)

        return () => {
            dispatch([setTaskInDetailView({}), unsetSharedMode()])
        }
    }, [selectedTab])

    useEffect(() => {
        if (loggedUser.isAnonymous) {
            afterAssigneeFetch(SharedHelper.createAnonymousResourceUser(task.userId))
        } else {
            Backend.getUserOrContactBy(projectId, task.userId).then(afterAssigneeFetch)
        }
    }, [task.userId, loggedUser.isAnonymous])

    useEffect(() => {
        if (taskInDetailView.name != null) {
            if (
                TasksHelper.isPrivateTask(taskInDetailView) ||
                objectIsLockedForUser(
                    projectId,
                    loggedUser.unlockedKeysByGuides,
                    taskInDetailView.lockKey,
                    taskInDetailView.userId
                )
            ) {
                NavigationService.navigate('Root')
                dispatch([resetFloatPopup(), setSelectedSidebarTab(DV_TAB_ROOT_TASKS), setShowAccessDeniedPopup(true)])
            } else {
                setTask(taskInDetailView)
            }
        }
    }, [selectedTab, taskInDetailView])

    useEffect(() => {
        if (selectedTab === DV_TAB_TASK_SUBTASKS && isAssistant) {
            dispatch(setSelectedNavItem(DV_TAB_TASK_PROPERTIES))
        }
    }, [selectedTab])

    // The live task listener belongs to (projectId, task.id) and nothing else. It used to be torn
    // down by the `[selectedTab]` cleanup above while only this effect could start it again, so the
    // first tab switch (e.g. Properties -> Chat) silently froze `task` for the rest of the visit.
    // The chat composer then kept reading a stale `isAssistantEnabled: true` after the user had
    // switched the assistant off, and still started a run (AT-2886). The listener reads the
    // callback through a ref so a long-lived subscription never acts on a stale render's closure.
    const afterTaskChangeRef = useRef(null)
    afterTaskChangeRef.current = task => afterTaskChange(task)
    useEffect(() => {
        Backend.offOnSingleTaskChange()
        Backend.onSingleTaskChange(projectId, task.id, changedTask => afterTaskChangeRef.current(changedTask))
        return () => {
            Backend.offOnSingleTaskChange()
        }
    }, [projectId, task.id])

    const afterTaskChange = task => {
        if (handleSourceTaskChange(task)) return

        if (task == null) {
            const { selectedTypeOfProject } = store.getState()

            NavigationService.navigate('Root')
            if (selectedTypeOfProject === PROJECT_TYPE_SHARED) {
                dispatch([resetFloatPopup(), navigateToAllProjectsTasks()])
            } else {
                dispatch([resetFloatPopup(), setSelectedSidebarTab(DV_TAB_ROOT_TASKS), setShowAccessDeniedPopup(true)])
            }
        } else if (task !== null) {
            if (
                TasksHelper.isPrivateTask(task) ||
                objectIsLockedForUser(projectId, loggedUser.unlockedKeysByGuides, task.lockKey, task.userId)
            ) {
                if (loggedUser.isAnonymous) {
                    SharedHelper.redirectToPrivateResource()
                } else {
                    NavigationService.navigate('Root')
                    dispatch([
                        resetFloatPopup(),
                        setSelectedSidebarTab(DV_TAB_ROOT_TASKS),
                        setShowAccessDeniedPopup(true),
                    ])
                }
            } else {
                setTask(task)
                dispatch([setTaskInDetailView(task)])
            }
        }
    }

    const onLayout = ({ nativeEvent }) => {
        dispatch(setScreenDimensions(nativeEvent.layout))
    }
    const CustomView = selectedTab === DV_TAB_TASK_CHAT || selectedTab === DV_TAB_TASK_NOTE ? View : CustomScrollView

    const loggedUserIsTaskOwner = task.userId === loggedUser.uid
    const guideProject = ProjectHelper.getProjectById(projectId)
    const hideCreateNoteSection = !guideProject || (!!guideProject.parentTemplateId && !loggedUserIsTaskOwner)

    const linkedParentObject = {
        type: LINKED_OBJECT_TYPE_TASK,
        id: task.id,
        idsField: 'linkedParentTasksIds',
    }

    const onNoteCreated = noteId => {
        const updatedTask = { ...task, noteId }
        setTask(updatedTask)
        dispatch(setTaskInDetailView(updatedTask))
    }

    const projectCopy = project ? { ...project, id: projectId } : null
    const hideNavigationBar = isFullscreen && (selectedTab === DV_TAB_TASK_NOTE || selectedTab === DV_TAB_TASK_CHAT)

    return (
        <View style={localStyles.container} onLayout={onLayout}>
            <LoadingData />
            {((!loggedUser.isAnonymous && !smallScreenNavigation) ||
                (smallScreenNavigation && showWebSideBar.visible)) && <CustomSideMenu navigation={navigation} isWeb />}
            <TopBarColumn>
                {!smallScreenNavigation && !isMiddleScreen && accessGranted && (
                    <View style={[localStyles.backButton, overlay && { marginLeft: SIDEBAR_MENU_COLLAPSED_WIDTH }]}>
                        <BackButton projectId={projectId} task={task} />
                    </View>
                )}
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
                    {!!projectCopy && !!projectId && (
                        <View style={{ flexDirection: 'column', backgroundColor: themed.Surface, flex: 1 }}>
                            {(!isFullscreen || selectedTab !== DV_TAB_TASK_NOTE) && (
                                <Header
                                    projectId={projectId}
                                    task={task}
                                    assistantId={assistantId}
                                    setAssistantId={setAssistantId}
                                    navigation={navigation}
                                    isFullscreen={isFullscreen}
                                    setFullscreen={setFullscreen}
                                    updateObjectState={setTask}
                                />
                            )}
                            <View style={{ flex: 1 }}>
                                {!hideNavigationBar && (
                                    <View style={smallScreenNavigation ? localStyles.navigationBar : undefined}>
                                        <NavigationBar isSecondary tabs={navigationTabs} />
                                    </View>
                                )}
                                {selectedTab === DV_TAB_TASK_PROPERTIES && (
                                    <PropertiesView
                                        project={projectCopy}
                                        task={task}
                                        loggedUser={loggedUser}
                                        taskProjectMoveHandoff={taskProjectMoveHandoff}
                                        taskProjectMoveHandoffActive={taskProjectMoveHandoffActive}
                                        taskProjectMovePending={taskProjectMovePending}
                                        onTaskProjectMoveStarted={startTaskProjectMove}
                                        onTaskProjectMoveEnqueued={taskProjectMoveEnqueued}
                                        onTaskProjectMoveEnqueueFailed={taskProjectMoveEnqueueFailed}
                                    />
                                )}
                                {selectedTab === DV_TAB_TASK_ESTIMATIONS && (
                                    <WorkflowEstimation projectId={projectId} task={task} />
                                )}
                                {selectedTab === DV_TAB_TASK_SUBTASKS && (
                                    <SubtasksView projectId={projectId} projectIndex={projectIndex} task={task} />
                                )}
                                {selectedTab === DV_TAB_TASK_BACKLINKS && (
                                    <BacklinksView
                                        project={projectCopy}
                                        linkedParentObject={linkedParentObject}
                                        externalStyle={{ marginHorizontal: 0 }}
                                    />
                                )}
                                {selectedTab === DV_TAB_TASK_NOTE && (
                                    <NoteIntegration
                                        project={projectCopy}
                                        noteId={task.noteId}
                                        objectId={task.id}
                                        object={task}
                                        objectName={task.extendedName}
                                        objectPrivacy={task.isPublicFor}
                                        isFullscreen={isFullscreen}
                                        setFullscreen={setFullscreen}
                                        objectType="tasks"
                                        hideCreateNoteSection={hideCreateNoteSection}
                                        creatorId={task.creatorId}
                                        autoStartTranscription={navigation.getParam('autoStartTranscription', false)}
                                        onNoteCreated={onNoteCreated}
                                    />
                                )}
                                {selectedTab === DV_TAB_TASK_CHAT && (
                                    <>
                                        <TaskChatWorkflowControls projectId={projectId} task={task} />
                                        <ChatBoard
                                            chat={{ id: task.id, type: 'tasks' }}
                                            projectId={projectId}
                                            chatTitle={task.name}
                                            assistantId={assistantId}
                                            setAssistantId={setAssistantId}
                                            objectType={'tasks'}
                                            parentObject={task}
                                            isFullscreen={isFullscreen}
                                            setFullscreen={setFullscreen}
                                            // AT-3328: writing in the task chat takes the compact header too.
                                            expandOnInputFocus
                                        />
                                    </>
                                )}
                                {selectedTab === DV_TAB_TASK_UPDATES && (
                                    <RootViewFeedsTask projectId={projectId} taskId={task.id} task={task} />
                                )}
                            </View>
                        </View>
                    )}
                </CustomView>
            </TopBarColumn>

            {!smallScreenNavigation && loggedUser.isAnonymous && <CustomSideMenu navigation={navigation} isWeb />}
            <GoldAnimationsContainer />
        </View>
    )
}

export default TaskDetailedView

const localStyles = StyleSheet.create({
    container: {
        flex: 1,
        flexDirection: 'row',
        backgroundColor: themed.Surface,
    },
    backButton: {
        position: 'absolute',
        top: 0,
        left: 32,
        zIndex: 100,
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
