import React, { useCallback } from 'react'
import { StyleSheet, View } from 'react-native'
import { useDispatch, useSelector } from 'react-redux'

import { clearPendingWebShareTarget, setTasksArrowButtonIsExpanded } from '../../redux/actions'
import { clearStoredWebShareTarget } from '../../utils/webShareTarget'
import SharedHelper from '../../utils/SharedHelper'
import useModalSizing from '../../hooks/useModalSizing'
import useVirtualKeyboardVisible from '../../hooks/useVirtualKeyboardVisible'
import { useVoiceCall } from '../UIComponents/AssistantVoiceCallProvider'
import { AUTOMATIC_PROJECT_OPTION } from '../UIComponents/FloatModals/SelectProjectModal/projectPickerConstants'
import { FEED_TASK_OBJECT_TYPE } from '../Feeds/Utils/FeedsConstants'
import ProjectHelper, {
    checkIfSelectedAllProjects,
    checkIfSelectedProject,
} from '../SettingsView/ProjectsSettings/ProjectHelper'
import AddTaskTag from '../Tags/AddTaskTag'
import { getMostVisibleTaskProjectId } from './visibleTaskProject'
import { colors } from '../styles/global'
import {
    FLOATING_ACTION_SIZE,
    FLOATING_ACTION_VIEWPORT_GAP,
    getFloatingActionBottom,
} from '../UIComponents/floatingActionLayout'

/**
 * AT-2575 — the task board owns one add-task action, independent of the active
 * board tab and of whichever project lines happen to be rendered in it.
 */
export default function FloatingAddTaskButton() {
    const dispatch = useDispatch()
    const voiceCall = useVoiceCall()
    const { safeAreaInsets } = useModalSizing()
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const selectedProject = useSelector(state => state.loggedUserProjects[selectedProjectIndex])
    const loggedUser = useSelector(state => state.loggedUser)
    const currentUser = useSelector(state => state.currentUser)
    const pendingWebShareTarget = useSelector(state => state.pendingWebShareTarget)
    const taskEditorCount = useSelector(state => state.taskEditorCount)
    const blockShortcuts = useSelector(state => state.blockShortcuts)
    const showAllProjectsByTime = useSelector(state => state.loggedUser.showAllProjectsByTime)
    const keyboardVisible = useVirtualKeyboardVisible()

    const inAllProjects = checkIfSelectedAllProjects(selectedProjectIndex)
    const inSelectedProject = checkIfSelectedProject(selectedProjectIndex)
    const projectId = inAllProjects ? AUTOMATIC_PROJECT_OPTION : selectedProject?.id
    const getInitialProjectId = useCallback(
        () =>
            inAllProjects && !showAllProjectsByTime
                ? getMostVisibleTaskProjectId() || AUTOMATIC_PROJECT_OPTION
                : projectId,
        [inAllProjects, showAllProjectsByTime, projectId]
    )
    const loggedUserCanUpdateProject =
        inSelectedProject &&
        (loggedUser?.uid === currentUser?.uid || !ProjectHelper.checkIfLoggedUserIsNormalUserInGuide(projectId)) &&
        SharedHelper.accessGranted(loggedUser, projectId)
    const canAddTask =
        voiceCall?.status === 'idle' &&
        !!projectId &&
        !currentUser?.temperature &&
        (inAllProjects || loggedUserCanUpdateProject)

    const consumeWebShareTarget = useCallback(() => {
        clearStoredWebShareTarget()
        dispatch(clearPendingWebShareTarget())
    }, [dispatch])
    const expandSelectedProjectTaskList = useCallback(() => {
        dispatch(setTasksArrowButtonIsExpanded(true))
    }, [dispatch])

    if (!canAddTask) return null

    // Hidden, never unmounted: AddTaskTag owns the add-task popup and its web-share
    // auto-open, so unmounting would tear those down. AT-3076: the software keyboard
    // hides it too, because the "+" otherwise floats over (or rides on top of) the
    // keyboard while the user types in any other field.
    const hidden = taskEditorCount > 0 || keyboardVisible

    return (
        <View
            testID="floating-add-task-button"
            style={[
                localStyles.floating,
                hidden && localStyles.hidden,
                {
                    // No right inset: this sits inside the app tree, which <body>
                    // already pads by the side safe-area insets. Only the bottom
                    // (home indicator) is left to each control.
                    right: FLOATING_ACTION_VIEWPORT_GAP,
                    bottom: getFloatingActionBottom(safeAreaInsets.bottom),
                },
            ]}
            pointerEvents={hidden ? 'none' : 'auto'}
            accessibilityElementsHidden={hidden}
            importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
        >
            <AddTaskTag
                projectId={projectId}
                getInitialProjectId={getInitialProjectId}
                sourceType={FEED_TASK_OBJECT_TYPE}
                expandTaskListIfNeeded={true}
                setPressedShowMoreMainSection={inSelectedProject ? expandSelectedProjectTaskList : undefined}
                showProjectSelector={inAllProjects ? true : undefined}
                primary={true}
                forceShrink={true}
                headerAction={true}
                iconSize={24}
                floating={true}
                style={localStyles.button}
                initialTaskName={pendingWebShareTarget?.taskName}
                autoOpenKey={pendingWebShareTarget?.id}
                onAutoOpen={consumeWebShareTarget}
                plusShortcutEnabled={!hidden && !blockShortcuts}
                // AT-2823: press and hold → the popup opens straight into the title mic's
                // push-to-talk hold; release creates the task from what was said.
                holdToDictate={true}
                // PT-5424: a hold starts on "Automatic" in All projects (never on the most visible
                // project or whatever the previous popup ended on), and on the open project inside a
                // single project. A tap keeps resolving the project as before.
                holdToDictateProjectId={inAllProjects ? AUTOMATIC_PROJECT_OPTION : projectId}
            />
        </View>
    )
}

const localStyles = StyleSheet.create({
    floating: {
        // MainViewsContainer renders this through CustomScrollView.fixedChildren,
        // outside the scrolling content. Absolute positioning therefore pins it
        // to the visible task viewport without relying on fixed descendants of a
        // browser scroller.
        position: 'absolute',
        zIndex: 9000,
        borderRadius: FLOATING_ACTION_SIZE / 2,
    },
    button: {
        width: FLOATING_ACTION_SIZE,
        height: FLOATING_ACTION_SIZE,
        borderRadius: FLOATING_ACTION_SIZE / 2,
        paddingHorizontal: 0,
        backgroundColor: colors.Primary100,
        borderColor: colors.Primary100,
        boxShadow: '0px 6px 16px rgba(4,20,47,0.24)',
    },
    hidden: {
        opacity: 0,
    },
})
