import React from 'react'
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSelector } from 'react-redux'

import styles, { colors } from '../../../styles/global'
import CommentElementsParser from '../../TextParser/CommentElementsParser'
import { divideQuotedText } from '../../../ChatsView/ChatDV/EditorView/quoteParserFunctions'
import QuotedText from '../../../ChatsView/ChatDV/EditorView/QuotedText'
import CodeText from '../../../ChatsView/ChatDV/EditorView/CodeText'
import { divideCodeText } from '../../../ChatsView/ChatDV/EditorView/codeParserFunctions'
import {
    getMarkdownTableColumnWidths,
    parseMarkdownLines,
    parseInlineFormatting,
} from '../../../ChatsView/ChatDV/EditorView/markdownParserFunctions'
import { hasContentBeforeLine, MARKDOWN_HEADING_TOP_MARGIN } from '../../../ChatsView/ChatDV/EditorView/markdownLayout'
import useGetUserPresentationData from '../../../ContactsView/Utils/useGetUserPresentationData'
import { withMcpActorLabel } from '../../../../utils/mcpActorLabel'
import { getTimestampInMilliseconds } from '../../../ChatsView/Utils/ChatHelper'
import Icon from '../../../Icon'
import {
    parseFeedComment,
    TEXT_ELEMENT,
    HASH_ELEMENT,
    URL_ELEMENT,
    MENTION_ELEMENT,
    EMAIL_ELEMENT,
} from '../../Utils/HelperFunctions'
import HashTag from '../../../Tags/HashTag'
import LinkTag from '../../../Tags/LinkTag'
import MentionTag from '../../../Tags/MentionTag'
import EmailTag from '../../../Tags/EmailTag'
import TasksHelper from '../../../TaskListView/Utils/TasksHelper'
import { localizedMoment } from '../../../../i18n/localizedMoment'
import { translate } from '../../../../i18n/TranslationService'
import GmailTag from '../../../Tags/GmailTag'
import { isOwnSentEmailComment } from '../../../ChatsView/ChatDV/linkedEmailActions'
import EmailTaskAction from '../../../TaskListView/EmailLine/EmailTaskAction'
import EmailNewBadge from '../../../Tags/EmailNewBadge'
import AssistantAvatar from '../../../AdminPanel/Assistants/AssistantAvatar'
import MessageSendStatus from '../../../ChatsView/ChatDV/EditorView/MessageSendStatus'
import EmailFollowUpReminderLink from '../../../ChatsView/ChatDV/EditorView/EmailFollowUpReminderLink'
import {
    CHAT_BUBBLE_MAX_WIDTH,
    getChatBubbleStyle,
    isOwnChatMessage,
} from '../../../ChatsView/ChatDV/EditorView/chatMessageBubble'
import { useForeignMessageProject } from '../../../ChatsView/ChatDV/EditorView/messageProject'
import MessageProjectChip from '../../../ChatsView/ChatDV/EditorView/MessageProjectChip'
import ChatUiMessageCards, { hasMessageCards } from '../../../ChatsView/ChatDV/EditorView/ChatUi/ChatUiMessageCards'
import { ChatUiNavigationContext } from '../../../ChatsView/ChatDV/EditorView/ChatUi/ChatUiOpenLink'

const INLINE_COMMENT_ELEMENT_TYPES = new Set([TEXT_ELEMENT, HASH_ELEMENT, URL_ELEMENT, MENTION_ELEMENT, EMAIL_ELEMENT])

const canRenderInline = segments => {
    const elements = segments.reduce(
        (parsedElements, segment) => parsedElements.concat(parseFeedComment(segment.text, false, segment.bold)),
        []
    )

    return elements.length > 0 && elements.every(element => INLINE_COMMENT_ELEMENT_TYPES.has(element.type))
}

