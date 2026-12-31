import React from 'react'
import { StyleSheet, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'

import { colors } from '../../styles/global'
import { setSelectedNavItem } from '../../../redux/actions'
import NavigationService from '../../../utils/NavigationService'
import { DV_TAB_USER_WORKFLOW } from '../../../utils/TabNavigationConstants'
import TagsArea from './TagsArea'
import {
    DV_TAB_ROOT_CONTACTS,
    DV_TAB_ROOT_NOTES,
    DV_TAB_ROOT_UPDATES,
    DV_TAB_ROOT_CHATS,
    DV_TAB_ROOT_WIKI,
    DV_TAB_ROOT_ARTIFACTS,
} from '../../../utils/TabNavigationConstants'
import store from '../../../redux/store'
import ProjectAndUserData from './ProjectAndUserData'
import RootSectionNavigation from '../../RootView/RootSectionNavigation'
import { useContext } from 'react'
import { HeaderActionsContext, ProjectSectionContext, taskHierarchyStyles } from '../TaskHierarchy'
import { PROJECT_COLOR_SYSTEM, PROJECT_COLOR_DEFAULT } from '../../../Themes/Modern/ProjectColors'
import { FLAT_STRIP_HEIGHT, FLAT_STRIP_HEIGHT_DESKTOP, FLAT_STRIP_RADIUS_DESKTOP, useFlatList } from '../flatList'
import FlatStripAmount from './FlatStripAmount'
import { ProjectSectionInset } from '../ProjectSection'
import ProjectPostponeSwipe from './ProjectPostponeSwipe'
import { isClickOnLineItself, lineSelectsProject, switchToProjectFromLine } from './projectLineSelection'

/**
 * AT-2535 — `ProjectSection` owns the completed-sweep run now that the whole rounded card leaves.
 * The full-card sweep is rendered by `ProjectSection`; this header only renders the line itself.
 */

export default function ProjectHeader({
    projectIndex,
    projectId,
    showWorkflowTag = false,
    badge,
    customRight,
    showTaskMore,
    showGoalMore,
    showRootSectionNavigation = false,
    allowProjectPostpone = false,
    // AT-3355: keeps the line (and its bulk actions) at the top of the scrolling list while its
    // project section scrolls by. Not for use with `allowProjectPostpone`, whose swipe wrapper is
    // only as tall as the line and would leave it no room to stick.
    sticky = false,
    // AT-3448: the number after the name in the flat list's strip, for lists that count their own.
    amount,
}) {
    const dispatch = useDispatch()
    const inProjectSection = useContext(ProjectSectionContext)
    // AT-3448: a slim strip; it stays at the top while its rows scroll by.
    const flat = useFlatList()

    const currentUser = useSelector(state => state.currentUser)
    const loggedUser = useSelector(state => state.loggedUser)
    const selectedTab = useSelector(state => state.selectedSidebarTab)
    const mobile = useSelector(state => state.smallScreenNavigation)
    const mobileCollapsed = useSelector(state => state.smallScreenNavSidebarCollapsed)

    const userInHeader =
        selectedTab === DV_TAB_ROOT_CONTACTS ||
        selectedTab === DV_TAB_ROOT_NOTES ||
        selectedTab === DV_TAB_ROOT_CHATS ||
        selectedTab === DV_TAB_ROOT_UPDATES ||
        selectedTab === DV_TAB_ROOT_WIKI ||
        selectedTab === DV_TAB_ROOT_ARTIFACTS
            ? loggedUser
            : currentUser

    const onClickWorkflowIndicator = () => {
        const { loggedUserProjectsMap } = store.getState()
        dispatch(setSelectedNavItem(DV_TAB_USER_WORKFLOW))
        NavigationService.navigate('UserDetailedView', {
            contact: userInHeader,
            project: loggedUserProjectsMap[projectId],
        })
    }

    const haveWorkflow = () => {
        return (
            userInHeader &&
            userInHeader.workflow &&
            userInHeader.workflow[projectId] &&
            Object.values(userInHeader.workflow[projectId]).length > 0
        )
    }

    const showWorkflow = showWorkflowTag && haveWorkflow()

    // AT-3311: a click anywhere on the line of a project that is not the selected one selects it,
    // like a click on its name. The line itself is deliberately not a button: it holds controls of
    // its own (the name, the user picker, the chat bubbles, the workflow tag, ⋮), and a button
    // around buttons is invalid and reads badly in a screen reader. Keyboard and screen-reader
    // access stays exactly as it was; the rest of the line only widens the pointer and touch target.
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const lineSelects = lineSelectsProject({
        projectIndex,
        selectedProjectIndex,
        isAnonymous: loggedUser.isAnonymous,
    })
    const onLineClick = event => {
        if (!lineSelects || !isClickOnLineItself(event)) return
        const project = store.getState().loggedUserProjects[projectIndex]
        if (!project) return
        switchToProjectFromLine({ dispatch, project, user: userInHeader, loggedUser, selectedSidebarTab: selectedTab })
    }

    const projectColor = useSelector(state => state.loggedUserProjectsMap?.[projectId]?.color)
    // Match the soft active-project surface used by the sidebar.
    const headerBackgroundColor = (PROJECT_COLOR_SYSTEM[projectColor] || PROJECT_COLOR_SYSTEM[PROJECT_COLOR_DEFAULT])
        .PROJECT_ITEM_ACTIVE
    const headerTextColor = colors.Text01
    const line = (
        <View
            testID="project-line"
            dataSet={{ headerLine: 'true' }}
            onClick={lineSelects ? onLineClick : undefined}
            style={[lineSelects && localStyles.selectableLine, sticky && localStyles.stickyLine]}
        >
            <View
                style={[
                    localStyles.borderContainer,
                    taskHierarchyStyles.projectHeader,
                    inProjectSection && { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
                    { backgroundColor: headerBackgroundColor },
                    flat && { borderRadius: mobile ? 0 : FLAT_STRIP_RADIUS_DESKTOP },
                ]}
            >
                <HeaderActionsContext.Provider value={true}>
                    <View
                        style={[
                            localStyles.container,
                            taskHierarchyStyles.projectHeaderContent,
                            flat && localStyles.flatContainer,
                            flat && !mobile && localStyles.flatContainerDesktop,
                        ]}
                    >
                        {/* AT-3436: the title starts at the line's left padding on every screen size. */}
                        <ProjectAndUserData
                            projectIndex={projectIndex}
                            projectId={projectId}
                            badge={
                                flat && (showTaskMore || showGoalMore || amount > 0) ? (
                                    <>
                                        {badge}
                                        <FlatStripAmount projectId={projectId} goals={showGoalMore} amount={amount} />
                                    </>
                                ) : (
                                    badge
                                )
                            }
                            userInHeader={userInHeader}
                            headerTextColor={headerTextColor}
                        />
                        <TagsArea
                            projectId={projectId}
                            mobile={mobile || mobileCollapsed}
                            onClickWorkflowIndicator={onClickWorkflowIndicator}
                            showWorkflow={showWorkflow}
                            showTaskMore={showTaskMore}
                            showGoalMore={showGoalMore}
                        />
                        {customRight}
                    </View>
                </HeaderActionsContext.Provider>
            </View>
        </View>
    )
    const swipeableLine = allowProjectPostpone ? (
        <ProjectPostponeSwipe projectId={projectId} radius={flat && !mobile ? FLAT_STRIP_RADIUS_DESKTOP : undefined}>
            {line}
        </ProjectPostponeSwipe>
    ) : (
        line
    )
    return (
        <>
            {flat ? <View style={localStyles.stickyStrip}>{swipeableLine}</View> : swipeableLine}
            {showRootSectionNavigation && (
                <ProjectSectionInset>
                    <RootSectionNavigation useOuterMargins={false} belowStrip={flat} />
                </ProjectSectionInset>
            )}
        </>
    )
}

const localStyles = StyleSheet.create({
    selectableLine: {
        cursor: 'pointer',
    },
    // Sticks to the main view's scroll container, which starts below the top bar. The section is its
    // containing block, so the next project's line pushes it out. The page surface keeps rows from
    // showing through the line's rounded top corners.
    stickyLine: {
        position: 'sticky',
        top: 0,
        zIndex: 1,
        backgroundColor: colors.Surface,
    },
    // Around the swipe wrapper, which is only as tall as the line and would leave it no room to stick.
    stickyStrip: {
        position: 'sticky',
        top: 0,
        zIndex: 2,
        backgroundColor: colors.Surface,
    },
    flatContainer: {
        height: FLAT_STRIP_HEIGHT,
        minHeight: FLAT_STRIP_HEIGHT,
        maxHeight: FLAT_STRIP_HEIGHT,
        paddingLeft: 16,
        paddingRight: 8,
    },
    flatContainerDesktop: {
        height: FLAT_STRIP_HEIGHT_DESKTOP,
        minHeight: FLAT_STRIP_HEIGHT_DESKTOP,
        maxHeight: FLAT_STRIP_HEIGHT_DESKTOP,
    },
    borderContainer: {
        borderBottomWidth: 1,
        borderBottomColor: colors.Grey400,
    },
    container: {
        flex: 1,
        height: 56,
        minHeight: 56,
        maxHeight: 56,
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingTop: 25,
        paddingBottom: 6,
    },
    subContainer: {
        maxHeight: 24,
        height: 24,
        flex: 1,
        alignItems: 'center',
        justifyContent: 'flex-start',
        flexDirection: 'row',
    },
    titleSubContainer: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    titleContainer: {
        alignItems: 'center',
        justifyContent: 'flex-start',
        flexDirection: 'row',
    },
    projectName: {
        paddingLeft: 4,
        color: colors.Text01,
    },
    userName: {
        color: colors.Text01,
    },
    compass: {
        backgroundColor: 'green',
        borderRadius: 100,
        opacity: 0,
    },
    dotSeparator: {
        width: 4,
        height: 4,
        borderRadius: 16,
        backgroundColor: colors.Text02,
        marginHorizontal: 6,
    },
    userImage: {
        height: 18,
        width: 18,
        borderRadius: 100,
        marginRight: 4,
        backgroundColor: colors.Gray400,
    },
    stepUserImage: {
        height: 16,
        width: 16,
        borderRadius: 100,
    },
    stepUserImageOutline: {
        height: 20,
        width: 20,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 100,
        backgroundColor: colors.Text03,
    },
    workflowIndicator: {
        height: 24,
        backgroundColor: colors.Grey300,
        paddingHorizontal: 4,
        borderRadius: 50,
        flexDirection: 'row',
        alignItems: 'center',
    },
    centeredRow: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    workflowIconMobile: {
        marginRight: 6,
    },
    workflowLabel: {
        color: colors.Text03,
        marginLeft: 6,
        marginRight: 8,
    },
})
