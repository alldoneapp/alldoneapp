import React, { useRef, useState } from 'react'
import { useFlatList } from '../flatList'
import { checkIfSelectedAllProjects } from '../../SettingsView/ProjectsSettings/ProjectHelper'
import { StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'

import { colors } from '../../styles/global'
import ProjectLine from './ProjectLine'
import UserLine from './UserLine'
import NotificationBubble from './NotificationBubble'
import useShowNewCommentsBubbleInBoard from '../../../hooks/Chats/useShowNewCommentsBubbleInBoard'

export default function ProjectAndUserData({ projectIndex, projectId, badge, userInHeader, headerTextColor }) {
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const { showFollowedBubble, showUnfollowedBubble, totalFollowed, totalUnfollowed } =
        useShowNewCommentsBubbleInBoard(projectId)

    // AT-3448: in "All projects" the flat list's strips all show the logged-in user's own board, so
    // the name says nothing there. It stays for anyone else's board and in a selected project, where
    // it opens the user picker.
    const flat = useFlatList()
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const inAllProjects = useSelector(state => checkIfSelectedAllProjects(state.selectedProjectIndex))
    const hideUser = flat && inAllProjects && userInHeader.uid === loggedUserId

    const [titleWidth, setTitleWidth] = useState('auto')
    const subContainer = useRef()

    const calcTitleWidth = ({ nativeEvent }) => {
        setTitleWidth(nativeEvent.layout.width)
    }

    return (
        <View
            ref={subContainer}
            onLayout={calcTitleWidth}
            style={localStyles.subContainer}
            testID="project-and-user-data"
        >
            <View style={[localStyles.titleSubContainer, { maxWidth: titleWidth }]}>
                <ProjectLine
                    badge={badge}
                    projectIndex={projectIndex}
                    user={userInHeader}
                    textColor={headerTextColor}
                />

                {!hideUser && (userInHeader.displayName !== undefined || userInHeader.photoURL !== undefined) && (
                    <View style={[localStyles.dotSeparator, headerTextColor && { backgroundColor: headerTextColor }]} />
                )}

                {!hideUser && (
                    <UserLine
                        projectIndex={projectIndex}
                        projectId={projectId}
                        user={userInHeader}
                        textColor={headerTextColor}
                    />
                )}
                {showFollowedBubble && (
                    <NotificationBubble
                        amount={totalFollowed}
                        isFollowedNotification={true}
                        containerStyle={smallScreenNavigation ? { marginLeft: 4 } : undefined}
                        projectId={projectId}
                    />
                )}
                {showUnfollowedBubble && (
                    <NotificationBubble
                        amount={totalUnfollowed}
                        containerStyle={smallScreenNavigation && totalFollowed <= 0 ? { marginLeft: 4 } : undefined}
                        projectId={projectId}
                    />
                )}
            </View>
        </View>
    )
}

const localStyles = StyleSheet.create({
    subContainer: {
        maxHeight: 24,
        height: 24,
        flex: 1,
        alignItems: 'center',
        justifyContent: 'flex-start',
        flexDirection: 'row',
        minWidth: 0,
    },
    titleSubContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        // Allow the project/user name block to shrink (and truncate) instead of overflowing the
        // header row.
        flexShrink: 1,
        minWidth: 0,
    },
    dotSeparator: {
        width: 4,
        height: 4,
        borderRadius: 16,
        backgroundColor: colors.Text02,
        marginHorizontal: 6,
    },
})
