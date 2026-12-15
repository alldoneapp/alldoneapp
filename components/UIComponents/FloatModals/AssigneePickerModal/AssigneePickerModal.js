import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { findIndex } from 'lodash'
import { useSelector } from 'react-redux'
import Hotkeys from 'react-hot-keys'

import styles, { colors, hexColorToRGBa } from '../../../styles/global'
import Icon from '../../../Icon'
import { applyPopoverWidth } from '../../../../utils/HelperFunctions'
import { ASSIGNEE_PICKER_MODAL_ID, removeModal, storeModal } from '../../../ModalsManager/modalsManager'
import useWindowSize from '../../../../utils/useWindowSize'
import CustomScrollView from '../../../UIControls/CustomScrollView'
import ModalUserItem from './ModalUserItem'
import { translate } from '../../../../i18n/TranslationService'
import { DV_TAB_ROOT_GOALS } from '../../../../utils/TabNavigationConstants'
import { allGoals } from '../../../AllSections/allSectionHelper'
import ProjectHelper from '../../../SettingsView/ProjectsSettings/ProjectHelper'
import useProjectData from '../../../../hooks/useProjectData'
import { getSafeAreaModalMaxHeight } from '../../../../utils/modalSafeArea'
import { themed } from '../../../../Themes/colorMode'
import TabsHeader from '../GoalAssigneesModal/TabsHeader'
import EmptyResults from '../EmptyResults'
import { OTHER_CONTACTS_TAB, PROJECT_MEMBERS_TAB, partitionSwitcherUsers, sortPickerUsers } from './userSwitcherTabs'
import {
    useModalShellContentMaxHeight,
    useModalShellPresentation,
    useModalShellWide,
} from '../../ModalShell/ModalShellContext'
import { SHEET_COLUMN_CLOSE } from '../../ModalShell/SheetStatusColumn'
import { StatusColumnIconButton, StatusColumnSlot } from '../../../TopBar/StatusColumn/DetailViewStatusColumn'

// AT-2386: shared identity so a not-yet-loaded slice does not hand `useSelector` a fresh
// array on every render.
const EMPTY_LIST = []

