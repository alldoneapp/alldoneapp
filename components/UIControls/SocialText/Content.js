import React from 'react'
import { StyleSheet, View } from 'react-native'

import WordsList from './WordsList'
import LeftTagsAndIcons from './LeftTagsAndIcons'
import { getTextStartMarkerId } from './textRangeMarkers'

// AT-3217 — narrowest words column worth keeping beside the leading chips (about two short words).
export const HANGING_INDENT_MIN_TEXT_WIDTH = 120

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
    hangingIndentLineHeight,
    inlineLeadingElement,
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
        />
    )

    // A flat, keyed array rather than a fragment, so that without the hanging indent the markers,
    // words and spacer stay direct children of the row exactly as before.
    const titleText = [
        // AT-3217 — a leading chip that flows WITH the words (the alert/transcription reminder,
        // AT-2598): only the first line follows it. Before the start marker, so the text range
        // still describes the words alone. One title line tall, so it stays centred on the line.
        inlineLeadingElement ? (
            <View
                key="inline-leading"
                style={[localStyles.inlineLeading, { minHeight: hangingIndentLineHeight || undefined }]}
            >
                {inlineLeadingElement}
            </View>
        ) : null,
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

    // AT-3217 — hanging indent for task titles: the leading chips (calendar time, priority, Gmail,
    // VM status, reminder) form their own block, one title line tall, and the words wrap in a
    // column beside it, so a second line starts under the title's first word instead of under the
    // chips. The words column has a floor width: when the chips leave less than that, the column
    // drops below them and the title uses the full width rather than a sliver.
    if (hangingIndentLineHeight > 0) {
        return (
            <View
                ref={textSection}
                dataSet={{ annaHighlightGroup: 'true' }}
                style={[localStyles.hangingRow, activeCalendarStyle && { maxHeight: 30 }]}
                onLayout={onTextLayout}
            >
                <View
                    dataSet={{ titleLeadingChips: 'true' }}
                    style={[localStyles.hangingChips, { minHeight: hangingIndentLineHeight }]}
                >
                    {leadingChips}
                </View>
                <View
                    style={[
                        localStyles.container,
                        wrapText ? localStyles.wrapContent : undefined,
                        localStyles.hangingText,
                    ]}
                >
                    {titleText}
                </View>
            </View>
        )
    }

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
            {leadingChips}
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
    hangingRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
        flex: 1,
    },
    hangingChips: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        // A wrapping row packs its lines at the top (react-native-web's alignContent default),
        // which would leave the chips above the middle of the title's first line.
        alignContent: 'center',
        flexShrink: 0,
        maxWidth: '100%',
    },
    // One title line tall, so the chip stays centred on the line even when it is alone on it.
    inlineLeading: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    // The words column starts from ZERO width and grows into the room the chips leave. Not via
    // `flexBasis: 0`: the app template resets every element with `* { flex-basis: auto !important }`
    // (web-bundler/index.html), which silently turns that into "as wide as the whole title on one
    // line". A column that wide never fits beside the chip block, so it wrapped to a flex line of
    // its own - below the chips, and for an ordinary task below an EMPTY, one-line-tall chip block:
    // the checkbox alone on the first line (AT-3217 follow-up). With `flex-basis: auto` the base
    // size comes from `width`, so `width: 0` gives the same result with or without the reset, and
    // the `minWidth` floor still decides when the column really has to drop below the chips.
    hangingText: {
        flexGrow: 1,
        flexShrink: 1,
        width: 0,
        minWidth: HANGING_INDENT_MIN_TEXT_WIDTH,
    },
})
