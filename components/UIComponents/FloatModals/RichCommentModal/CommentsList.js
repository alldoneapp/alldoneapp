import React from 'react'
import { StyleSheet, View } from 'react-native'

import Comment from '../../../Feeds/FeedsModals/ListCommentsComponents/Comment'
import { getLinkedEmailFromMessage } from '../../../ChatsView/ChatDV/linkedEmailActions'
import VmInteractionCard from '../../../ChatsView/ChatDV/EditorView/VmInteractionCard'
import McpAppViews from '../../../ChatsView/ChatDV/EditorView/McpAppViews'
import {
    isAwaitingVmInteraction,
    resolveEffectiveMessageLoading,
} from '../../../ChatsView/ChatDV/EditorView/messageLoadingState'
import AssistantProgress from '../../../ChatsView/ChatDV/EditorView/AssistantProgress'
import StopAssistantRunButton from '../../../ChatsView/ChatDV/EditorView/StopAssistantRunButton'
import { getTimestampInMilliseconds } from '../../../ChatsView/Utils/messageTimestamps'
import UnreadMessagesDivider from './UnreadMessagesDivider'

export default function CommentsList({
    projectId,
    objectType,
    objectId,
    comments,
    newEmailCommentIds = new Set(),
    canArchiveLinkedEmails,
    archivingAllEmails,
    archivingEmailKeys,
    archivedEmailKeys,
    onArchiveLinkedEmail,
    onNavigateAway,
    // AT-3309: the first message that was unread when the popup opened, and the ref the thread
    // aligns to. The divider goes right above it.
    firstUnreadId = null,
    unreadDividerRef,
}) {
    // AT-3317: a card's press and reply go to the chat's comment collection, as the popup loads it.
    const cardChatType = objectType === 'users' ? 'contacts' : objectType
    return (
        <View>
            {comments.map((item, index) => {
                const linkedEmail = getLinkedEmailFromMessage(item, { projectId, chatId: objectId })
                const showVmInteraction = isAwaitingVmInteraction(item.assistantRun)
                // Same stale-spinner rule as the full chat view, so the popup cannot
                // offer a Stop button (or a progress story) for a run that timed out.
                const effectiveIsLoading = resolveEffectiveMessageLoading(
                    item,
                    getTimestampInMilliseconds(item.lastChangeDate)
                )
                const showAssistantProgress =
                    effectiveIsLoading &&
                    item.assistantRun?.kind === 'chat' &&
                    ['running', 'cancel_requested'].includes(item.assistantRun?.status)
                const stopButton = (
                    <StopAssistantRunButton
                        projectId={projectId}
                        objectType={objectType}
                        objectId={objectId}
                        commentId={item.id}
                        assistantRun={item.assistantRun}
                        isLoading={effectiveIsLoading}
                        appearance="dark"
                        variant={showAssistantProgress ? 'card' : 'standalone'}
                        style={!showAssistantProgress && localStyles.stopButton}
                    />
                )
                return (
                    <React.Fragment key={item.id}>
                        {item.id === firstUnreadId && <UnreadMessagesDivider ref={unreadDividerRef} />}
                        <Comment
                            comment={item}
                            projectId={projectId}
                            linkedEmail={linkedEmail}
                            linkedEmailGmailData={item.gmailData}
                            linkedEmailNew={newEmailCommentIds.has(item.id)}
                            canArchiveLinkedEmail={canArchiveLinkedEmails}
                            linkedEmailArchiving={archivingAllEmails || archivingEmailKeys.includes(linkedEmail?.key)}
                            linkedEmailArchived={archivedEmailKeys.includes(linkedEmail?.key)}
                            onArchiveLinkedEmail={onArchiveLinkedEmail}
                            onNavigateAway={onNavigateAway}
                            objectType={cardChatType}
                            objectId={objectId}
                            showCards={!effectiveIsLoading}
                            contentOverride={
                                showAssistantProgress ? (
                                    <AssistantProgress
                                        activity={item.assistantRun?.activity}
                                        activityHistory={item.assistantRun?.activityHistory}
                                        runId={item.assistantRun?.runId}
                                        compact={true}
                                        appearance="dark"
                                    >
                                        {stopButton}
                                    </AssistantProgress>
                                ) : null
                            }
                            // AT-3248: oldest first, the newest last, right above the composer.
                            containerStyle={{
                                marginBottom: showVmInteraction || index === comments.length - 1 ? 0 : 8,
                            }}
                        />
                        {showVmInteraction && (
                            <VmInteractionCard
                                projectId={projectId}
                                objectType={objectType}
                                objectId={objectId}
                                commentId={item.id}
                                assistantRun={item.assistantRun}
                            />
                        )}
                        {/* The app views (MCP Apps) a tool of this answer opened, e.g. Judy. */}
                        {item.fromAssistant && <McpAppViews commentId={item.id} />}
                        {!showAssistantProgress && stopButton}
                    </React.Fragment>
                )
            })}
        </View>
    )
}

const localStyles = StyleSheet.create({
    stopButton: {
        marginBottom: 8,
    },
})
