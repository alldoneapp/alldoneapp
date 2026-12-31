import React, { useEffect, useState, useRef, useDebugValue } from 'react'
import { Animated, StyleSheet, View } from 'react-native'
import GoalItem from '../../GoalsView/GoalItem'
import Backend from '../../../utils/BackendBridge'
import { useSelector } from 'react-redux'
import TasksList from './TasksList'
import NewTaskSection from './NewTaskSection'
import SortModeActiveInfo from '../../GoalsView/SortModeActiveInfo'
import v4 from 'uuid/v4'
import ProjectHelper from '../../SettingsView/ProjectsSettings/ProjectHelper'
import { objectIsLockedForUser } from '../../Guides/guidesHelper'
import LockedGoalModal from '../../UIComponents/FloatModals/LockedGoalModal/LockedGoalModal'
import GoalIndicator from '../GoalIndicator'
import useOptimisticGoalPostponeHidden from '../../GoalsView/useOptimisticGoalPostponeHidden'
import useGoalSectionExitMotion from './goalSectionExitMotion'
import useGoalPostponeMotion from './goalPostponeMotion'
import useProjectPostponePreview from '../../../hooks/useProjectPostponePreview'
import {
    allTasksHiddenByProjectPostpone,
    goalStaysTodayThroughProjectPostpone,
} from '../../../utils/backends/Tasks/optimisticProjectPostpone'
import {
    useTaskHierarchyFrame,
    useProjectSectionBorder,
    taskHierarchyStyles,
    TaskHierarchyGoalOutline,
} from '../TaskHierarchy'
import { flatListStyles, useFlatList } from '../flatList'

