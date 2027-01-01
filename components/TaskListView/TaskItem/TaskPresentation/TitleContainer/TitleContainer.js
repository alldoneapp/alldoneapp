import React, { useEffect, useLayoutEffect, useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSelector } from 'react-redux'

import styles, { colors } from '../../../../styles/global'
import SocialText from '../../../../UIControls/SocialText/SocialText'
import { isGmailLabelFollowUpTask, isInboxSummaryGmailTask } from '../../../../../utils/Gmail/gmailTaskUtils'
import GmailTag from '../../../../Tags/GmailTag'
import TaskCompletionProgress from './TaskCompletionProgress'
import { FLAT_LEADING_GAP, FLAT_TITLE_LINE_HEIGHT, flatListStyles } from '../../../flatList'
import { cutFlatTitleAfterRender, cutFlatTitleInNextFrame, subscribeToFontsLoaded } from './flatTitle'
import {
    TITLE_TEXT_MAX_HEIGHT,
    clampPopupTitleBeforeBadges,
    doesTitleTextOverflow,
    getTitleLinePitch,
    getTitleMaxHeight,
    getTrailingBadgeSpacerWidth,
    isTitleTextMultiline,
    measureEndMarkerOffsetTop,
} from './titleBadgeLayout'
import './popupTitle.css'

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
    // AT-3448: lines a title may take in the flat list; 0 elsewhere.
    flatMaxLines = 0,
}) {
    const flat = flatMaxLines > 0
    const mobile = useSelector(state => state.smallScreenNavigation)
    // Gmail label follow-up: the "Email" badge. An inbox-summary email task shows the envelope
    // with its unread count instead (outside the by-time layout; it used to sit beside the title).
    // Both open the mail on click (`GmailTag` stops the event, so the row does not open).
    const gmailTag = isGmailLabelFollowUpTask(task) ? (
        <GmailTag gmailData={task.gmailData} propStyles={localStyles.gmailTag} showLabel iconSize={12} />
    ) : null
    const inboxSummaryGmailTag =
        !inMyDayAndNotSubtask && isInboxSummaryGmailTask(task) ? (
            <GmailTag gmailData={task.gmailData} propStyles={localStyles.gmailTag} />
        ) : null

    // In the by-time view the priority chip is rendered in the left time area
    // (TaskTagsContainerByTime); here it leads the title so it sits next to the calendar tag.
    // AT-3217 — outside the by-time layout every leading chip (VM status, calendar time, priority,
    // Email badge, reminder) flows WITH the title words: the first line starts beside the chips and
    // wrapped lines start directly below the first chip's left edge, the same rule for every task
    // row (AT-2598 did this for the reminder; !984's hanging indent under the first word read as a
    // gap and was dropped in follow-up 3). Each chip gets a slot one title line tall
    // (`LeftTagsAndIcons` via `leadingChipsLineHeight`).
    // The by-time (My Day) layout keeps its single-line calendar title.
    const flowLeadingChips = !inMyDayAndNotSubtask
    const leftCustomElement = (
        <>
            {flowLeadingChips && leadingPriorityTag}
            {gmailTag}
            {inboxSummaryGmailTag}
            {flowLeadingChips && leadingReminderTag}
        </>
    )

    // AT-2404 — kept in a ref rather than state: the progress overlay only mounts on a completion,
    // which is itself a re-render, so the latest measurement is always available by then. Holding
    // it in state instead would re-render every title on every reflow to serve a 700ms effect.
    const titleHeightRef = useRef(0)
    const titleContainerRef = useRef(null)

    const elementId = `social_text_${projectId}_${task.id}_${isObservedTask}`

    // AT-3206 — both flags come from where the title TEXT ends (its end marker), not from the box
    // height, which also holds the badge line: whether the text wraps (feeds the badge summary) and
    // whether it needs more than its three-line box (badges beside the title vs. on their own
    // line). Re-read on every reflow and whenever the title changes, because an edit can move the
    // text to another line without changing the box size. See `titleBadgeLayout.js`.
    const measureTitleText = boxHeight => {
        // The badges are not in the title's way there, so nothing but the cut depends on its text.
        if (flat) return cutFlatTitleInNextFrame(getFlatTitle())
        const endMarkerOffsetTop = measureEndMarkerOffsetTop(elementId)
        setTaskTitleIsMultiline(isTitleTextMultiline({ endMarkerOffsetTop, boxHeight, isSubtask: task.isSubtask }))
        setTitleTextOverflows?.(!inMyDayAndNotSubtask && doesTitleTextOverflow(endMarkerOffsetTop))
        clampInPopup()
    }

    // The comment popup: three lines at most, the badges on the third (`clampPopupTitleBeforeBadges`).
    const clampInPopup = () => {
        if (!useCommentPopupTextColor || inMyDayAndNotSubtask) return
        clampPopupTitleBeforeBadges({
            root: titleContainerRef.current,
            elementId,
            badgeWidth: trailingTagsWidth,
            isSubtask: task.isSubtask,
        })
    }

    // Before paint, so a long title never shows at its full height first. Asked on every render, but it
    // only measures when the title's DOM changed (AT-3457). A width change reaches `onTaskTitleLayout`
    // only when the title's box changes size, which a cut title's box does.
    const getFlatTitle = () => ({ root: titleContainerRef.current, elementId, maxLines: flatMaxLines })
    const getFlatTitleRef = useRef(getFlatTitle)
    getFlatTitleRef.current = getFlatTitle
    useLayoutEffect(() => {
        if (flat) cutFlatTitleAfterRender(getFlatTitle())
    })
    useEffect(
        () => (flat ? subscribeToFontsLoaded(() => cutFlatTitleInNextFrame(getFlatTitleRef.current())) : undefined),
        [flat]
    )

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

    // The badges' width and whether their spacer is in the title decide where the popup title is cut.
    useEffect(() => {
        if (titleHeightRef.current > 0) clampInPopup()
    }, [trailingTagsWidth, titleTextOverflows])

    // AT-3206 — the trailing badges' place at the end of the title (0 when they are elsewhere).
    const trailingSpacerWidth = getTrailingBadgeSpacerWidth({
        trailingTagsWidth,
        titleTextOverflows,
        inMyDayAndNotSubtask,
    })

    return (
        <View
            ref={titleContainerRef}
            dataSet={flat ? { flatTitle: 'true' } : undefined}
            style={[
                localStyles.descriptionContainer,
                task.isSubtask ? localStyles.descriptionContainerSubtask : undefined,
                flat && localStyles.flatContainer,
            ]}
        >
            <SocialText
                elementId={elementId}
                onTextLayout={onTaskTitleLayout}
                style={[
                    task.isSubtask ? styles.body2 : styles.body1,
                    localStyles.descriptionText,
                    task.isSubtask ? localStyles.descriptionTextSubtask : undefined,
                    flat && flatListStyles.title,
                    flat && localStyles.flatText,
                    task.isSubtask && task.done ? { color: colors.Text03 } : undefined,
                    useCommentPopupTextColor ? { color: colors.UtilityBlue100 } : undefined,
                    !flat && {
                        maxHeight: useCommentPopupTextColor
                            ? TITLE_TEXT_MAX_HEIGHT
                            : getTitleMaxHeight({ spacerWidth: trailingSpacerWidth, isSubtask: task.isSubtask }),
                    },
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
                // AT-3217 — see `flowLeadingChips` above.
                leadingChipsLineHeight={
                    flat ? FLAT_TITLE_LINE_HEIGHT : flowLeadingChips ? getTitleLinePitch(task.isSubtask) : undefined
                }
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
    // Grow from zero, so a long title never pushes the info beside it out of the row.
    flatContainer: {
        paddingLeft: FLAT_LEADING_GAP,
        width: 0,
        minWidth: 0,
    },
    flatText: {
        marginTop: 0,
        marginBottom: 0,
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