// Render inline formatted text segments with link/tag parsing
const renderFormattedText = (segments, baseStyle, projectId, getLinkCounter) => {
    if (!segments || segments.length === 0) return null

    return segments.map((segment, segmentIdx) => {
        const style = [
            baseStyle,
            segment.bold && { fontWeight: 'bold' },
            segment.italic && { fontStyle: 'italic' },
            segment.strikethrough && { textDecorationLine: 'line-through' },
        ]

        // Check if segment text has leading/trailing spaces that need to be preserved
        const hasLeadingSpace = segment.text && segment.text.startsWith(' ')
        const hasTrailingSpace = segment.text && segment.text.endsWith(' ')

        // Parse the segment text for links, tags, mentions, emails
        const parsedElements = parseFeedComment(segment.text, false, segment.bold)

        return parsedElements.map((element, elemIdx) => {
            const key = `${segmentIdx}-${elemIdx}`
            const { type, text, link, email } = element
            const isFirstElement = elemIdx === 0
            const isLastElement = elemIdx === parsedElements.length - 1
            // Add space after each word except the last one in the segment
            // Also preserve trailing space from original segment
            let spaceSuffix = isLastElement ? '' : ' '
            if (isLastElement && hasTrailingSpace) {
                spaceSuffix = ' '
            }
            // Preserve leading space from original segment
            const spacePrefix = isFirstElement && hasLeadingSpace ? ' ' : ''

            if (type === TEXT_ELEMENT) {
                // Render text element with preserved leading/trailing spaces
                if (text || spacePrefix || spaceSuffix) {
                    return (
                        <Text key={key} style={style}>
                            {spacePrefix}
                            {text}
                            {spaceSuffix}
                        </Text>
                    )
                }
                return null
            } else if (type === HASH_ELEMENT) {
                return (
                    <React.Fragment key={key}>
                        {spacePrefix ? <Text style={style}>{spacePrefix}</Text> : null}
                        <HashTag
                            projectId={projectId}
                            text={text}
                            useCommentTagStyle={true}
                            tagStyle={localStyles.inlineElement}
                        />
                        {spaceSuffix ? <Text style={style}>{spaceSuffix}</Text> : null}
                    </React.Fragment>
                )
            } else if (type === URL_ELEMENT) {
                return (
                    <React.Fragment key={key}>
                        {spacePrefix ? <Text style={style}>{spacePrefix}</Text> : null}
                        <LinkTag
                            link={link}
                            useCommentTagStyle={true}
                            text={'Link ' + getLinkCounter()}
                            tagStyle={localStyles.inlineElement}
                        />
                        {spaceSuffix ? <Text style={style}>{spaceSuffix}</Text> : null}
                    </React.Fragment>
                )
            } else if (type === MENTION_ELEMENT) {
                const { mention, user } = TasksHelper.getDataFromMention(text, projectId)
                return (
                    <React.Fragment key={key}>
                        {spacePrefix ? <Text style={style}>{spacePrefix}</Text> : null}
                        <MentionTag
                            text={mention}
                            useCommentTagStyle={true}
                            user={user}
                            tagStyle={localStyles.inlineElement}
                            projectId={projectId}
                        />
                        {spaceSuffix ? <Text style={style}>{spaceSuffix}</Text> : null}
                    </React.Fragment>
                )
            } else if (type === EMAIL_ELEMENT) {
                return (
                    <React.Fragment key={key}>
                        {spacePrefix ? <Text style={style}>{spacePrefix}</Text> : null}
                        <EmailTag
                            email={email}
                            useCommentTagStyle={true}
                            address={email}
                            tagStyle={localStyles.inlineElement}
                        />
                        {spaceSuffix ? <Text style={style}>{spaceSuffix}</Text> : null}
                    </React.Fragment>
                )
            }

            // Fallback for any unhandled element types
            return (
                <Text key={key} style={style}>
                    {spacePrefix}
                    {text || link || email || ''}
                    {spaceSuffix}
                </Text>
            )
        })
    })
}