export default function ParentGoalSection({
    projectId,
    dateIndex,
    goalId,
    isActiveOrganizeMode,
    taskList,
    taskListIndex,
    containerStyle,
    nestedTaskListIndex,
    isObservedTask,
    isToReviewTask,
    isSuggested,
    inMainSection,
    goalIndex,
    amountToRender,
    instanceKey,
    expandTasksList,
    isTemplateProject,
    focusedTaskId,
    exitRunId = 0,
    postponeMotionEnabled = false,
}) {
    const taskHierarchy = useTaskHierarchyFrame()
    const flat = useFlatList()
    const projectBorderColor = useProjectSectionBorder()
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const isMiddleScreen = useSelector(state => state.isMiddleScreen)
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const currentUserId = useSelector(state => state.currentUser.uid)
    const isAnonymous = useSelector(state => state.loggedUser.isAnonymous)
    const unlockedKeysByGuides = useSelector(state => state.loggedUser.unlockedKeysByGuides)
    const subtaskByTaskStore = useSelector(state => state.subtaskByTaskStore[instanceKey])
    const subtaskByTask = subtaskByTaskStore ? subtaskByTaskStore : {}
    const activeEditMode = useSelector(state => state.activeEditMode)
    const cachedGoal = useSelector(state => state.goalsByProjectInTasks?.[projectId]?.[goalId])
    // The task cold-start projection restores the previous goal snapshot before this component
    // mounts. Use it for the first paint instead of hiding the task rows until the per-goal live
    // listener completes; that listener still replaces this value as soon as Firestore answers.
    const [goal, setGoal] = useState(cachedGoal || null)
    const [editing, setEditing] = useState(false)
    const [showingTasks, setShowingTasks] = useState(true)
    const dismissibleRef = useRef(null)
    // AT-2160: keep this above the early return — hooks must run on every render.
    const hiddenByOptimisticPostpone = useOptimisticGoalPostponeHidden(projectId, goalId)
    // AT-3188: a project-row postpone that hides every row of this goal hides its header too, the
    // way a goal-row postpone does, instead of leaving an empty goal until the cloud write lands.
    // The follow-up moves the goal's own Today reminder with it. A goal that stays on Today through
    // its own reminder (out of the postpone's scope) keeps its header, as it will after persistence.
    const projectPostponeEntry = useProjectPostponePreview(projectId)
    const hiddenByProjectPostpone =
        !isObservedTask &&
        !isToReviewTask &&
        !isSuggested &&
        allTasksHiddenByProjectPostpone(taskList, projectPostponeEntry, subtaskByTask) &&
        !goalStaysTodayThroughProjectPostpone(goal, projectPostponeEntry)
    /**
     * AT-2507 — the graceful departure this block plays when its goal leaves today's list because
     * everything under it is done. `exitRunId` is 0 for every ordinary section, so an ordinary
     * block carries no animated wrapper at all. `MainSection` decides WHETHER a section is leaving
     * and keeps it mounted for the run; this only draws it.
     */
    const sectionExitMotion = useGoalSectionExitMotion(exitRunId)
    const goalPostponeMotion = useGoalPostponeMotion({
        enabled: postponeMotionEnabled,
        projectId,
        goalId,
    })
    const sectionStyle = goalPostponeMotion.sectionStyle || sectionExitMotion.sectionStyle

    const setDismissibleRefs = ref => {
        dismissibleRef.current = ref
    }

    const openEdition = () => {
        if (!activeEditMode) {
            dismissibleRef.current.toggleModal()
        }
    }

    const closeEdition = (refKey, forceAction) => {
        dismissibleRef.current.closeModal(false, forceAction)
    }

    useEffect(() => {
        const watcherKey = v4()
        Backend.watchGoal(projectId, goalId, watcherKey, setGoal)
        return () => {
            Backend.unwatch(watcherKey)
        }
    }, [])

    useEffect(() => {
        if (isActiveOrganizeMode) setShowingTasks(true)
    }, [isActiveOrganizeMode])

    const loggedUserIsGoalOwner = goal && loggedUserId === goal.ownerId
    const loggedUserCanUpdateObject =
        loggedUserIsGoalOwner || !ProjectHelper.checkIfLoggedUserIsNormalUserInGuide(projectId)

    const isLocked = objectIsLockedForUser(
        projectId,
        unlockedKeysByGuides,
        goal ? goal.lockKey : '',
        goal ? goal.ownerId : ''
    )

    const toggleTasksList = () => {
        setShowingTasks(state => !state)
    }

    // AT-2160: hides the goal row *and* the tasks under it, which is what the cascade will do
    // once the server transaction lands.
    if (hiddenByOptimisticPostpone || hiddenByProjectPostpone) return null

    return (
        <Animated.View
            onLayout={sectionExitMotion.onSectionLayout}
            style={[
                containerStyle,
                flat && flatListStyles.group,
                taskHierarchy && taskHierarchyStyles.group,
                taskHierarchy && taskHierarchyStyles.goalGroup,
                taskHierarchy && projectBorderColor && { borderColor: projectBorderColor },
                isLocked &&
                    showingTasks &&
                    !isAnonymous && { minHeight: (smallScreenNavigation ? 332 : 258) + (editing ? 168 : 86) },
                // Last, so the pinned height wins over the locked-goal `minHeight` above it — a
                // floor left in place would stop the collapse dead at 258px.
                sectionStyle,
            ]}
        >
            {!isMiddleScreen && !smallScreenNavigation && (
                <GoalIndicator
                    inEditMode={editing}
                    dismissibleRef={dismissibleRef.current}
                    toggleTasksList={toggleTasksList}
                    showingTasks={showingTasks}
                />
            )}
            {goal && (
                <GoalItem
                    goal={goal}
                    projectId={projectId}
                    setDismissibleRefs={setDismissibleRefs}
                    openEdition={openEdition}
                    closeEdition={closeEdition}
                    isActiveOrganizeModeInTasks={isActiveOrganizeMode}
                    inParentGoal={true}
                    parentGoaltasks={taskList}
                    areObservedTask={isObservedTask}
                    refKey={`${goal.id}${dateIndex}${taskListIndex}${nestedTaskListIndex ? nestedTaskListIndex : ''}`}
                    setEditing={setEditing}
                    showingTasks={showingTasks}
                    toggleTasksList={toggleTasksList}
                />
            )}
            {goal && showingTasks && (
                <View
                    style={[isLocked && localStyles.blurry, taskHierarchy && { paddingBottom: 8 }]}
                    pointerEvents={isLocked ? 'none' : 'auto'}
                >
                    {loggedUserCanUpdateObject && inMainSection && !isTemplateProject ? (
                        isActiveOrganizeMode ? (
                            <SortModeActiveInfo containerStyle={{ paddingLeft: flat ? 16 : 8 }} />
                        ) : (
                            <NewTaskSection
                                projectId={projectId}
                                originalParentGoal={goal}
                                instanceKey={instanceKey}
                                dateIndex={dateIndex}
                                isLocked={isLocked}
                            />
                        )
                    ) : null}
                    <TasksList
                        projectId={projectId}
                        dateIndex={dateIndex}
                        subtaskByTask={subtaskByTask}
                        isActiveOrganizeMode={isActiveOrganizeMode}
                        taskList={taskList}
                        taskListIndex={taskListIndex}
                        isObservedTask={isObservedTask}
                        isToReviewTask={isToReviewTask}
                        isSuggested={isSuggested}
                        goalIndex={goalIndex}
                        amountToRender={amountToRender}
                        instanceKey={instanceKey}
                        inParentGoal={true}
                        focusedTaskId={focusedTaskId}
                    />
                    {loggedUserCanUpdateObject && inMainSection && isTemplateProject ? (
                        isActiveOrganizeMode ? (
                            <SortModeActiveInfo containerStyle={{ paddingLeft: flat ? 16 : 8 }} />
                        ) : (
                            <NewTaskSection
                                projectId={projectId}
                                originalParentGoal={goal}
                                instanceKey={instanceKey}
                                dateIndex={dateIndex}
                                expandTasksList={expandTasksList}
                                isLocked={isLocked}
                            />
                        )
                    ) : null}
                </View>
            )}
            {isLocked && !isAnonymous && showingTasks ? (
                <LockedGoalModal
                    projectId={projectId}
                    lockKey={goal.lockKey}
                    editing={editing}
                    goalId={goal.id}
                    ownerId={goal.ownerId}
                    tasks={taskList}
                    date={goal.assigneesReminderDate[currentUserId]}
                />
            ) : null}
            <TaskHierarchyGoalOutline />
        </Animated.View>
    )
}

const localStyles = StyleSheet.create({
    blurry: {
        filter: 'blur(3px)',
        userSelect: 'none',
    },
})
