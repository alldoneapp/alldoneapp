import React from 'react'
import { StyleSheet, View } from 'react-native'

import WordsList from './WordsList'
import LeftTagsAndIcons from './LeftTagsAndIcons'
import { getTextStartMarkerId } from './textRangeMarkers'

export default function Content({
    task,
    elementId,
    numberOfLines,
    wrapText,
    hasLinkBack,
    linkStyle,
    inTaskDetailedView,
    emailStyle,
    hashtagStyle,
    mentionStyle,
    textStyle,
    normalStyle,
    projectId,
    inFeedComment,
    milestoneDate,
    milestone,
    isActiveMilestone,
    leadingStatusElement,
    leftCustomElement,
    activeCalendarStyle,
    textSection,
    wordList,
    onTextLayout,
    trailingSpacerWidth,
    trailingSpacerHeight,
    leadingChipsLineHeight,
}) {
    const leadingChips = (
        <LeftTagsAndIcons
            projectId={projectId}
            milestoneDate={milestoneDate}
            milestone={milestone}
            isActiveMilestone={isActiveMilestone}
            leadingStatusElement={leadingStatusElement}
            leftCustomElement={leftCustomElement}
            activeCalendarStyle={activeCalendarStyle}
            task={task}
            chipLineHeight={leadingChipsLineHeight}
        />
    )

    // AT-3217 follow-up 3 — task titles (`leadingChipsLineHeight`): the leading chips (VM status,
    // calendar time, priority, Email badge, reminder) flow WITH the words as the row's first items,
    // each in a slot one title line tall (`LeftTagsAndIcons`). The first word follows the last chip
    // whenever it fits, and every wrapped line starts directly below the FIRST chip's left edge -
    // the same rule for every task row, with or without chips. Before the start marker, so the text
    // range still describes the words alone. No flex sizing: the app template resets every
    // `flex-basis` (`web-bundler/index.html`). Without it (My Day, other texts) as before.
    const flowLeadingChips = leadingChipsLineHeight > 0

    // A flat, keyed array rather than a fragment, so the markers, words and spacer stay direct
    // children of the row.
    const titleText = [
        flowLeadingChips ? <React.Fragment key="leading-chips">{leadingChips}</React.Fragment> : null,
        // Start of the title TEXT. Empty, hidden and zero-size, exactly like the end marker below -
        // the two exist so that a DOM range can be drawn around the words WITHOUT the leading
        // chips, which are plain siblings of the words unless the hanging indent below groups
        // them. See `textRangeMarkers.js`.
        elementId ? (
            <View key="text-start" style={{ visibility: 'hidden' }} nativeID={getTextStartMarkerId(elementId)} />
        ) : null,
        <WordsList
            key="words"
            numberOfLines={activeCalendarStyle ? 1 : numberOfLines}
            wrapText={wrapText}
            hasLinkBack={hasLinkBack}
            linkStyle={linkStyle}
            task={task}
            inTaskDetailedView={inTaskDetailedView}
            emailStyle={emailStyle}
            hashtagStyle={hashtagStyle}
            mentionStyle={mentionStyle}
            textStyle={textStyle}
            normalStyle={normalStyle}
            projectId={projectId}
            inFeedComment={inFeedComment}
            wordList={wordList}
        />,
        // End of the title text, and an end-of-text position probe in its own right:
        // `TasksHelper.showWrappedTaskEllipsis` (feed headers) and the task row's
        // `measureEndMarkerOffsetTop` read its position to decide whether the title overflowed, so
        // it must stay the last TEXT element and stay zero-size.
        elementId ? <View key="text-end" style={{ visibility: 'hidden' }} nativeID={elementId} /> : null,
        // AT-3206 — reserves the trailing badges' place at the end of the title, so the title wraps
        // around them instead of running underneath them. AFTER the end marker on purpose: the
        // marker (and the completion sweep's text range) must describe the text alone. See
        // `TitleContainer/titleBadgeLayout.js`.
        trailingSpacerWidth > 0 ? (
            <View
                key="badge-spacer"
                pointerEvents="none"
                dataSet={{ titleBadgeSpacer: 'true' }}
                style={[
                    localStyles.trailingSpacer,
                    { width: trailingSpacerWidth, height: trailingSpacerHeight || undefined },
                ]}
            />
        ) : null,
    ]

    return (
        <View
            ref={textSection}
            dataSet={{ annaHighlightGroup: 'true' }}
            style={[
                localStyles.container,
                wrapText ? localStyles.wrapContent : undefined,
                activeCalendarStyle && { maxHeight: 30 },
            ]}
            onLayout={onTextLayout}
        >
            {flowLeadingChips ? null : leadingChips}
            {titleText}
        </View>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    wrapContent: {
        flex: 1,
        flexWrap: 'wrap',
    },
    trailingSpacer: {
        flexShrink: 0,
        maxWidth: '100%',
    },
})
