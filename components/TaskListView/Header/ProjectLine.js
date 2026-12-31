import React from 'react'
import { flatListStyles, useFlatList } from '../flatList'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'
import { dismissAllPopups, popoverToSafePosition } from '../../../utils/HelperFunctions'
import {
    setSelectedNavItem,
    setSelectedTypeOfProject,
    storeCurrentUser,
    switchProject,
    storeLoggedUser,
} from '../../../redux/actions'
import styles, { colors } from '../../styles/global'
import { PROJECT_TYPE_ACTIVE } from '../../SettingsView/ProjectsSettings/ProjectsSettings'
import ProjectHelper, { ALL_PROJECTS_INDEX } from '../../SettingsView/ProjectsSettings/ProjectHelper'
import SelectProjectModalInSearch, {
    ALL_PROJECTS_OPTION,
} from '../../UIComponents/FloatModals/SelectProjectModal/SelectProjectModalInSearch'
import { translate } from '../../../i18n/TranslationService'
import NavigationService from '../../../utils/NavigationService'
import ColoredCircleSmall from '../../SidebarMenu/ProjectFolding/ProjectItem/ColoredCircleSmall'
import { DV_TAB_PROJECT_PROPERTIES, DV_TAB_ROOT_GOALS } from '../../../utils/TabNavigationConstants'
import { allGoals } from '../../AllSections/allSectionHelper'
import withSafePopover from '../../UIComponents/HOC/withSafePopover'
import AppPopover from '../../UIComponents/ModalShell/AppPopover'
import useWindowSize from '../../../utils/useWindowSize'
import { getSafeAreaViewportHeightCap } from '../../../utils/modalSafeArea'
import { pinPopoverInsideWindow } from '../../../utils/popoverPositioning'
import { HEADER_POPOVER_HEIGHT_FRACTION, HEADER_POPOVER_OFFSET } from '../../styles/modals'
import HeaderPickerArrow from './HeaderPickerArrow'
import { switchToProjectFromLine } from './projectLineSelection'

