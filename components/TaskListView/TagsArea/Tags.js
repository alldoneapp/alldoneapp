import v4 from 'uuid/v4'
import React, { useState, useEffect } from 'react'
import { translate } from '../../../i18n/TranslationService'
import { useFlatList } from '../flatList'
import FlatInfoText from './FlatInfoText'
import { Image, StyleSheet, View } from 'react-native'
import moment from 'moment'
import { useSelector } from 'react-redux'

import { colors } from '../../styles/global'
import Icon from '../../Icon'
import TaskEstimation from '../../Tags/TaskEstimation'
import TaskSubTasks from '../../Tags/TaskSubTasks'
import TaskSummation from '../../Tags/TaskSummation'
import TaskRecurrence from '../../Tags/TaskRecurrence'
import TasksHelper, { OPEN_STEP, RECURRENCE_NEVER } from '../Utils/TasksHelper'
import TaskCommentsWrapper from '../../Tags/TaskCommentsWrapper'
import { useTaskCommentUnreadDot } from '../../Tags/taskCommentUnreadDot'
import DateTagButton from '../../UIControls/DateTagButton'
import BacklinksTag from '../../Tags/BacklinksTag'
import PrivacyTag from '../../Tags/PrivacyTag'
import { FEED_TASK_OBJECT_TYPE } from '../../Feeds/Utils/FeedsConstants'
import DescriptionTag from '../../Tags/DescriptionTag'
import { LINKED_OBJECT_TYPE_TASK, getDvMainTabLink } from '../../../utils/LinkingHelper'
import ObjectNoteTag from '../../Tags/ObjectNoteTag'
import { getEstimationRealValue } from '../../../utils/EstimationHelper'
import CounterTag from '../../Tags/CounterTag'
import TaskTypeTag from '../../Tags/TaskTypeTag'
import ProjectTag from '../../Tags/ProjectTag'
import TaskIdTag from '../../Tags/TaskIdTag'
import MeetingReviewChip from '../../MeetingReview/MeetingReviewChip'
import { DV_TAB_GOAL_LINKED_TASKS } from '../../../utils/TabNavigationConstants'
import { WORKSTREAM_ID_PREFIX } from '../../Workstreams/WorkstreamHelper'
import Backend from '../../../utils/BackendBridge'
import URLTrigger from '../../../URLSystem/URLTrigger'
import NavigationService from '../../../utils/NavigationService'
import ProjectHelper from '../../SettingsView/ProjectsSettings/ProjectHelper'
import { setTaskDescription, setTaskDueDate, setTaskToBacklog } from '../../../utils/backends/Tasks/tasksFirestore'
import GoalTag from '../../Tags/GoalTag'
import { checkIfInMyDay, checkIfInMyDayOpenTab } from '../../MyDayView/MyDayTasks/MyDayOpenTasks/myDayOpenTasksHelper'
import AlertTag from '../../Tags/AlertTag'
import TranscribeTag from '../../Tags/TranscribeTag'
import MergeStatusTag from '../../Tags/MergeStatusTag'
import SuggestedGoalTag from '../../Tags/SuggestedGoalTag'
import { hasPendingGoalSuggestion } from '../../../utils/TaskGoalSuggestion'
import { getWorkflowStepReviewerPhotoURL } from './workflowReviewerPhoto'
import { postponeTaskWithMotion } from '../TaskItem/TaskPresentation/taskPostponeMotion'