const renderMarkdownTable = (line, key, isLastLine, projectId, getLinkCounter) => {
    const columnWidths = getMarkdownTableColumnWidths(line.rows)

    return (
        <ScrollView
            key={key}
            horizontal={true}
            showsHorizontalScrollIndicator={false}
            style={[localStyles.tableScroller, !isLastLine && { marginBottom: 16 }]}
            contentContainerStyle={localStyles.tableScrollerContent}
        >
            <View style={localStyles.tableContainer}>
                {line.rows.map((row, rowIndex) => {
                    const isHeaderRow = rowIndex === 0

                    return (
                        <View key={`table-row-${rowIndex}`} style={localStyles.tableRow}>
                            {columnWidths.map((width, cellIndex) => {
                                const alignment = line.alignments[cellIndex]
                                const textAlign = alignment || 'left'
                                const cellTextStyle = [
                                    localStyles.tableCellText,
                                    isHeaderRow && localStyles.tableHeaderText,
                                    { textAlign },
                                ]

                                return (
                                    <View
                                        key={`table-cell-${rowIndex}-${cellIndex}`}
                                        style={[
                                            localStyles.tableCell,
                                            isHeaderRow && localStyles.tableHeaderCell,
                                            { width },
                                        ]}
                                    >
                                        <Text style={cellTextStyle}>
                                            {renderFormattedText(
                                                parseInlineFormatting(row[cellIndex] || ''),
                                                cellTextStyle,
                                                projectId,
                                                getLinkCounter
                                            )}
                                        </Text>
                                    </View>
                                )
                            })}
                        </View>
                    )
                })}
            </View>
        </ScrollView>
    )
}

// AT-3037: the header row has a fixed height of 24. The queued note used to sit inside it, and
// once its long label wrapped it overflowed the row and lay over the comment text below.
export const QUEUED_CONTENT_STYLE = { opacity: 0.6 }

