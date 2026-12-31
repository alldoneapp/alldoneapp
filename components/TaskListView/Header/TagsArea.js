import React from 'react'
import { useTaskHierarchy } from '../TaskHierarchy'
import { flatListStyles, useFlatList } from '../flatList'
import FlatStripMilestone from './FlatStripMilestone'
import AddTaskTag from '../../Tags/AddTaskTag'
import AddGoalTag from '../../Tags/AddGoalTag'
import { FEED_TASK_OBJECT_TYPE } from '../../Feeds/Utils/FeedsConstants'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSelector } from 'react-redux'

import Icon from '../../Icon'
import styles, { colors, windowTagStyle } from '../../styles/global'
import { translate } from '../../../i18n/TranslationService'
import SharedHelper from '../../../utils/SharedHelper'
import ProjectHelper from '../../SettingsView/ProjectsSettings/ProjectHelper'
import TaskHeaderMoreButton from '../../UIComponents/FloatModals/MorePopupsOfMainViews/Tasks/TaskHeaderMoreButton'
import GoalMoreButton from '../../UIComponents/FloatModals/MorePopupsOfMainViews/Goals/GoalMoreButton'
import { alphaColor, themed } from '../../../Themes/colorMode'

export default function TagsArea({
    projectId,
    mobile,
    onClickWorkflowIndicator,
    showWorkflow,
    showTaskMore,
    showGoalMore,
}) {
    const taskHierarchy = useTaskHierarchy()
    const flat = useFlatList()
    const loggedUser = useSelector(state => state.loggedUser)
    const currentUserId = useSelector(state => state.currentUser.uid)
    const taskViewToggleSection = useSelector(state => state.taskViewToggleSection)
    const accessGranted = SharedHelper.accessGranted(loggedUser, projectId)

    const workflowLabel = translate('Workflow')

    const loggedUserIsBoardOwner = loggedUser.uid === currentUserId
    const loggedUserCanUpdateObject =
        loggedUserIsBoardOwner || !ProjectHelper.checkIfLoggedUserIsNormalUserInGuide(projectId)

    const canUseActions = loggedUserCanUpdateObject && accessGranted
    const showTaskActions = showTaskMore && canUseActions && taskViewToggleSection === 'Open'
    const showGoalActions = showGoalMore && canUseActions
    // AT-3448: on a phone the strip has no room for it beside the project's name.
    const workflowInMenu = flat && mobile && showTaskActions

    return (
        <View
            style={[localStyles.container, taskHierarchy && { height: mobile ? 36 : 32, maxHeight: mobile ? 36 : 32 }]}
        >
            {flat && showTaskMore && <FlatStripMilestone projectId={projectId} />}
            {showWorkflow && !workflowInMenu && (
                <TouchableOpacity
                    style={[localStyles.workflowIndicator, flat && localStyles.flatWorkflowIndicator]}
                    onPress={onClickWorkflowIndicator}
                    disabled={!accessGranted}
                    accessibilityLabel={workflowLabel}
                    title={mobile ? workflowLabel : undefined}
                >
                    <Icon name="next-workflow" size={16} color={colors.Text03} style={localStyles.workflowIcon} />
                    {!mobile && (
                        <Text
                            style={[
                                styles.subtitle2,
                                localStyles.workflowLabel,
                                windowTagStyle(),
                                flat && localStyles.flatWorkflowLabel,
                            ]}
                        >
                            {workflowLabel}
                        </Text>
                    )}
                </TouchableOpacity>
            )}
            {flat && showTaskActions && (
                <AddTaskTag plain projectId={projectId} sourceType={FEED_TASK_OBJECT_TYPE} expandTaskListIfNeeded />
            )}
            {showTaskActions && (
                <TaskHeaderMoreButton
                    projectIdOverride={projectId}
                    userId={currentUserId}
                    wrapperStyle={[localStyles.taskMoreWrapper, taskHierarchy && { marginLeft: 6, marginTop: 0 }]}
                    buttonStyle={[
                        localStyles.taskMoreButton,
                        taskHierarchy && localStyles.headerMoreButton,
                        taskHierarchy && mobile && { width: 36, height: 36 },
                    ]}
                    iconSize={flat ? 20 : 16}
                    iconColor={taskHierarchy ? colors.Text02 : undefined}
                    onWorkflowPress={workflowInMenu && showWorkflow ? onClickWorkflowIndicator : undefined}
                />
            )}
            {flat && showGoalActions && <AddGoalTag plain projectId={projectId} />}
            {showGoalActions && (
                <GoalMoreButton
                    projectId={projectId}
                    wrapperStyle={localStyles.goalMoreWrapper}
                    buttonStyle={localStyles.goalMoreButton}
                    iconSize={flat ? 20 : 16}
                />
            )}
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        height: 24,
        maxHeight: 24,
        // Same rule as the other project-line action clusters: the title block on the left is the
        // one that gives way, so these controls are never squashed on narrow screens (AT-2263).
        flexShrink: 0,
    },
    workflowIndicator: {
        height: 24,
        backgroundColor: colors.Grey300,
        paddingHorizontal: 4,
        borderRadius: 50,
        flexDirection: 'row',
        alignItems: 'center',
    },
    flatWorkflowIndicator: {
        height: 32,
        backgroundColor: 'transparent',
    },
    flatWorkflowLabel: {
        ...flatListStyles.info,
        color: colors.Text02,
    },
    workflowIcon: {
        marginHorizontal: 4,
    },
    workflowLabel: {
        color: colors.Text03,
        marginLeft: 2,
        marginRight: 4,
    },
    headerMoreButton: {
        width: 32,
        height: 32,
        borderRadius: 8,
        backgroundColor: alphaColor(themed.Surface, 0.85),
    },
    taskMoreWrapper: {
        marginLeft: 2,
        marginTop: 3,
    },
    taskMoreButton: {
        width: 18,
        height: 18,
        minWidth: 18,
        minHeight: 18,
    },
    goalMoreWrapper: {
        marginLeft: 2,
        marginTop: 3,
    },
    goalMoreButton: {
        width: 18,
        height: 18,
        minWidth: 18,
        minHeight: 18,
    },
})