export default function AssigneePickerModal({
    projectIndex,
    task,
    closePopover,
    delayClosePopover,
    onSelectUser,
    onSelectSameUser,
    headerText,
    subheaderText,
    showAssistants,
    showMemberTabs,
}) {
    const project = ProjectHelper.getProjectByIndex(projectIndex)

    const selectedSidebarTab = useSelector(state => state.selectedSidebarTab)
    // AT-2386: the picker lists everyone in the project, so it asks for the data instead of
    // assuming login fetched it, and reads every slice defensively while it arrives.
    useProjectData(project.id)
    const users = useSelector(state => state.projectUsers[project.id]) || EMPTY_LIST
    const globalAssistants = useSelector(state => state.globalAssistants)
    const assistants = useSelector(state => state.projectAssistants)
    const workstreams = useSelector(state => state.projectWorkstreams[project.id]) || EMPTY_LIST
    const contacts = useSelector(state => state.projectContacts[project.id]) || EMPTY_LIST
    const parentTemplateId = useSelector(
        state => projectIndex && state.loggedUserProjects[projectIndex].parentTemplateId
    )
    const [selectedUserId, setSelectedUserId] = useState(task.userId)
    const [hoverUserId, setHoverUserId] = useState(task.userId)
    // AT-3190: the "Switch user" popup always opens on Project members.
    const [activeTab, setActiveTab] = useState(PROJECT_MEMBERS_TAB)

    const [, height] = useWindowSize()
    const inSheet = useModalShellPresentation() === 'sheet'
    const sheetMaxHeight = useModalShellContentMaxHeight()
    const wideSheet = useModalShellWide()

    const isGuide = !!parentTemplateId

    // Who is eligible is unchanged; with `showMemberTabs` the same entries are only regrouped.
    const projectEntries = users.concat(workstreams)
    // Assistants and "All goals" come after the contacts in the single list (its original order).
    const extraEntries = []

    if (showAssistants) {
        const assistantsToShow = [
            ...globalAssistants.filter(assistant => project.globalAssistantIds.includes(assistant.uid)),
            ...(assistants[project.id] || EMPTY_LIST),
        ]
        extraEntries.push(...assistantsToShow)
    }

    if (selectedSidebarTab === DV_TAB_ROOT_GOALS && !isGuide) {
        extraEntries.push(allGoals)
    }

    const tabLists = showMemberTabs
        ? partitionSwitcherUsers({ members: projectEntries.concat(extraEntries), contacts, selectedUserId })
        : null
    const allUsersCount = tabLists
        ? tabLists[PROJECT_MEMBERS_TAB].length + tabLists[OTHER_CONTACTS_TAB].length
        : projectEntries.length + contacts.length + extraEntries.length
    // The list the rows, arrow keys and Enter work on: the active tab, or everyone without tabs.
    const sortedUsers = tabLists
        ? tabLists[activeTab]
        : sortPickerUsers(projectEntries.concat(contacts, extraEntries), selectedUserId)

    const changeTab = tab => {
        if (tab === activeTab) return
        setActiveTab(tab)
        const tabUsers = tabLists[tab]
        // Keep the keyboard cursor on a row of the visible tab.
        const keepsSelection = tabUsers.some(user => user.uid === selectedUserId)
        setHoverUserId(keepsSelection ? selectedUserId : tabUsers[0]?.uid)
    }

    const header = headerText || translate('Choose a user')
    const subheader = subheaderText || translate('Select the user this task will assign to')

    const onClickUser = (e, user) => {
        if (e != null) {
            e.preventDefault()
            e.stopPropagation()
        }

        if (selectedUserId === user.uid) {
            if (onSelectSameUser) onSelectSameUser(user)
            closePopover()
            return false
        }
        selectUser(user)
    }

    const selectUser = user => {
        setSelectedUserId(user.uid)
        onSelectUser(user)
        return false
    }

    const getNextUserId = () => {
        if (sortedUsers.length === 0) return hoverUserId
        const index = findIndex(sortedUsers, ['uid', hoverUserId])
        if (index + 1 === sortedUsers.length) {
            return sortedUsers[0].uid
        } else {
            return sortedUsers[index + 1].uid
        }
    }

    const getPreviousUserId = () => {
        if (sortedUsers.length === 0) return hoverUserId
        const index = findIndex(sortedUsers, ['uid', hoverUserId])
        if (index <= 0) {
            return sortedUsers[sortedUsers.length - 1].uid
        } else {
            return sortedUsers[index - 1].uid
        }
    }

    const onPressEnter = e => {
        const index = findIndex(sortedUsers, ['uid', hoverUserId])
        if (index === -1) return
        onClickUser(e, sortedUsers[index])
    }

    const onKeyPress = (s, e, handler) => {
        switch (handler.key) {
            case 'up': {
                setHoverUserId(getPreviousUserId())
                break
            }
            case 'down': {
                setHoverUserId(getNextUserId())
                break
            }
            case 'enter': {
                onPressEnter(e)
                break
            }
            case 'esc': {
                e.preventDefault()
                e.stopPropagation()
                delayClosePopover()
                break
            }
        }
    }

    useEffect(() => {
        storeModal(ASSIGNEE_PICKER_MODAL_ID)
        return () => {
            removeModal(ASSIGNEE_PICKER_MODAL_ID)
        }
    }, [])

    const containerSizing = inSheet
        ? [localStyles.sheetContainer, sheetMaxHeight != null && { maxHeight: sheetMaxHeight }]
        : [applyPopoverWidth(), { maxHeight: getSafeAreaModalMaxHeight(height) }]

    return (
        allUsersCount > 0 && (
            <View style={[localStyles.container, containerSizing]}>
                <CustomScrollView
                    style={[localStyles.scroll, inSheet && localStyles.sheetScroll]}
                    showsVerticalScrollIndicator={false}
                >
                    <Hotkeys keyName={'up,down,enter,esc'} onKeyDown={onKeyPress} filter={e => true}>
                        <View style={inSheet ? localStyles.sheetHeader : localStyles.header}>
                            <Text style={[styles.title7, { color: '#ffffff' }]}>{header}</Text>
                            <Text style={[styles.body2, { color: colors.Text03 }]}>{subheader}</Text>
                        </View>
                    </Hotkeys>

                    {tabLists && (
                        <TabsHeader
                            activeTab={activeTab}
                            setActiveTab={changeTab}
                            usersAmount={0}
                            contactsAmount={0}
                            membersText="Project members"
                            style={localStyles.tabs}
                        />
                    )}

                    {tabLists && sortedUsers.length === 0 && (
                        <EmptyResults
                            text={translate(
                                activeTab === PROJECT_MEMBERS_TAB
                                    ? 'No project members to switch to'
                                    : 'No other contacts in this project'
                            )}
                            style={localStyles.emptyTab}
                        />
                    )}

                    <View style={wideSheet ? localStyles.wideGrid : undefined}>
                        {sortedUsers.map((user, i) => {
                            return (
                                <ModalUserItem
                                    key={i}
                                    user={user}
                                    onPress={e => onClickUser(e, user)}
                                    selectedUserId={selectedUserId}
                                    hoverUserId={hoverUserId}
                                />
                            )
                        })}
                    </View>

                    <StatusColumnSlot slot={SHEET_COLUMN_CLOSE}>
                        {columnButtonSize =>
                            columnButtonSize ? (
                                <StatusColumnIconButton icon="x" size={columnButtonSize} onPress={delayClosePopover} />
                            ) : (
                                <View style={localStyles.closeContainer}>
                                    <TouchableOpacity style={localStyles.closeButton} onPress={delayClosePopover}>
                                        <Icon name="x" size={24} color={colors.Text03} />
                                    </TouchableOpacity>
                                </View>
                            )
                        }
                    </StatusColumnSlot>
                </CustomScrollView>
            </View>
        )
    )
}

