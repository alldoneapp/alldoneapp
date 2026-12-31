import React from 'react'
import { Animated, StyleSheet, View } from 'react-native'

import { colors } from '../../../styles/global'
import VerticalEllipsis from '../../VerticalEllipsis'
import { FLAT_LEADING_GAP, FLAT_LEADING_WIDTH, useFlatList } from '../../flatList'
import './flatTaskRow.css'
import TaskItemTags from '../../TaskItemTags'
import FlatInfoText from '../../TagsArea/FlatInfoText'

export default function TaskTagsContainer({
    task,
    projectId,
    isObservedTask,
    isToReviewTask,
    toggleSubTaskList,
    subtaskList,
    isSuggested,
    isActiveOrganizeMode,
    isPending,
    isLocked,
    showVerticalEllipsis,
    highlightColor,
    anonymousGranted,
    accessGranted,
    taskTagsSection,
    forceTagsMobile,
    trailingTagsCrowdTitle,
    setTagsExpandedHeight,
    trailingRoutingTag,
    inCommentPopup,
    onTrailingTagsLayout,
    // AT-3448: under the title (narrow) or beside it; read only in the flat list.
    flatInfoBelow = false,
    // What the workflow sign in the checkbox means, in words (FlatStepBox).
    flatStepText,
}) {
    const flat = useFlatList()
    if (flat) {
        return (
            <View
                ref={taskTagsSection}
                nativeID={`social_tags_${projectId}_${task.id}`}
                testID="flat-task-info"
                dataSet={{ flatInfo: 'true' }}
                style={[localStyles.flatInfo, flatInfoBelow ? localStyles.flatInfoBelow : localStyles.flatInfoBeside]}
            >
                {trailingRoutingTag && <View dataSet={{ keepPill: 'true' }}>{trailingRoutingTag}</View>}
                {!!flatStepText && <FlatInfoText>{flatStepText}</FlatInfoText>}
                <TaskItemTags
                    task={task}
                    isSubtask={task.isSubtask}
                    projectId={projectId}
                    isObservedTask={isObservedTask}
                    isToReviewTask={isToReviewTask}
                    isSuggested={isSuggested}
                    toggleSubTaskList={toggleSubTaskList}
                    subtaskList={subtaskList}
                    isActiveOrganizeMode={isActiveOrganizeMode}
                    accessGranted={accessGranted}
                    anonymousGranted={anonymousGranted}
                    forceTagsMobile={false}
                    setTagsExpandedHeight={setTagsExpandedHeight}
                    isLocked={isLocked}
                    isPending={isPending}
                />
            </View>
        )
    }

    return (
        <Animated.View style={[localStyles.taskTags, { backgroundColor: highlightColor }]}>
            <View
                ref={taskTagsSection}
                style={[localStyles.innerTaskTags, task.isSubtask && localStyles.innerSubtasksTags]}
                nativeID={`social_tags_${projectId}_${task.id}`}
                // AT-3206 — the title reserves exactly this width at its end (titleBadgeLayout.js).
                onLayout={
                    onTrailingTagsLayout
                        ? ({ nativeEvent: { layout } }) => onTrailingTagsLayout(layout.width)
                        : undefined
                }
            >
                {showVerticalEllipsis && <VerticalEllipsis isSubtask={task.isSubtask} task={task} />}
                {/* AT-2453 — the routing badge leads the trailing tags. It sits INSIDE the measured
                    `social_tags_…` node on purpose: that node is what the title's badge spacer
                    (AT-3206) and `doTrailingTagsCrowdTaskTitle` measure, so keeping the badge in it
                    is what lets the title wrap and the other tags summarize around it instead of
                    the badge silently overlapping the title. It is a sibling of `TaskItemTags`
                    rather than one of its tags so the summary chip can never swallow it. */}
                {trailingRoutingTag}
                <TaskItemTags
                    task={task}
                    isSubtask={task.isSubtask}
                    projectId={projectId}
                    isObservedTask={isObservedTask}
                    isToReviewTask={isToReviewTask}
                    isSuggested={isSuggested}
                    toggleSubTaskList={toggleSubTaskList}
                    subtaskList={subtaskList}
                    isActiveOrganizeMode={isActiveOrganizeMode}
                    accessGranted={accessGranted}
                    anonymousGranted={anonymousGranted}
                    forceTagsMobile={forceTagsMobile}
                    trailingTagsCrowdTitle={trailingTagsCrowdTitle}
                    setTagsExpandedHeight={setTagsExpandedHeight}
                    isLocked={isLocked}
                    isPending={isPending}
                    inCommentPopup={inCommentPopup}
                />
            </View>
        </Animated.View>
    )
}

const localStyles = StyleSheet.create({
    flatInfo: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        '--flat-info-color': colors.Text03,
    },
    flatInfoBelow: {
        marginTop: 4,
        paddingLeft: FLAT_LEADING_WIDTH + FLAT_LEADING_GAP,
    },
    flatInfoBeside: {
        flexShrink: 0,
        maxWidth: '45%',
        marginTop: 2,
        marginLeft: 20,
        justifyContent: 'flex-end',
    },
    taskTags: {
        alignItems: 'center',
        flexDirection: 'row',
        position: 'absolute',
        right: 0,
        bottom: 3,
    },
    innerTaskTags: {
        marginTop: 5,
        marginBottom: 5,
        paddingRight: 8,
        alignItems: 'center',
        flexDirection: 'row',
    },
    innerSubtasksTags: {
        marginTop: 6,
        marginBottom: 6,
    },
})
