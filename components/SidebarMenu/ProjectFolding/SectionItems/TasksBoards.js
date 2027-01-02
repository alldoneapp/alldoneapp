import React, { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'
import { sortBy } from 'lodash'

import { DV_TAB_ROOT_TASKS } from '../../../../utils/TabNavigationConstants'
import UserItem from '../../Items/UserItem'
import ShowMoreButton from '../../../UIControls/ShowMoreButton'
import WorkstreamItem from '../../Items/WorkstreamItem'
import { WORKSTREAM_ID_PREFIX } from '../../../Workstreams/WorkstreamHelper'
import { getTheme } from '../../../../Themes/Themes'
import { Themes } from '../../Themes'
import InvitePeopleWrapper from '../InvitePeople/InvitePeopleWrapper'
import ProjectHelper from '../../../SettingsView/ProjectsSettings/ProjectHelper'
import ContactItem from '../../Items/ContactItem'
import AssistantItem from '../../Items/AssistantItem'
import WikiItem from '../../Items/WikiItem'
import ChatsItem from '../../Items/ChatsItem'
import useProjectData from '../../../../hooks/useProjectData'
import { isPeopleSidebarNavigation, isSimpleSidebarNavigation } from '../../../../utils/SidebarNavigationModes'

// Shared identity so a missing slice does not hand `useSelector` a new array on every render.
const EMPTY_LIST = []

export default function TasksBoards({
    projectId,
    projectColor,
    projectIndex,
    projectType,
    isShared,
    globalAssistantIds,
}) {
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const themeName = useSelector(state => state.loggedUser.themeName)
    const numberUsersSidebar = useSelector(state => state.loggedUser.numberUsersSidebar)
    const currentUserId = useSelector(state => state.currentUser.uid)
    // The Wiki and Chats rows belong to the simple sidebar (AT-3020); the advanced and "Anna on top"
    // sidebars list Chats and Wiki as sections of the project already.
    const simpleNavigation = useSelector(state => isSimpleSidebarNavigation(state.loggedUser.sidebarNavigationMode))
    // The people variant lists team members and assistants only. Contacts and workstreams are picked in
    // the person picker above the list, and ProjectSectionList draws the settings row itself.
    const peopleNavigation = useSelector(state => isPeopleSidebarNavigation(state.loggedUser.sidebarNavigationMode))
    // AT-2386: this sidebar section lists the project's people, so it is one of the views that
    // genuinely needs all four slices - it asks for them rather than relying on login having
    // fetched them. It only ever renders for the SELECTED project (`ProjectItem` gates it on
    // `highlight && checkIfSelectedProject`), so this is one project, not a fan-out.
    useProjectData(projectId)

    const usersInProject = useSelector(state => state.projectUsers[projectId]) || EMPTY_LIST
    const contactsInProject = useSelector(state => state.projectContacts[projectId]) || EMPTY_LIST
    const workstreamsInProject = useSelector(state => state.projectWorkstreams[projectId]) || EMPTY_LIST

    const contactsWithOpenTasks = contactsInProject.filter(contact => contact.openTasksAmount > 0)

    const assistantsInProject = useSelector(state => state.projectAssistants[projectId]) || EMPTY_LIST
    const globalAssistants = useSelector(state => state.globalAssistants)

    const [pressedShowMore, setPressedShowMore] = useState(false)

    const project = ProjectHelper.getProjectById(projectId)
    const isTemplate = project.isTemplate
    const isGuideProject = !!project.parentTemplateId

    const assistants = globalAssistants
        .filter(assistant => globalAssistantIds.includes(assistant.uid))
        .concat(assistantsInProject)

    const boards = peopleNavigation
        ? usersInProject.concat(assistants)
        : usersInProject.concat(contactsWithOpenTasks).concat(assistants).concat(workstreamsInProject)

    const users = sortBy(boards, [
        user => user?.uid !== loggedUserId,
        user => (user?.lastVisitBoard?.[projectId]?.[loggedUserId] || 0) * -1,
    ])

    let numberOfUsersToShow =
        numberUsersSidebar >= users.length || numberUsersSidebar === 0 ? users.length : numberUsersSidebar

    const theme = getTheme(
        Themes,
        themeName,
        'CustomSideMenu.ProjectList.ProjectItem.ProjectSectionList.ProjectSectionItem'
    )

    const currentUserIndex = users.findIndex(user => user.uid === currentUserId)

    const contractTasks = e => {
        e?.preventDefault()
        setPressedShowMore(false)
    }
    const expandTasks = e => {
        e?.preventDefault()
        setPressedShowMore(true)
    }

    return (
        <View style={[localStyles.userList, theme.userList(projectColor)]}>
            {users.length > 0 &&
                users.map((item, index) => {
                    if (!item) return
                    const shortcut =
                        !isShared && users.length > 1
                            ? index === currentUserIndex - 1 || (index === users.length - 1 && currentUserIndex === 0)
                                ? '>'
                                : index === currentUserIndex + 1 ||
                                    (index === 0 && currentUserIndex === users.length - 1)
                                  ? '<'
                                  : null
                            : null

                    return (
                        (pressedShowMore || index < numberOfUsersToShow) &&
                        (!isShared || item.uid === currentUserId) &&
                        (item.uid.startsWith(WORKSTREAM_ID_PREFIX) ? (
                            <WorkstreamItem
                                key={item.uid}
                                workstream={item}
                                projectType={projectType}
                                isShared={isShared}
                                shortcut={shortcut}
                                navItem={DV_TAB_ROOT_TASKS}
                                projectId={projectId}
                                projectColor={projectColor}
                            />
                        ) : !!item.recorderUserId ? (
                            <ContactItem
                                key={item.uid}
                                contact={item}
                                projectType={projectType}
                                projectId={projectId}
                                projectColor={projectColor}
                                isShared={isShared}
                                navItem={DV_TAB_ROOT_TASKS}
                            />
                        ) : !!item.temperature ? (
                            <AssistantItem
                                key={item.uid}
                                assistant={item}
                                projectType={projectType}
                                projectId={projectId}
                                projectColor={projectColor}
                                isShared={isShared}
                                navItem={DV_TAB_ROOT_TASKS}
                            />
                        ) : (
                            <UserItem
                                key={item.uid}
                                user={item}
                                projectType={projectType}
                                isShared={isShared}
                                shortcut={shortcut}
                                navItem={DV_TAB_ROOT_TASKS}
                                showIndicator={loggedUserId === item.uid}
                                projectId={projectId}
                                projectColor={projectColor}
                                projectIndex={projectIndex}
                            />
                        ))
                    )
                })}

            {/* Not behind "show more": a long member list must not hide the way into the wiki or the chats. */}
            {!isShared && simpleNavigation && <WikiItem projectId={projectId} projectColor={projectColor} />}
            {!isShared && simpleNavigation && <ChatsItem projectId={projectId} projectColor={projectColor} />}

            {!isTemplate &&
                !isGuideProject &&
                !isShared &&
                !peopleNavigation &&
                (pressedShowMore || users.length <= numberOfUsersToShow) && (
                    <InvitePeopleWrapper projectColor={projectColor} projectIndex={projectIndex} />
                )}

            {users.length > numberOfUsersToShow && (
                <View style={theme.showMore(projectColor)}>
                    <ShowMoreButton
                        expanded={pressedShowMore}
                        contract={contractTasks}
                        expand={expandTasks}
                        style={{ opacity: 0.48 }}
                    />
                </View>
            )}
        </View>
    )
}

const localStyles = StyleSheet.create({
    userList: {
        borderTopWidth: 2,
        borderBottomWidth: 2,
    },
})