export default function Comment({
    containerStyle,
    projectId,
    comment,
    linkedEmail,
    linkedEmailGmailData,
    linkedEmailNew,
    canArchiveLinkedEmail,
    linkedEmailArchiving,
    linkedEmailArchived,
    onArchiveLinkedEmail,
    contentOverride,
    // Called before a link in the comment navigates away (the popover closes itself).
    onNavigateAway,
    // AT-3317: the chat the comment belongs to (its comment collection, e.g. 'tasks' or 'topics', and
    // id), where a press on one of the answer's cards is recorded. Cards are drawn only with both.
    objectType,
    objectId,
    // False while the answer is still being written: its cards belong to the finished answer.
    showCards = true,
}) {
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const loggedUserId = useSelector(state => state.loggedUser?.uid)

    const { commentText, lastChangeDate, creatorId } = comment
    // AT-2922 / AT-3037: a queued comment is dimmed, but its "Queued" note sits on a line of its
    // own under the header and stays fully opaque, so Send now / Remove remain readable.
    const queued = comment.pendingSend?.status === 'queued'

    const { photoURL, displayName, isAssistant } = useGetUserPresentationData(creatorId, {
        fromAssistant: comment.fromAssistant,
    })

    // AT-3236: a chat bubble in the popup's navy tones, the same shape and sides as Assistant Mode
    // (chatMessageBubble.js). While the content is the live Thinking card (`contentOverride`),
    // the card takes the bubble width without a bubble around it.
    const own = isOwnChatMessage(comment, loggedUserId)
    // AT-3395: a comment about another project than this chat's is tinted in that project's colour.
    const foreignProject = useForeignMessageProject(comment, projectId)
    const subHeaderStyle = [localStyles.commentSubHeader, foreignProject && localStyles.onProject]
    // AT-3317: the answer's chat cards, drawn when the popup names the chat and the answer is done.
    const cardProps = {
        ui: comment.ui,
        toolCards: comment.toolCards,
        uiState: comment.uiState,
        projectId,
        objectType,
        objectId,
        commentId: comment.id,
        creatorId,
        via: comment.via,
        isAssistant: !!isAssistant,
        assistantId: creatorId,
    }
    const showsCards = !contentOverride && showCards && !!objectType && !!objectId && hasMessageCards(cardProps)
    const bubbleStyle = {
        ...getChatBubbleStyle({
            own,
            working: !!contentOverride && !own,
            palette: 'popup',
            project: foreignProject,
        }),
        // The popup is narrow: a bubble with cards takes the bubble maximum, so a task title is not
        // cut to one word beside "Open" when the answer's text is short.
        ...(showsCards ? { width: CHAT_BUBBLE_MAX_WIDTH } : null),
    }

    const textsFiltered = divideQuotedText(commentText, 'quote')

    const date = getTimestampInMilliseconds(lastChangeDate) ?? Date.now()

    // Track link counter for renderFormattedText
    let linkCounter = 0
    const getLinkCounter = () => {
        linkCounter++
        return linkCounter
    }

    const renderTextContent = (text, firstItem, lastItem) => {
        const textData = divideCodeText(text)

        return textData.map((data, subIndex) => {
            const firstItemInsideItem = firstItem && subIndex === 0
            const lastItemInsideItem = lastItem && subIndex === textData.length - 1
            if (data.type === 'code') {
                return (
                    <CodeText
                        key={`code-${subIndex}`}
                        lastItem={lastItemInsideItem}
                        text={data.text}
                        backgroundColor={colors.Secondary200}
                        textColor={colors.Text04}
                    />
                )
            } else {
                const processedLines = parseMarkdownLines(data.text)
                return processedLines.map((line, lineIndex) => {
                    const isLastLine = lastItemInsideItem && lineIndex === processedLines.length - 1
                    const marginStyle = !isLastLine ? { marginBottom: 4 } : null

                    if (line.type === 'table') {
                        return renderMarkdownTable(line, `table-${lineIndex}`, isLastLine, projectId, getLinkCounter)
                    } else if (line.type === 'hr') {
                        return (
                            <View
                                key={`hr-${lineIndex}`}
                                style={[localStyles.horizontalRule, !isLastLine && { marginBottom: 16 }]}
                            />
                        )
                    } else if (/^h[1-6]$/.test(line.type)) {
                        const headingStyle = localStyles[`header${line.type.substring(1)}`]
                        const hasPrecedingContent = hasContentBeforeLine(
                            processedLines,
                            lineIndex,
                            !firstItemInsideItem
                        )
                        return (
                            <Text
                                key={`header-${lineIndex}`}
                                testID="markdown-heading"
                                style={[
                                    headingStyle,
                                    hasPrecedingContent && { marginTop: MARKDOWN_HEADING_TOP_MARGIN },
                                    !isLastLine && { marginBottom: 16 },
                                ]}
                            >
                                {renderFormattedText(line.segments, headingStyle, projectId, getLinkCounter)}
                            </Text>
                        )
                    } else if (line.type === 'bullet') {
                        return (
                            <View key={`bullet-${lineIndex}`} style={[localStyles.bulletContainer, marginStyle]}>
                                <Text style={localStyles.bulletPoint}>•</Text>
                                <View style={localStyles.bulletContent}>
                                    <Text style={localStyles.comment}>
                                        {renderFormattedText(
                                            line.segments,
                                            localStyles.comment,
                                            projectId,
                                            getLinkCounter
                                        )}
                                    </Text>
                                </View>
                            </View>
                        )
                    } else if (line.type === 'numbered') {
                        return (
                            <View key={`numbered-${lineIndex}`} style={[localStyles.bulletContainer, marginStyle]}>
                                <Text style={localStyles.numberedPoint}>{line.number}.</Text>
                                <View style={localStyles.bulletContent}>
                                    <Text style={localStyles.comment}>
                                        {renderFormattedText(
                                            line.segments,
                                            localStyles.comment,
                                            projectId,
                                            getLinkCounter
                                        )}
                                    </Text>
                                </View>
                            </View>
                        )
                    } else if (line.type === 'checkbox') {
                        return (
                            <View key={`checkbox-${lineIndex}`} style={[localStyles.bulletContainer, marginStyle]}>
                                <View style={localStyles.checkboxIcon}>
                                    <Icon
                                        name={line.checked ? 'square-check' : 'square'}
                                        size={16}
                                        color={line.checked ? colors.Primary100 : colors.Text03}
                                    />
                                </View>
                                <View style={localStyles.bulletContent}>
                                    <Text
                                        style={[
                                            localStyles.comment,
                                            line.checked && {
                                                textDecorationLine: 'line-through',
                                                color: colors.Text03,
                                            },
                                        ]}
                                    >
                                        {renderFormattedText(
                                            line.segments,
                                            localStyles.comment,
                                            projectId,
                                            getLinkCounter
                                        )}
                                    </Text>
                                </View>
                            </View>
                        )
                    } else {
                        const segments = parseInlineFormatting(line.text)
                        const hasFormatting = segments.some(s => s.bold || s.italic || s.strikethrough)

                        // Keep normal prose in one inline formatting context. The legacy
                        // element parser uses a flex item and margin for every word, which
                        // leaves unselectable gaps and loses semantic spaces when copied.
                        // Media and attachment tokens still need its block renderer.
                        if (hasFormatting || canRenderInline(segments)) {
                            return (
                                <Text
                                    key={`text-${lineIndex}`}
                                    testID="comment-inline-text"
                                    style={[localStyles.comment, marginStyle]}
                                >
                                    {renderFormattedText(segments, localStyles.comment, projectId, getLinkCounter)}
                                </Text>
                            )
                        }

                        return (
                            <CommentElementsParser
                                key={`text-${lineIndex}`}
                                comment={line.text}
                                containerStyle={marginStyle}
                                entryStyle={localStyles.comment}
                                projectId={projectId}
                                inChat={true}
                            />
                        )
                    }
                })
            }
        })
    }

    return (
        <View style={[localStyles.container, containerStyle]}>
            <View style={[localStyles.commentBody, bubbleStyle]} testID="feed-comment-bubble">
                <View style={[localStyles.commentHeader, queued && QUEUED_CONTENT_STYLE]} testID="feed-comment-header">
                    {isAssistant ? (
                        <AssistantAvatar
                            photoURL={photoURL?.uri || photoURL}
                            assistantId={creatorId}
                            size={24}
                            containerStyle={{ marginRight: 8, flexShrink: 0 }}
                        />
                    ) : (
                        <Image style={localStyles.avatar} source={{ uri: photoURL }} />
                    )}
                    <Text style={[localStyles.name, { maxWidth: smallScreenNavigation ? 130 : 250 }]} numberOfLines={1}>
                        {withMcpActorLabel(displayName, comment)}
                    </Text>
                    <Text style={[subHeaderStyle, { marginHorizontal: 4 }]}>•</Text>
                    {/* AT-3236: in a bubble the row is tight; the name gives way, the time stays whole. */}
                    <Text style={[subHeaderStyle, localStyles.commentTime]} numberOfLines={1}>
                        {localizedMoment(date).fromNow()}
                    </Text>
                    {linkedEmail && linkedEmailNew && <EmailNewBadge propStyles={localStyles.linkedEmailNewBadge} />}
                    {!queued && <MessageSendStatus pendingSend={comment.pendingSend} dark style={{ marginLeft: 8 }} />}
                </View>
                <MessageProjectChip project={foreignProject} style={localStyles.projectChip} />
                {queued && (
                    <MessageSendStatus
                        prominent
                        dark
                        pendingSend={comment.pendingSend}
                        style={localStyles.queuedNote}
                    />
                )}

                <View testID="feed-comment-content" style={queued ? QUEUED_CONTENT_STYLE : undefined}>
                    {contentOverride ||
                        textsFiltered.map((commentData, index) => {
                            const { type, text } = commentData
                            const firstItem = index === 0
                            const lastItem = index === textsFiltered.length - 1
                            if (type === 'quote') {
                                return (
                                    <QuotedText
                                        key={index}
                                        projectId={projectId}
                                        lastItem={lastItem}
                                        quotedText={text}
                                        backgroundColor={colors.Secondary300}
                                        textColor={colors.Text04}
                                    />
                                )
                            } else {
                                return renderTextContent(text, firstItem, lastItem)
                            }
                        })}
                    {/* AT-3317: the answer's chat cards, as in the chat view, on a surface of their
                        own so they read the same inside the popup's bubble; the marker gives that
                        surface the page's palette, dark in dark mode (AT-3350). A link on a card
                        closes the popup before the app opens its object. */}
                    {showsCards && (
                        <ChatUiNavigationContext.Provider value={onNavigateAway || null}>
                            <View
                                style={localStyles.cards}
                                dataSet={{ adPagePalette: 'true' }}
                                testID="feed-comment-cards"
                                onMouseDown={keepComposerFocus}
                            >
                                <ChatUiMessageCards {...cardProps} />
                            </View>
                        </ChatUiNavigationContext.Provider>
                    )}
                    {/* AT-3212: the reminder task an email follow-up's "… replied" comment is about. */}
                    {!contentOverride && (
                        <EmailFollowUpReminderLink comment={comment} appearance="dark" onNavigate={onNavigateAway} />
                    )}
                    {!linkedEmail && isOwnSentEmailComment(comment) && (
                        <View style={localStyles.linkedEmailActions} testID="sent-email-link">
                            <GmailTag
                                gmailData={comment.gmailData}
                                showLabel={true}
                                label="Sent email"
                                propStyles={localStyles.linkedEmailTag}
                            />
                        </View>
                    )}
                    {linkedEmail && (
                        <View style={localStyles.linkedEmailActions} testID="linked-email-actions">
                            <GmailTag
                                gmailData={linkedEmailGmailData}
                                showLabel={true}
                                propStyles={localStyles.linkedEmailTag}
                            />
                            {canArchiveLinkedEmail && (
                                <>
                                    <EmailTaskAction
                                        connectionId={linkedEmail.connectionProjectId}
                                        messageIds={[linkedEmail.messageId]}
                                        initialTask={linkedEmailGmailData?.taskCreated}
                                        checkExisting
                                        iconColor={colors.UtilityBlue125}
                                        borderColor={colors.Primary350}
                                        textColor={colors.UtilityBlue125}
                                        style={localStyles.linkedEmailTaskButton}
                                    />
                                    <TouchableOpacity
                                        style={localStyles.linkedEmailButton}
                                        onPress={() => onArchiveLinkedEmail([linkedEmail])}
                                        disabled={linkedEmailArchiving || linkedEmailArchived}
                                        accessibilityLabel={translate('Archive email')}
                                    >
                                        {/* Archived wins over archiving (AT-2424): the archive is
                                        optimistic, so the check mark is the answer from the
                                        press onwards. */}
                                        {linkedEmailArchived ? (
                                            <Icon name="check" size={14} color={colors.UtilityBlue125} />
                                        ) : linkedEmailArchiving ? (
                                            <ActivityIndicator size="small" color={colors.UtilityBlue125} />
                                        ) : (
                                            <Icon name="archive" size={14} color={colors.UtilityBlue125} />
                                        )}
                                        <Text style={localStyles.linkedEmailButtonText}>
                                            {translate(linkedEmailArchived ? 'Archived' : 'Archive email')}
                                        </Text>
                                    </TouchableOpacity>
                                </>
                            )}
                        </View>
                    )}
                </View>
            </View>
        </View>
    )
}