const localStyles = StyleSheet.create({
    container: {
        backgroundColor: colors.Secondary400,
        borderRadius: 4,
        boxShadow: themed.PopupShadow,
        elevation: 3,
    },
    sheetContainer: {
        width: '100%',
        minWidth: 0,
        maxWidth: '100%',
        backgroundColor: 'transparent',
        borderRadius: 0,
        boxShadow: 'none',
        elevation: 0,
    },
    scroll: {
        paddingTop: 16,
        paddingLeft: 16,
        paddingRight: 16,
        paddingBottom: 8,
    },
    sheetScroll: {
        paddingTop: 4,
    },
    header: {
        marginBottom: 20,
    },
    sheetHeader: {
        marginBottom: 12,
    },
    wideGrid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        columnGap: 20,
        rowGap: 4,
    },
    tabs: {
        marginTop: -12,
    },
    emptyTab: {
        paddingTop: 16,
        paddingBottom: 16,
    },
    closeContainer: {
        position: 'absolute',
        top: -4,
        right: -4,
    },
    closeButton: {
        alignItems: 'center',
        justifyContent: 'center',
    },

    userItem: {
        height: 48,
        paddingVertical: 12,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    itemSelected: {
        backgroundColor: hexColorToRGBa(colors.Text03, 0.16),
        borderRadius: 4,
        marginLeft: -8,
        paddingLeft: 8,
        marginRight: -8,
        paddingRight: 8,
    },
    userImage: {
        backgroundColor: colors.Text03,
        height: 32,
        width: 32,
        borderRadius: 100,
    },
    streamIcon: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        height: 32,
        width: 32,
        borderRadius: 100,
    },
    userImageSelected: {
        borderWidth: 2,
        borderColor: colors.Primary100,
    },
    userName: {
        color: '#ffffff',
        marginLeft: 8,
    },
    userNameSelected: {
        color: colors.Primary100,
    },
})
