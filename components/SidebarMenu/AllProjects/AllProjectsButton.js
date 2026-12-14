import React, { useContext, useEffect } from 'react'
import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'

import {
    hideFloatPopup,
    hideGlobalSearchPopup,
    hideWebSideBar,
    navigateToAllProjectsTasks,
    setGlobalSearchResults,
    updateFeedActiveTab,
} from '../../../redux/actions'
import styles, { em2px, SIDEBAR_ROW_HEIGHT } from '../../styles/global'
import { PROJECT_TYPE_ACTIVE, PROJECT_TYPE_GUIDE } from '../../SettingsView/ProjectsSettings/ProjectsSettings'
import { checkIfSelectedAllProjects } from '../../SettingsView/ProjectsSettings/ProjectHelper'
import NavigationService from '../../../utils/NavigationService'
import store from '../../../redux/store'
import { SIDEBAR_PICK_DATASET } from '../LoggedUserSidebar/touchFloatDismiss'
import { FOLLOWED_TAB } from '../../Feeds/Utils/FeedsConstants'
import { ROOT_ROUTES } from '../../../utils/TabNavigationConstants'
import { exitsOpenModals } from '../../ModalsManager/modalsManager'
import { getTheme } from '../../../Themes/Themes'
import { Themes } from '../Themes'
import { translate } from '../../../i18n/TranslationService'
import useCollapsibleSidebar from '../Collapsible/UseCollapsibleSidebar'
import useOnHover from '../../../hooks/UseOnHover'
import AmountBadgeContainer from './AmountBadgeContainer'
import ItemShortcut from '../Items/Common/ItemShortcut'
import { isSimpleSidebarNavigation } from '../../../utils/SidebarNavigationModes'
import AmountBadge from '../ProjectFolding/Common/AmountBadge'
import getAllProjectsOpenTasksAmount from '../../../utils/Tasks/getAllProjectsOpenTasksAmount'
import AnnaWorkspaceNavigationContext from '../../Anna/AnnaWorkspaceNavigationContext'
import useAnnaAloneSidebar from '../SectionsTop/useAnnaAloneSidebar'

export default function AllProjectsButton() {
    const dispatch = useDispatch()
    const showAlldone = useContext(AnnaWorkspaceNavigationContext)
    const showShortcuts = useSelector(state => state.showShortcuts)
    const showFloatPopup = useSelector(state => state.showFloatPopup)
    const themeName = useSelector(state => state.loggedUser.themeName)
    const loggedUserPhotoURL = useSelector(state => state.loggedUser.photoURL)
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const selectedTypeOfProject = useSelector(state => state.selectedTypeOfProject)
    const shortcutSelectedProjectIndex = useSelector(state => state.shortcutSelectedProjectIndex)
    const route = useSelector(state => state.route)
    const sidebarNavigationMode = useSelector(state => state.loggedUser.sidebarNavigationMode)
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const sidebarNumbers = useSelector(state => state.sidebarNumbers)
    const archivedProjectIds = useSelector(state => state.loggedUser.archivedProjectIds)
    const templateProjectIds = useSelector(state => state.loggedUser.templateProjectIds)

    const inAllProjects = checkIfSelectedAllProjects(selectedProjectIndex)
    const simpleNavigation = isSimpleSidebarNavigation(sidebarNavigationMode)
    // AT-3121, "Anna on top": not marked while Anna is alone on screen; a press then leaves the chat.
    const { annaAlone, leaveChat } = useAnnaAloneSidebar()

    const { expanded } = useCollapsibleSidebar()

    const highlight =
        !annaAlone &&
        checkIfSelectedAllProjects(selectedProjectIndex) &&
        (selectedTypeOfProject === PROJECT_TYPE_ACTIVE || selectedTypeOfProject === PROJECT_TYPE_GUIDE)

    const showShortcut = showShortcuts && showFloatPopup === 0 && !exitsOpenModals()
    const { hover, onHover, offHover } = useOnHover(highlight, highlight)

    const theme = getTheme(Themes, themeName, 'CustomSideMenu.AllProjects')

    const allProjectsTasksAmount = getAllProjectsOpenTasksAmount(
        sidebarNumbers,
        loggedUserId,
        archivedProjectIds,
        templateProjectIds
    )

    useEffect(() => {
        if (checkIfSelectedAllProjects(shortcutSelectedProjectIndex)) onPress()
    }, [shortcutSelectedProjectIndex])

    const onPress = e => {
        e?.preventDefault()
        if (annaAlone) leaveChat()
        else showAlldone()

        if (!ROOT_ROUTES.includes(route)) NavigationService.navigate('Root')

        dispatch([
            hideFloatPopup(),
            updateFeedActiveTab(FOLLOWED_TAB),
            hideGlobalSearchPopup(),
            setGlobalSearchResults(null),
            // In every sidebar mode All projects opens its tasks (AT-3121 kept the section for a while).
            navigateToAllProjectsTasks(),
            // Like a project: the phone drawer closes after the pick (2026-12-14).
            ...(store.getState().smallScreenNavigation ? [hideWebSideBar()] : []),
        ])
    }

    return (
        <TouchableOpacity
            style={[
                ...(highlight
                    ? [localStyles.containerActive, theme.containerActive]
                    : [localStyles.containerInactive, theme.containerInactive]),
                !expanded && localStyles.containerCollapsed,
                !highlight && hover && theme.containerActive,
            ]}
            onPress={onPress}
            onMouseEnter={onHover}
            onMouseLeave={offHover}
            dataSet={SIDEBAR_PICK_DATASET}
        >
            {showShortcut && <ItemShortcut shortcut={'0'} />}

            <View style={localStyles.innerContainer}>
                <Image source={{ uri: loggedUserPhotoURL }} style={localStyles.userImage} />
                {expanded && (
                    <Text
                        style={
                            inAllProjects
                                ? [localStyles.title, theme.title]
                                : [localStyles.titleInactive, theme.titleInactive]
                        }
                    >
                        {translate('All projects')}
                    </Text>
                )}
            </View>

            {simpleNavigation && expanded && allProjectsTasksAmount > 0 && (
                <View style={localStyles.simpleAmountContainer}>
                    <AmountBadge amount={allProjectsTasksAmount} highlight={inAllProjects} active={inAllProjects} />
                </View>
            )}
            {!simpleNavigation && !inAllProjects && <AmountBadgeContainer />}
        </TouchableOpacity>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
    },
    containerActive: {
        paddingLeft: 24,
        alignItems: 'center',
        flexDirection: 'row',
        height: SIDEBAR_ROW_HEIGHT,
        justifyContent: 'space-between',
    },
    containerInactive: {
        paddingLeft: 24,
        opacity: 0.8,
        alignItems: 'center',
        flexDirection: 'row',
        height: SIDEBAR_ROW_HEIGHT,
        justifyContent: 'space-between',
    },

    containerCollapsed: {
        paddingLeft: 17,
    },
    innerContainer: {
        alignItems: 'center',
        flexDirection: 'row',
    },
    userImage: {
        height: 22,
        width: 22,
        borderRadius: 100,
        marginRight: 10,
    },
    title: {
        ...styles.subtitle1,
    },
    titleInactive: {
        fontFamily: 'Roboto-Regular',
        fontSize: 16,
        lineHeight: 24,
        letterSpacing: em2px(0.02),
    },
    simpleAmountContainer: {
        marginRight: 24,
        paddingLeft: 8,
        flexDirection: 'row',
    },
})