export default function Tags({
    task,
    isSubtask,
    projectId,
    isObservedTask,
    isToReviewTask,
    toggleSubTaskList,
    subtaskList,
    isActiveOrganizeMode,
    accessGranted,
    anonymousGranted,
    forceTagsMobile,
    isLocked,
    isSuggested,
    tagsStyle,
    isPending,
    needSummarize,
    inCommentPopup,
}) {
    const flat = useFlatList()
    const route = useSelector(state => state.route)
    const selectedSidebarTab = useSelector(state => state.selectedSidebarTab)
    const taskViewToggleIndex = useSelector(state => state.taskViewToggleIndex)
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const inBacklinksView = useSelector(state => state.inBacklinksView)
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    const showAllProjectsByTime = useSelector(state => state.loggedUser.showAllProjectsByTime)
    const ownerIsWorkstream = task.userId.startsWith(WORKSTREAM_ID_PREFIX)
    // Not the whole user for every row: that document changes all the time (AT-3457).
    const workstreamOwner = useSelector(state => (ownerIsWorkstream ? state.loggedUser : null))
    const currentUserId = useSelector(state => state.currentUser.uid)
    const selectedTab = useSelector(state => state.selectedNavItem)
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const [backlinksTasksCount, setBacklinksTasksCount] = useState(0)
    const [backlinkTaskObject, setBacklinkTaskObject] = useState(null)
    const [backlinksNotesCount, setBacklinksNotesCount] = useState(0)
    const [backlinkNoteObject, setBacklinkNoteObject] = useState(null)

    const inMyDayOpenTab = checkIfInMyDayOpenTab(
        selectedProjectIndex,
        showAllProjectsByTime,
        route,
        selectedSidebarTab,
        taskViewToggleIndex
    )

    const inMyDayAndNotSubtask =
        checkIfInMyDay(selectedProjectIndex, showAllProjectsByTime, route, selectedSidebarTab, taskViewToggleIndex) &&
        !task.isSubtask

    const inGoalLinkedTasksView = selectedTab === DV_TAB_GOAL_LINKED_TASKS

    const taskOwner = ownerIsWorkstream ? workstreamOwner : TasksHelper.getTaskOwner(task.userId, projectId)

    const navigateToDv = () => {
        const path = getDvMainTabLink(projectId, task.id, 'tasks')
        URLTrigger.processUrl(NavigationService, path)
    }

    const getSumEstimation = subtaskList => {
        return subtaskList.reduce((sum, subTask) => {
            return sum + getEstimationRealValue(projectId, subTask.estimations[OPEN_STEP])
        }, 0)
    }

    const getEstimationsTagsInfo = () => {
        const { estimations, userIds, stepHistory, estimationsByObserverIds } = task

        const ownerEstimation = estimations[OPEN_STEP] || 0
        const currentStepId = stepHistory[userIds.length - 1]

        let currentReviewerEstimation = 0
        let observerEstimation = 0
        let reviwerPhotoURL

        if (isToReviewTask || isPending) {
            currentReviewerEstimation = estimations[currentStepId] || 0

            if (isPending) {
                reviwerPhotoURL = getWorkflowStepReviewerPhotoURL(taskOwner, projectId, currentStepId, task)
            }
        }
        if (isObservedTask) observerEstimation = estimationsByObserverIds[currentUserId] || 0

        return { reviwerPhotoURL, ownerEstimation, currentReviewerEstimation, currentStepId, observerEstimation }
    }

    const updateDescription = description => {
        setTaskDescription(projectId, task.id, description, task, task.description)
    }

    const { ownerEstimation, observerEstimation, currentReviewerEstimation, currentStepId, reviwerPhotoURL } =
        getEstimationsTagsInfo()

    const isOverdue = moment(task.dueDate).isBefore(moment(), 'day')
    const isToday = moment(task.dueDateByObserversIds[currentUserId]).isSame(moment(), 'day')

    const { commentsData } = task
    const commentsUnreadDot = useTaskCommentUnreadDot(projectId, task.id)

    const backlinksCount = backlinksTasksCount + backlinksNotesCount

    const backlinkObject =
        backlinksCount === 1 ? (backlinksTasksCount === 1 ? backlinkTaskObject : backlinkNoteObject) : null

    const inBacklog = task.dueDate === Number.MAX_SAFE_INTEGER

    const loggedUserIsTaskOwner = loggedUserId === task.userId
    const loggedUserCanUpdateObject =
        loggedUserIsTaskOwner || !ProjectHelper.checkIfLoggedUserIsNormalUserInGuide(projectId)

    const photoURL = isObservedTask || isToReviewTask ? taskOwner.photoURL : undefined

    const updateTaskDate = async (taskToUpdate, dateTimestamp, isObservedTabActive) => {
        const inReview = task.userIds.length > 0 && !task.inDone
        const moveObservedDateAndDueDate = inMyDayOpenTab && isObservedTask && inReview

        return postponeTaskWithMotion(
            {
                projectId,
                task,
                targetDate: dateTimestamp,
                updatesDueDate: moveObservedDateAndDueDate || !isObservedTabActive,
                updatesObservedDate: moveObservedDateAndDueDate || isObservedTabActive,
            },
            async () => {
                if (moveObservedDateAndDueDate) {
                    await setTaskDueDate(projectId, task.id, dateTimestamp, task, false, null)
                    await setTaskDueDate(projectId, task.id, dateTimestamp, task, true, null)
                } else {
                    return setTaskDueDate(projectId, task.id, dateTimestamp, task, isObservedTabActive, null)
                }
            }
        )
    }

    const updateTaskDateToBacklog = async (taskToUpdate, isObservedTabActive) => {
        const inReview = task.userIds.length > 0 && !task.inDone
        const moveObservedDateAndDueDate = inMyDayOpenTab && isObservedTask && inReview

        return postponeTaskWithMotion(
            {
                projectId,
                task,
                targetDate: Number.MAX_SAFE_INTEGER,
                updatesDueDate: moveObservedDateAndDueDate || !isObservedTabActive,
                updatesObservedDate: moveObservedDateAndDueDate || isObservedTabActive,
            },
            async () => {
                if (moveObservedDateAndDueDate) {
                    await setTaskToBacklog(projectId, task.id, task, false, null)
                    await setTaskToBacklog(projectId, task.id, task, true, null)
                } else {
                    return setTaskToBacklog(projectId, task.id, task, isObservedTabActive, null)
                }
            }
        )
    }

    useEffect(() => {
        // Own key: without one, a second row showing the same task replaced this registration and
        // either unmount then closed the other's listener.
        const watcherKey = v4()
        Backend.watchBacklinksCount(
            projectId,
            {
                type: LINKED_OBJECT_TYPE_TASK,
                idsField: 'linkedParentTasksIds',
                id: task.id,
            },
            (parentObjectType, parentsAmount, aloneParentObject) => {
                if (parentObjectType === 'tasks') {
                    setBacklinksTasksCount(parentsAmount)
                    setBacklinkTaskObject(aloneParentObject)
                } else if (parentObjectType === 'notes') {
                    setBacklinksNotesCount(parentsAmount)
                    setBacklinkNoteObject(aloneParentObject)
                }
            },
            watcherKey
        )

        return () => {
            Backend.unwatchBacklinksCount(task.id, watcherKey)
        }
    }, [task.id])

    const tagAlignment = { marginLeft: 8 }
    // Status chips keep their shape and colour in the flat list's grey info line (flatTaskRow.css).
    const keepPill = tag => (flat ? <View dataSet={{ keepPill: 'true' }}>{tag}</View> : tag)

    return (
        <>
            {keepPill(
                <MergeStatusTag
                    mergeRequest={task.vmMergeRequest}
                    style={[!flat && tagAlignment, tagsStyle]}
                    disabled={isActiveOrganizeMode}
                />
            )}
            {task.done &&
                task.calendarData &&
                !isSubtask &&
                keepPill(
                    <MeetingReviewChip
                        task={task}
                        projectId={projectId}
                        containerStyle={[!flat && tagAlignment, tagsStyle]}
                        disabled={isActiveOrganizeMode || isLocked}
                    />
                )}
            {/* First in the flat list's info line: what says most about the task (AT-3448). */}
            {flat && task.timesPostponed >= 3 && (
                <FlatInfoText onPress={navigateToDv} disabled={isActiveOrganizeMode || isLocked}>
                    {translate('flatList postponed', { count: task.timesPostponed })}
                </FlatInfoText>
            )}
            {!!commentsData && !inCommentPopup && (
                <TaskCommentsWrapper
                    tagStyle={tagsStyle}
                    commentsData={commentsData}
                    projectId={projectId}
                    objectId={task.id}
                    objectType="tasks"
                    userGettingKarmaId={task.userId}
                    disabled={isActiveOrganizeMode || isLocked}
                    objectName={task.name}
                    object={task}
                    assistantId={task.assistantId}
                    compact={true}
                    unreadDot={commentsUnreadDot}
                />
            )}
            {inMyDayAndNotSubtask && task.alertEnabled && (
                <>
                    {task.calendarData ? (
                        <TranscribeTag
                            task={task}
                            projectId={projectId}
                            containerStyle={[tagAlignment, tagsStyle]}
                            disabled={isActiveOrganizeMode || isLocked}
                        />
                    ) : (
                        <AlertTag task={task} containerStyle={[tagAlignment, tagsStyle]} onPress={navigateToDv} />
                    )}
                </>
            )}
            {subtaskList && subtaskList.length > 0 && (
                <TaskSubTasks
                    style={[tagAlignment, tagsStyle]}
                    amountOfSubTasks={subtaskList.length}
                    onPress={toggleSubTaskList}
                    isMobile={forceTagsMobile}
                    disabled={isLocked}
                />
            )}
            {subtaskList && subtaskList.length > 0 && (
                <TaskSummation
                    projectId={projectId}
                    estimation={getSumEstimation(subtaskList)}
                    style={[tagAlignment, tagsStyle]}
                    isMobile={forceTagsMobile}
                    disabled={isActiveOrganizeMode || isLocked}
                />
            )}

            {(isToReviewTask || isPending) && currentReviewerEstimation > 0 && (
                <TaskEstimation
                    task={task}
                    projectId={projectId}
                    style={[tagAlignment, tagsStyle]}
                    isMobile={forceTagsMobile}
                    currentEstimation={currentReviewerEstimation}
                    stepId={currentStepId}
                    disabled={isLocked || !accessGranted || !loggedUserCanUpdateObject}
                    photoUrl={reviwerPhotoURL}
                    isActiveOrganizeMode={isActiveOrganizeMode}
                />
            )}
            {!isToReviewTask && isObservedTask && observerEstimation > 0 && (
                <TaskEstimation
                    task={task}
                    projectId={projectId}
                    style={[tagAlignment, tagsStyle]}
                    isMobile={forceTagsMobile}
                    currentEstimation={observerEstimation}
                    observerId={currentUserId}
                    disabled={isLocked || !accessGranted || !loggedUserCanUpdateObject}
                    isActiveOrganizeMode={isActiveOrganizeMode}
                />
            )}
            {ownerEstimation > 0 && (
                <TaskEstimation
                    task={task}
                    projectId={projectId}
                    style={[tagAlignment, tagsStyle]}
                    isMobile={forceTagsMobile}
                    currentEstimation={ownerEstimation}
                    stepId={OPEN_STEP}
                    photoUrl={photoURL}
                    disabled={
                        task.inDone ||
                        isToReviewTask ||
                        isPending ||
                        isLocked ||
                        !accessGranted ||
                        !loggedUserCanUpdateObject
                    }
                    isActiveOrganizeMode={isActiveOrganizeMode}
                />
            )}
            {!flat && task.timesPostponed >= 3 && (
                <CounterTag
                    icon={'coffee'}
                    style={[tagAlignment, tagsStyle]}
                    counter={task.timesPostponed}
                    onPress={navigateToDv}
                    disabled={isActiveOrganizeMode || isLocked}
                />
            )}
            {task.timesFollowed >= 3 && (
                <CounterTag
                    icon={'calendar-up'}
                    style={[tagAlignment, tagsStyle]}
                    counter={task.timesFollowed}
                    onPress={navigateToDv}
                    disabled={isActiveOrganizeMode || isLocked}
                />
            )}
            {task.recurrence !== RECURRENCE_NEVER && task.timesDoneInExpectedDay >= 3 && (
                <CounterTag
                    icon={'thumbs-up-checked'}
                    style={[tagAlignment, tagsStyle]}
                    counter={task.timesDoneInExpectedDay}
                    onPress={navigateToDv}
                    disabled={isActiveOrganizeMode || isLocked}
                />
            )}
            {task.recurrence !== RECURRENCE_NEVER && task.timesDoneInExpectedDay < 3 && task.timesDone >= 3 && (
                <CounterTag
                    icon={'square-checked'}
                    style={[tagAlignment, tagsStyle]}
                    counter={task.timesDone}
                    onPress={navigateToDv}
                    disabled={isActiveOrganizeMode || isLocked}
                />
            )}
            {task.isPrivate && (
                <PrivacyTag
                    projectId={projectId}
                    object={task}
                    objectType={FEED_TASK_OBJECT_TYPE}
                    style={[tagAlignment, tagsStyle]}
                    isMobile={forceTagsMobile}
                    disabled={isActiveOrganizeMode || isLocked || !accessGranted || !loggedUserCanUpdateObject}
                />
            )}
            {task.recurrence !== RECURRENCE_NEVER && (
                <TaskRecurrence
                    task={task}
                    projectId={projectId}
                    style={[tagAlignment, tagsStyle]}
                    isMobile={forceTagsMobile}
                    disabled={isActiveOrganizeMode || isLocked || !accessGranted || !loggedUserCanUpdateObject}
                />
            )}
            {task.noteId && (
                <ObjectNoteTag
                    objectId={task.id}
                    objectType="tasks"
                    projectId={projectId}
                    style={[tagAlignment, tagsStyle]}
                    disabled={isActiveOrganizeMode || isLocked || !anonymousGranted}
                />
            )}
            {backlinksCount > 0 && (
                <BacklinksTag
                    object={task}
                    objectType={LINKED_OBJECT_TYPE_TASK}
                    projectId={projectId}
                    style={[tagAlignment, tagsStyle]}
                    isMobile={forceTagsMobile}
                    disabled={isActiveOrganizeMode || isLocked || !anonymousGranted}
                    backlinksCount={backlinksCount}
                    backlinkObject={backlinkObject}
                />
            )}
            {task?.description?.length > 0 && (
                <DescriptionTag
                    projectId={projectId}
                    object={task}
                    style={[tagAlignment, tagsStyle]}
                    disabled={isActiveOrganizeMode || isLocked || !anonymousGranted || !loggedUserCanUpdateObject}
                    objectType={FEED_TASK_OBJECT_TYPE}
                    updateDescription={updateDescription}
                    compact={true}
                />
            )}
            {isObservedTask && !isToday && ((!task.done && !inBacklog) || inBacklinksView) && (
                <DateTagButton
                    task={task}
                    projectId={projectId}
                    isMobile={forceTagsMobile}
                    disabled={isActiveOrganizeMode || isLocked || !accessGranted || !loggedUserCanUpdateObject}
                    style={[tagAlignment, tagsStyle]}
                    saveDueDateBeforeSaveTask={updateTaskDate}
                    setToBacklogBeforeSaveTask={updateTaskDateToBacklog}
                    isObservedTask={isObservedTask}
                />
            )}
            {((isOverdue && !task.done && !inBacklog) || inBacklinksView) && (
                <DateTagButton
                    task={task}
                    projectId={projectId}
                    isMobile={forceTagsMobile}
                    disabled={isActiveOrganizeMode || isLocked || !accessGranted || !loggedUserCanUpdateObject}
                    style={[tagAlignment, tagsStyle]}
                    saveDueDateBeforeSaveTask={updateTaskDate}
                    setToBacklogBeforeSaveTask={updateTaskDateToBacklog}
                />
            )}
            {(inBacklinksView || inGoalLinkedTasksView) && taskOwner && (
                <View style={[localStyles.notesAssignee, tagAlignment, tagsStyle]}>
                    {ownerIsWorkstream ? (
                        <Icon name="workstream" size={24} color={colors.Text03} />
                    ) : (
                        <Image style={localStyles.notesAssigneeImage} source={taskOwner?.photoURL} />
                    )}
                </View>
            )}
            {inMyDayAndNotSubtask && isObservedTask && (
                <TaskTypeTag icon={'search'} text={'Observed'} containerStyle={[tagAlignment, tagsStyle]} />
            )}
            {inMyDayAndNotSubtask && isSuggested && !isSubtask && (
                <TaskTypeTag icon={'sun'} text={'Suggested'} containerStyle={[tagAlignment, tagsStyle]} />
            )}
            {inMyDayAndNotSubtask && isToReviewTask && !isSubtask && (
                <TaskTypeTag icon={'workflow'} text={'To review'} containerStyle={[tagAlignment, tagsStyle]} />
            )}
            {inMyDayAndNotSubtask && ownerIsWorkstream && !isSubtask && (
                <TaskTypeTag icon={'workstream'} text={'Workstream'} containerStyle={[tagAlignment, tagsStyle]} />
            )}
            {inMyDayAndNotSubtask && task.parentGoalId && (
                <GoalTag
                    containerStyle={[tagAlignment, tagsStyle]}
                    projectId={projectId}
                    goalId={task.parentGoalId}
                    disabled={isActiveOrganizeMode}
                />
            )}
            {!isSubtask &&
                hasPendingGoalSuggestion(task) &&
                keepPill(
                    <SuggestedGoalTag
                        containerStyle={[!flat && tagAlignment, tagsStyle]}
                        projectId={projectId}
                        task={task}
                        disabled={isActiveOrganizeMode || isLocked || !accessGranted || !loggedUserCanUpdateObject}
                    />
                )}
            {!needSummarize && inMyDayAndNotSubtask && (
                <ProjectTag
                    style={[tagAlignment, tagsStyle]}
                    projectId={projectId}
                    disabled={isActiveOrganizeMode || isLocked || !accessGranted}
                    shrinkTextToAmountOfLetter={8}
                />
            )}
            {flat && task.humanReadableId && (
                <FlatInfoText onPress={navigateToDv} disabled={isActiveOrganizeMode || isLocked}>
                    {task.humanReadableId}
                </FlatInfoText>
            )}
            {!flat && task.humanReadableId && (
                <TaskIdTag
                    taskId={task.id}
                    projectId={projectId}
                    humanReadableId={task.humanReadableId}
                    style={[tagAlignment, tagsStyle]}
                    disabled={isActiveOrganizeMode || isLocked}
                    isMobile={forceTagsMobile}
                />
            )}
        </>
    )
}

const localStyles = StyleSheet.create({
    notesAssignee: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
    },
    notesAssigneeImage: {
        width: 24,
        height: 24,
        borderRadius: 100,
    },
})
