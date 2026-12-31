import React, { useCallback, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'

import { HeaderActionsContext } from '../../TaskHierarchy'
import { colors } from '../../../styles/global'
import AllProjectData from './AllProjectData'
import Avatar from '../../../Avatar'
import TaskHeaderMoreButton from '../../../UIComponents/FloatModals/MorePopupsOfMainViews/Tasks/TaskHeaderMoreButton'
import ProjectGroupingMoreButton from '../../../UIComponents/FloatModals/MorePopupsOfMainViews/Tasks/ProjectGroupingMoreButton'
import { FlatListContext } from '../../flatList'
import { isSectionsTopSidebarNavigation } from '../../../../utils/SidebarNavigationModes'

// Required on use: RootSectionNavigation reaches the settings tree (and its drag and drop) through the
// tab header, which this line, imported by many views, does not need otherwise.
const SectionNavigation = () => {
    const RootSectionNavigation = require('../../../RootView/RootSectionNavigation').default
    return <RootSectionNavigation useOuterMargins={false} />
}

// AT-3136: required on use for the same reason. The meeting figures read Firestore, and only the
// task boards and My Day show them.
const MeetingTime = ({ mobile, lineWidth }) => {
    const AllProjectsMeetingTime = require('./AllProjectsMeetingTime').default
    return <AllProjectsMeetingTime mobile={mobile} lineWidth={lineWidth} />
}

// 2026-12-11 (iPhone Duo P2): below this line width the desktop row (title, time to work,
// "Plan my day", menu) no longer fits and the time display was drawn over the title. Alldone beside
// the chat in Both can be that narrow while it keeps desktop navigation (the Anna workspace never
// switches to phone navigation), so a line this narrow takes the mobile row.
export const NARROW_MEETING_LINE_WIDTH = 560

// AT-3136: `showMeetingTime` is passed by the task boards and My Day only (the line also heads
// Notes, Chats, Contacts and Goals, where the meeting figures are not wanted).
// AT-3439: "by project" / "by time" is in the ⋯ menu, on every task board. The other views pass
// `showActions={false}`: they have no ⋯, and the grouping changes nothing there.
export default function AllProjectsLine({
    showActions = true,
    customRight,
    bottomSpacing = 16,
    showMeetingTime = false,
}) {
    const mobile = useSelector(state => state.smallScreenNavigation)
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const photoURL = useSelector(state => state.loggedUser.photoURL)
    const taskViewToggleSection = useSelector(state => state.taskViewToggleSection)
    // AT-3121: in the "Anna on top" sidebar the section card sits below this line, as below a
    // project's line (ProjectHeader), not above it (MainViewsContainer leaves it out there).
    const annaOnTop = useSelector(state => isSectionsTopSidebarNavigation(state.loggedUser.sidebarNavigationMode))

    const inOpenSection = taskViewToggleSection === 'Open'
    // The width of the whole line decides how much of the time display fits (getMeetingTimeDensity).
    const [lineWidth, setLineWidth] = useState(0)
    const onLineLayout = useCallback(({ nativeEvent }) => {
        const next = Math.floor(nativeEvent?.layout?.width || 0)
        setLineWidth(previous => (previous === next ? previous : next))
    }, [])
    const compact = mobile || (showMeetingTime && lineWidth > 0 && lineWidth < NARROW_MEETING_LINE_WIDTH)

    const moreButtonProps = {
        wrapperStyle: localStyles.taskMoreWrapper,
        buttonStyle: [localStyles.taskMoreButton, compact && { width: 36, height: 36 }],
        iconSize: 20,
        iconColor: colors.Text02,
    }

    return (
        <>
            {/* The flat list's plain buttons, as in a project's strip. */}
            <FlatListContext.Provider value={true}>
                <HeaderActionsContext.Provider value={true}>
                    <View
                        dataSet={{ headerLine: 'true' }}
                        style={[localStyles.container, { marginBottom: bottomSpacing }]}
                        onLayout={showMeetingTime ? onLineLayout : undefined}
                    >
                        {/* AT-3436: the title starts at the line's left padding on every screen size, in every view. */}
                        <View style={localStyles.rightContainer} testID="all-projects-line-title">
                            <Avatar
                                borderSize={0}
                                avatarId={loggedUserId}
                                reviewerPhotoURL={photoURL}
                                size={28}
                                externalStyle={localStyles.avatar}
                            />
                            {/* Bounded, so a narrow line truncates "All projects" instead of drawing it under
                            the time display. */}
                            <View style={localStyles.titleBound}>
                                <AllProjectData />
                            </View>
                        </View>
                        <View
                            testID="all-projects-line-actions"
                            style={[
                                localStyles.leftContainer,
                                { height: compact ? 36 : 32, maxHeight: compact ? 36 : 32 },
                                showMeetingTime && localStyles.actionsWithMeetingTime,
                            ]}
                        >
                            {showMeetingTime && <MeetingTime mobile={compact} lineWidth={lineWidth} />}
                            {customRight}
                            {showActions &&
                                (inOpenSection ? (
                                    <TaskHeaderMoreButton
                                        projectIdOverride={null}
                                        userId={loggedUserId}
                                        {...moreButtonProps}
                                    />
                                ) : (
                                    <ProjectGroupingMoreButton {...moreButtonProps} />
                                ))}
                        </View>
                    </View>
                </HeaderActionsContext.Provider>
            </FlatListContext.Provider>
            {annaOnTop && <SectionNavigation />}
        </>
    )
}

const localStyles = StyleSheet.create({
    container: {
        // AT-3448: no grey box; the title stands on the page like a heading.
        flex: 1,
        height: 56,
        minHeight: 56,
        maxHeight: 56,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    titleBound: {
        flexShrink: 1,
        minWidth: 0,
    },
    leftContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        height: 24,
        maxHeight: 24,
        // Never squeezed by the title block on its left: the title shrinks and truncates instead,
        // otherwise the actions' own labels overflow this container and draw over it (AT-2263).
        flexShrink: 0,
    },
    actionsWithMeetingTime: {
        marginLeft: 8,
    },
    rightContainer: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        minWidth: 0,
    },
    avatar: {
        marginRight: 10,
    },
    taskMoreWrapper: {
        marginLeft: 6,
        marginTop: 0,
    },
    taskMoreButton: {
        width: 32,
        height: 32,
        minWidth: 32,
        minHeight: 32,
        backgroundColor: 'transparent',
    },
})