function ProjectLine({ projectIndex, user, badge, openPopover, closePopover, isOpen, textColor }) {
    const [, windowHeight] = useWindowSize()
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const project = useSelector(state => state.loggedUserProjects[projectIndex])
    const loggedUserProjects = useSelector(state => state.loggedUserProjects)
    const selectedSidebarTab = useSelector(state => state.selectedSidebarTab)
    const loggedUser = useSelector(state => state.loggedUser)
    const mobile = useSelector(state => state.smallScreenNavigation)
    const flat = useFlatList()
    const dispatch = useDispatch()

    if (!project) return null

    const onProjectClick = projectId => {
        const projectType =
            projectId === ALL_PROJECTS_OPTION
                ? PROJECT_TYPE_ACTIVE
                : ProjectHelper.getTypeOfProject(loggedUser, projectId)
        const projectIndex =
            projectId === ALL_PROJECTS_OPTION ? ALL_PROJECTS_INDEX : ProjectHelper.getProjectIndexById(projectId)

        if (selectedProjectIndex === projectIndex && selectedProjectIndex > 0) {
            NavigationService.navigate('ProjectDetailedView', {
                projectIndex,
            })
            dispatch(setSelectedNavItem(DV_TAB_PROJECT_PROPERTIES))
        } else {
            const isGuide = ProjectHelper.checkIfProjectIsGuide(projectIndex)
            const newCurrentUser = selectedSidebarTab === DV_TAB_ROOT_GOALS && !isGuide ? allGoals : loggedUser

            if (projectId !== ALL_PROJECTS_OPTION) {
                dispatch(storeLoggedUser({ ...loggedUser, showAllProjectsByTime: false }))
            }

            dispatch([
                switchProject(projectIndex),
                storeCurrentUser(newCurrentUser),
                setSelectedTypeOfProject(projectType || PROJECT_TYPE_ACTIVE),
            ])
        }

        closePopover()
        dismissAllPopups()
    }

    const navigateToProjectFromAllProjects = () => {
        if (loggedUser.isAnonymous) {
            openProjectDetailView()
        } else {
            if (selectedProjectIndex === project.index) {
                openPopover()
            } else {
                switchToProjectFromLine({ dispatch, project, user, loggedUser, selectedSidebarTab })
            }
        }
    }

    // A press opens the project picker only on the selected project; elsewhere it switches to it.
    const opensPicker = !loggedUser.isAnonymous && selectedProjectIndex === project.index

    const openProjectDetailView = () => {
        NavigationService.navigate('ProjectDetailedView', {
            projectIndex: project.index,
        })
        dispatch(setSelectedNavItem(DV_TAB_PROJECT_PROPERTIES))
    }

    const trigger = (
        <TouchableOpacity
            style={[localStyles.titleContainer, { flex: 1 }]}
            onPress={navigateToProjectFromAllProjects}
            accessible={false}
        >
            <View style={[localStyles.titleContainer, { flex: 1 }]}>
                <ColoredCircleSmall
                    size={flat ? 12 : 16}
                    color={project.color}
                    isGuide={!!project.parentTemplateId}
                    containerStyle={flat ? localStyles.flatCircle : { marginHorizontal: 4 }}
                    projectId={project.id}
                />
                <Text
                    style={[
                        styles.subtitle1,
                        localStyles.projectName,
                        textColor && { color: textColor },
                        (opensPicker || flat) && localStyles.shrinkingName,
                        flat && localStyles.flatName,
                        flat && !mobile && flatListStyles.titleOnDesktop,
                    ]}
                    numberOfLines={1}
                >
                    {project.name}
                </Text>
                {opensPicker && <HeaderPickerArrow color={textColor} />}
                {badge}
            </View>
        </TouchableOpacity>
    )

    return isOpen ? (
        <AppPopover
            isOpen={true}
            position={mobile ? ['bottom'] : ['bottom', 'top', 'right', 'left']}
            align="start"
            padding={4}
            disableReposition={true}
            onClickOutside={closePopover}
            containerStyle={
                mobile
                    ? {
                          // AT-2339: `80vh` is a fraction of the RAW viewport,
                          // so it never accounted for the status bar or the
                          // home indicator below the pinned top offset.
                          maxHeight: getSafeAreaViewportHeightCap(
                              windowHeight,
                              HEADER_POPOVER_HEIGHT_FRACTION,
                              HEADER_POPOVER_OFFSET.top
                          ),
                          overflow: 'auto',
                          position: 'fixed',
                          zIndex: 9999,
                      }
                    : undefined
            }
            contentLocation={
                mobile
                    ? // Force position for small screens. `disableReposition`
                      // means the library never nudges this into the safe
                      // rectangle, so the offset has to absorb the insets
                      // itself — otherwise a 59px Dynamic Island leaves the
                      // hard-coded `top: 60` one pixel of clearance.
                      args => pinPopoverInsideWindow(args, HEADER_POPOVER_OFFSET)
                    : args => popoverToSafePosition(args, mobile)
            }
            content={
                <SelectProjectModalInSearch
                    projectId={project.id}
                    closePopover={closePopover}
                    projects={loggedUserProjects}
                    headerText={translate('Switch project')}
                    subheaderText={translate('Select the project to switch to')}
                    setSelectedProjectId={onProjectClick}
                    positionInPlace={true}
                    showGuideTab={true}
                    showTemplateTab={loggedUser.realTemplateProjectIds.length > 0}
                    showArchivedTab={true}
                    showAllProjects={true}
                />
            }
        >
            {trigger}
        </AppPopover>
    ) : (
        trigger
    )
}

const localStyles = StyleSheet.create({
    titleContainer: {
        alignItems: 'center',
        justifyContent: 'flex-start',
        flexDirection: 'row',
    },
    projectName: {
        paddingLeft: 4,
        color: colors.Text01,
    },
    shrinkingName: {
        flexShrink: 1,
    },
    flatCircle: {
        marginRight: 4,
    },
    flatName: {
        fontSize: 15,
        lineHeight: 20,
        letterSpacing: 0,
        minWidth: 0,
    },
})

export default withSafePopover(ProjectLine)
