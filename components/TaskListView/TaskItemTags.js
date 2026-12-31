import React, { useEffect, useState } from 'react'
import { useFlatList } from './flatList'
import { StyleSheet, View } from 'react-native'
import TaskSummarizeTags from '../Tags/TaskSummarizeTags'
import { useSelector } from 'react-redux'
import { checkIfInMyDay } from '../MyDayView/MyDayTasks/MyDayOpenTasks/myDayOpenTasksHelper'
import Tags from './TagsArea/Tags'
import useTagsAmount from './TagsArea/useTagsAmount'
import ProjectTag from '../Tags/ProjectTag'
import { shouldSummarizeTaskTags } from './TagsArea/taskTagSummaryHelper'
import { normalizeTaskPriority, TASK_PRIORITY_NONE } from '../../utils/TaskPriority'
import useTaskMergeStatusRefresh from '../../hooks/useTaskMergeStatusRefresh'

const TaskItemTags = ({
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
    setTagsExpandedHeight,
    isLocked,
    isSuggested,
    isPending,
    setExpandTags,
    expandTags,
    showSummarizeTagInByTime,
    trailingTagsCrowdTitle,
    inCommentPopup,
}) => {
    const showAllProjectsByTime = useSelector(state => state.loggedUser.showAllProjectsByTime)
    const route = useSelector(state => state.route)
    const selectedSidebarTab = useSelector(state => state.selectedSidebarTab)
    const taskViewToggleIndex = useSelector(state => state.taskViewToggleIndex)
    const selectedProjectIndex = useSelector(state => state.selectedProjectIndex)
    const tablet = useSelector(state => state.isMiddleScreen)
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const smallScreenNavSidebarCollapsed = useSelector(state => state.smallScreenNavSidebarCollapsed)
    const [visible, setVisible] = useState(false)

    useTaskMergeStatusRefresh(projectId, task)

    const amountTags = useTagsAmount({
        task,
        isSubtask,
        projectId,
        isObservedTask,
        isToReviewTask,
        subtaskList,
        isSuggested,
        isPending,
        inCommentPopup,
    })

    const inMyDayAndNotSubtask =
        checkIfInMyDay(selectedProjectIndex, showAllProjectsByTime, route, selectedSidebarTab, taskViewToggleIndex) &&
        !isSubtask

    const isMobile = smallScreenNavigation || smallScreenNavSidebarCollapsed

    // AT-3448: the flat list has its own line for them, so nothing needs to be folded away.
    const flat = useFlatList()
    const needSummarize =
        !flat &&
        shouldSummarizeTaskTags({
            amountTags,
            inMyDayAndNotSubtask,
            showSummarizeTagInByTime,
            isCalendarTask: !!task.calendarData,
            hasPriorityTag: normalizeTaskPriority(task.priority) !== TASK_PRIORITY_NONE,
            trailingTagsCrowdTitle,
            tablet,
            isMobile,
        })

    const toggleVisibleTags = e => {
        e.preventDefault()
        e.stopPropagation()
        setTagsExpanded(!visible)
        setVisible(!visible)
        setExpandTags?.(!expandTags)
    }

    const setTagsExpanded = isVisible => {
        if (isVisible && needSummarize) {
            setTagsExpandedHeight(isSubtask ? 32 : 36)
        } else {
            setTagsExpandedHeight(0)
        }
    }

    useEffect(() => {
        setTagsExpanded(visible)
    }, [tablet, isMobile])

    useEffect(() => {
        if (!needSummarize) {
            setTagsExpandedHeight(0)
            setExpandTags?.(false)
        }
    }, [needSummarize])

    return (
        <>
            {needSummarize && (
                <View
                    style={[
                        localStyles.container,
                        visible &&
                            !inMyDayAndNotSubtask &&
                            (isSubtask ? localStyles.containerExpandSubTasks : localStyles.containerExpand),
                    ]}
                >
                    <View style={{ flexDirection: 'row' }}>
                        <TaskSummarizeTags amountTags={amountTags} onPress={toggleVisibleTags} />
                        {inMyDayAndNotSubtask && (
                            <ProjectTag
                                style={{ marginLeft: 8 }}
                                projectId={projectId}
                                disabled={isActiveOrganizeMode || isLocked || !accessGranted}
                                shrinkTextToAmountOfLetter={8}
                            />
                        )}
                    </View>
                    {visible && !inMyDayAndNotSubtask && (
                        <View style={[localStyles.tagsGroup, isSubtask && localStyles.tagsGroupSubTasks]}>
                            <Tags
                                task={task}
                                isSubtask={isSubtask}
                                projectId={projectId}
                                isObservedTask={isObservedTask}
                                isToReviewTask={isToReviewTask}
                                toggleSubTaskList={toggleSubTaskList}
                                subtaskList={subtaskList}
                                isActiveOrganizeMode={isActiveOrganizeMode}
                                accessGranted={accessGranted}
                                anonymousGranted={anonymousGranted}
                                forceTagsMobile={forceTagsMobile}
                                isLocked={isLocked}
                                isSuggested={isSuggested}
                                isPending={isPending}
                                needSummarize={needSummarize}
                                inCommentPopup={inCommentPopup}
                            />
                        </View>
                    )}
                </View>
            )}
            {!needSummarize && (
                <Tags
                    task={task}
                    isSubtask={isSubtask}
                    projectId={projectId}
                    isObservedTask={isObservedTask}
                    isToReviewTask={isToReviewTask}
                    toggleSubTaskList={toggleSubTaskList}
                    subtaskList={subtaskList}
                    isActiveOrganizeMode={isActiveOrganizeMode}
                    accessGranted={accessGranted}
                    anonymousGranted={anonymousGranted}
                    forceTagsMobile={forceTagsMobile}
                    isLocked={isLocked}
                    isSuggested={isSuggested}
                    isPending={isPending}
                    inCommentPopup={inCommentPopup}
                />
            )}
        </>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'column',
        flexGrow: 0,
        paddingLeft: 8,
    },
    containerExpand: {
        paddingBottom: 36,
    },
    containerExpandSubTasks: {
        paddingBottom: 32,
    },
    tagsGroup: {
        position: 'absolute',
        right: 0,
        // Live viewport width, not a module-load reading: the screen changes when
        // an iPhone Duo is folded or unfolded, a phone turns, or a window resizes.
        width: 'calc(100vw - 24px)',
        alignContent: 'flex-end',
        justifyContent: 'flex-end',
        flexDirection: 'row',
        top: 36,
    },
    tagsGroupSubTasks: {
        top: 32,
    },
})

export default TaskItemTags
