import React, { useEffect, useRef } from 'react'
import { StyleSheet, View } from 'react-native'

import styles, { colors } from '../../../../styles/global'
import SocialText from '../../../../UIControls/SocialText/SocialText'
import { isGmailLabelFollowUpTask } from '../../../../../utils/Gmail/gmailTaskUtils'
import GmailTag from '../../../../Tags/GmailTag'
import TaskCompletionProgress from './TaskCompletionProgress'
import {
    doesTitleTextOverflow,
    getTitleLinePitch,
    getTitleMaxHeight,
    getTrailingBadgeSpacerWidth,
    isTitleTextMultiline,
    measureEndMarkerOffsetTop,
} from './titleBadgeLayout'

export default function TitleContainer({
    task,
    projectId,
    isObservedTask,
    toggleModal,
    backColorHighlight,
    backColor,
    hasStar,
    inMyDayAndNotSubtask,
    blockOpen,
    tagsExpandedHeight,
    showVerticalEllipsisInByTime,
    leadingVmStatusTag,
    leadingPriorityTag,
    leadingReminderTag,
    useCommentPopupTextColor,
    setTaskTitleIsMultiline,
    completionProgress,
    trailingTagsWidth,
    titleTextOverflows,
    setTitleTextOverflows,
}) {
    const gmailTag = isGmailLabelFollowUpTask(task) ? (
        <GmailTag gmailData={task.gmailData} propStyles={localStyles.gmailTag} showLabel iconSize={12} />
    ) : null

    // In the by-time view the priority chip is rendered in the left time area
    // (TaskTagsContainerByTime); here it leads the title so it sits next to the calendar tag.
    // AT-3217 — outside the by-time layout the title has a hanging indent: wrapped lines start
    // under the title column, beside the leading chips (calendar time, VM status, priority).
    // Two chips are the exception and flow with the words as the column's first items, so they
    // never indent the following lines: the alert/transcription reminder (AT-2598) and the Gmail
    // "Email" badge, whose wrapped lines start directly below the badge's left edge (AT-3217
    // follow-up: the indent under an email title's first word looked like a stray gap).
    const hangingIndent = !inMyDayAndNotSubtask
    const leftCustomElement = (
        <>
            {hangingIndent && leadingPriorityTag}
            {!hangingIndent && gmailTag}
        </>
    )
    const inlineLeadingElement = !hangingIndent ? null : gmailTag ? (
        <>
            {gmailTag}
            {leadingReminderTag}
        </>
    ) : (
        leadingReminderTag
    )

    // AT-2404 — kept in a ref rather than state: the progress overlay only mounts on a completion,
    // which is itself a re-render, so the latest measurement is always available by then. Holding
    // it in state instead would re-render every title on every reflow to serve a 700ms effect.
    const titleHeightRef = useRef(0)

    const elementId = `social_text_${projectId}_${task.id}_${isObservedTask}`

    // AT-3206 — both flags come from where the title TEXT ends (its end marker), not from the box
    // height, which also holds the badge line: whether the text wraps (feeds the badge summary) and
    // whether it needs more than its three-line box (badges beside the title vs. on their own
    // line). Re-read on every reflow and whenever the title changes, because an edit can move the
    // text to another line without changing the box size. See `titleBadgeLayout.js`.
    const measureTitleText = boxHeight => {
        const endMarkerOffsetTop = measureEndMarkerOffsetTop(elementId)
        setTaskTitleIsMultiline(isTitleTextMultiline({ endMarkerOffsetTop, boxHeight, isSubtask: task.isSubtask }))
        setTitleTextOverflows?.(!inMyDayAndNotSubtask && doesTitleTextOverflow(endMarkerOffsetTop))
    }

    const onTaskTitleLayout = ({ nativeEvent: { layout } }) => {
        titleHeightRef.current = layout.height
        measureTitleText(layout.height)
    }

    const titleText =
        task !== undefined && task.name != null && task.extendedName != null
            ? task.extendedName !== ''
                ? task.extendedName
                : task.name
            : ''

    useEffect(() => {
        if (titleHeightRef.current > 0) measureTitleText(titleHeightRef.current)
    }, [titleText, inMyDayAndNotSubtask])

    // AT-3206 — the trailing badges' place at the end of the title (0 when they are elsewhere).
    const trailingSpacerWidth = getTrailingBadgeSpacerWidth({
        trailingTagsWidth,
        titleTextOverflows,
        inMyDayAndNotSubtask,
    })

    return (
        <View
            style={[
                localStyles.descriptionContainer,
                task.isSubtask ? localStyles.descriptionContainerSubtask : undefined,
            ]}
        >
            <SocialText
                elementId={elementId}
                onTextLayout={onTaskTitleLayout}
                style={[
                    task.isSubtask ? styles.body2 : styles.body1,
                    localStyles.descriptionText,
                    task.isSubtask ? localStyles.descriptionTextSubtask : undefined,
                    task.isSubtask && task.done ? { color: colors.Text03 } : undefined,
                    useCommentPopupTextColor ? { color: colors.UtilityBlue100 } : undefined,
                    { maxHeight: getTitleMaxHeight({ spacerWidth: trailingSpacerWidth, isSubtask: task.isSubtask }) },
                ]}
                onPress={toggleModal}
                numberOfLines={3}
                wrapText={true}
                hasLinkBack={task.linkBack !== undefined && task.linkBack.length > 0}
                task={task}
                hasStar={hasStar}
                isSubtask={task.isSubtask}
                bgColor={hasStar ? backColorHighlight : backColor}
                projectId={projectId}
                blockOpen={blockOpen}
                leadingStatusElement={!inMyDayAndNotSubtask ? leadingVmStatusTag : null}
                leftCustomElement={leftCustomElement}
                activeCalendarStyle={inMyDayAndNotSubtask}
                tagsExpandedHeight={tagsExpandedHeight}
                isObservedTask={isObservedTask}
                showVerticalEllipsisInByTime={showVerticalEllipsisInByTime}
                dotsStyle={inMyDayAndNotSubtask && { paddingLeft: 6, bottom: 12 }}
                allowPressInsidePopover={useCommentPopupTextColor}
                trailingSpacerWidth={trailingSpacerWidth}
                trailingSpacerHeight={getTitleLinePitch(task.isSubtask)}
                // AT-3217 — see `hangingIndent` above. The by-time (My Day) layout keeps its
                // single-line calendar title.
                hangingIndentLineHeight={hangingIndent ? getTitleLinePitch(task.isSubtask) : undefined}
                inlineLeadingElement={inlineLeadingElement}
            >
                {titleText}
            </SocialText>
            {completionProgress && (
                <TaskCompletionProgress
                    progress={completionProgress.progress}
                    pulse={completionProgress.pulse}
                    opacity={completionProgress.opacity}
                    measuredHeight={titleHeightRef.current}
                    isSubtask={task.isSubtask}
                    // Same DOM id `TasksHelper.showWrappedTaskEllipsis` already measures this title
                    // by, so the sweep can size itself to the text instead of to the flex column.
                    elementId={elementId}
                />
            )}
        </View>
    )
}

const localStyles = StyleSheet.create({
    descriptionContainer: {
        flexGrow: 1,
        paddingLeft: 12,
        flex: 1,
    },
    descriptionContainerSubtask: {
        paddingLeft: 10,
    },
    descriptionText: {
        display: 'flex',
        marginTop: 5,
        marginBottom: 5,
        alignItems: 'flex-start',
    },
    descriptionTextSubtask: {
        marginTop: 6,
        marginBottom: 6,
    },
    gmailTag: {
        marginRight: 8,
    },
})