// A press on a card must not take the focus from the popup's composer first: on the desktop popover
// the focused composer shows its tool row, and losing focus on `mousedown` folds it, so the thread
// moved about 64px under the pointer and the `click` landed on another row or on nothing (found with
// the AT-3317 harness). A card's own text fields still take the focus.
export const keepComposerFocus = event => {
    const target = event?.target
    if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return
    event?.preventDefault?.()
}

const localStyles = StyleSheet.create({
    cards: {
        marginTop: 8,
        padding: 8,
        borderRadius: 6,
        backgroundColor: colors.Surface,
    },
    queuedNote: {
        marginTop: 6,
        marginBottom: 6,
    },
    // A column, so a bubble can sit on either side and fit its content.
    container: {
        flexDirection: 'column',
    },
    avatar: {
        width: 24,
        height: 24,
        borderRadius: 100,
        marginRight: 8,
    },
    commentHeader: {
        height: 24,
        marginBottom: 4,
        flexDirection: 'row',
        alignItems: 'center',
    },
    commentSubHeader: {
        ...styles.body2,
        color: colors.Text03,
    },
    projectChip: {
        marginTop: 2,
        marginBottom: 6,
    },
    onProject: {
        color: colors.Text04,
    },
    commentTime: {
        flexShrink: 0,
    },
    name: {
        ...styles.subtitle1,
        color: colors.Text04,
        flexShrink: 1,
    },
    commentBody: {
        minWidth: 0,
    },
    commentContainer: {
        marginTop: 4,
    },
    comment: {
        ...styles.body2,
        color: colors.Grey400,
    },
    header1: {
        fontFamily: 'Roboto-Regular',
        fontSize: 32,
        lineHeight: 50,
        color: colors.Text04,
        fontWeight: '600',
    },
    header2: {
        fontFamily: 'Roboto-Medium',
        fontSize: 24,
        lineHeight: 32,
        color: colors.Text04,
        fontWeight: '500',
    },
    header3: {
        fontFamily: 'Roboto-Medium',
        fontSize: 20,
        lineHeight: 28,
        color: colors.Text04,
        fontWeight: '500',
    },
    header4: {
        fontFamily: 'Roboto-Medium',
        fontSize: 18,
        lineHeight: 26,
        color: colors.Text04,
        fontWeight: '500',
    },
    header5: {
        fontFamily: 'Roboto-Medium',
        fontSize: 16,
        lineHeight: 24,
        color: colors.Text04,
        fontWeight: '500',
    },
    header6: {
        fontFamily: 'Roboto-Medium',
        fontSize: 14,
        lineHeight: 20,
        color: colors.Text04,
        fontWeight: '500',
    },
    horizontalRule: {
        height: 1,
        backgroundColor: colors.Gray300,
        marginVertical: 16,
        width: '100%',
    },
    bulletContainer: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        width: '100%',
    },
    bulletPoint: {
        ...styles.body2,
        color: colors.Grey400,
        marginRight: 8,
        width: 8,
        flexShrink: 0,
    },
    numberedPoint: {
        ...styles.body2,
        color: colors.Grey400,
        marginRight: 8,
        minWidth: 20,
    },
    bulletContent: {
        flex: 1,
        flexWrap: 'wrap',
    },
    checkboxIcon: {
        marginRight: 8,
        marginTop: 2,
    },
    inlineElement: {
        marginRight: 6,
    },
    linkedEmailActions: {
        alignSelf: 'flex-start',
        maxWidth: '100%',
        marginTop: 6,
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
    },
    linkedEmailTag: {
        marginRight: 8,
        marginBottom: 4,
    },
    linkedEmailTaskButton: {
        marginRight: 8,
        marginBottom: 4,
    },
    linkedEmailNewBadge: {
        marginLeft: 'auto',
    },
    linkedEmailButton: {
        minHeight: 28,
        paddingHorizontal: 8,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: colors.Primary350,
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 4,
    },
    linkedEmailButtonText: {
        ...styles.caption2,
        color: colors.UtilityBlue125,
        marginLeft: 6,
    },
    tableScroller: {
        maxWidth: '100%',
    },
    tableScrollerContent: {
        alignItems: 'flex-start',
    },
    tableContainer: {
        alignSelf: 'flex-start',
        borderLeftWidth: 1,
        borderTopWidth: 1,
        borderColor: colors.Gray300,
        borderRadius: 4,
        overflow: 'hidden',
    },
    tableRow: {
        flexDirection: 'row',
    },
    tableCell: {
        borderRightWidth: 1,
        borderBottomWidth: 1,
        borderColor: colors.Gray300,
        paddingHorizontal: 12,
        paddingVertical: 8,
        justifyContent: 'center',
    },
    tableHeaderCell: {
        backgroundColor: colors.Grey200,
    },
    tableCellText: {
        ...styles.body2,
        color: colors.Grey400,
    },
    tableHeaderText: {
        color: colors.Text01,
        fontWeight: '600',
    },
})
