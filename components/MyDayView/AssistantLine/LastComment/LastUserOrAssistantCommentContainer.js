import React from 'react'
import { View, Text, TouchableOpacity } from 'react-native'
import { translate } from '../../../../i18n/TranslationService'
import { colors } from '../../../styles/global'
import { LAST_COMMENT_PREVIEW_HEIGHT } from './lastCommentLayout'
import useLastCommentPreview from './useLastCommentPreview'
export { DEFERRED_LAST_COMMENT_REFRESH_MS } from './useLastCommentPreview'
import { useSelector } from 'react-redux'

import LastAssistantCommentWrapper from './LastAssistantCommentWrapper'
import { getAllUnreadCommentIds, getPreviewComment, getUnreadCommentsCount } from './unreadCommentsHelper'
import { LastCommentPreviewSkeleton } from '../AssistantLineSkeleton'
import { buildLastCommentIdentity, buildLastCommentKey, useLastCommentArrival } from './lastCommentArrival'
import { isLiveComment } from './liveComment'

const MAX_COMMENTS_TO_VERIFY_UNREAD = 100
// AT-2923 — an unread comment can sit below newer comments that are already read (read state is
// per comment), so with anything unread the window reaches this far past the unread count. Without
// unread markers only the newest comment is needed, exactly as before.
export const READ_COMMENTS_ABOVE_UNREAD_LOOKAHEAD = 20

export const getCommentsToWatch = unreadCount =>
    unreadCount > 0 ? Math.min(unreadCount + READ_COMMENTS_ABOVE_UNREAD_LOOKAHEAD, MAX_COMMENTS_TO_VERIFY_UNREAD) : 1

export default function LastUserOrAssistantCommentContainer({
    setAModalIsOpen,
    project,
    objectId,
    objectType,
    fromChatNotification,
    isFollowedNotification,
    compact = false,
    scopeKey = null,
    onOpenAllChats = null,
}) {
    const userId = useSelector(state => state.loggedUser.uid)
    const defaultAssistantId = useSelector(state => state.defaultAssistant.uid)
    const chatNotifications = useSelector(state => state.projectChatNotifications[project.id]?.[objectId])
    const allUnreadCommentIds = getAllUnreadCommentIds(chatNotifications)
    const commentsToWatch = getCommentsToWatch(allUnreadCommentIds.length)
    const { commentText, chat, comments, previewComment, failed, retry } = useLastCommentPreview(
        { userId, projectId: project.id, objectType, objectId },
        commentsToWatch,
        recent => getPreviewComment(chatNotifications, recent)
    )
    const recentComments = comments || []
    const unreadComments = getUnreadCommentsCount(chatNotifications, isFollowedNotification, recentComments)

    // AT-2511 — the identity of what this slot is DISPLAYING, resolved here because this is the one
    // component that sees both sources the preview renders from (the localStorage cache and the
    // Firestore watcher) and can therefore give them the same key. See `lastCommentArrival.js` for
    // why the same key has to come out of both, and why the memory outlives this mount.
    //
    // The streaming signal is read here for the same reason: `commentText` is all the card below
    // ever receives, and a half-written answer is indistinguishable from a finished one by its text.
    // Only the raw watcher documents carry the run flags, and this is the last component that holds
    // them. The cached preview has no comment object at all, which is correct — it is a first paint,
    // never an arrival.
    const displayedComment = previewComment || recentComments[0]
    // Browser-call speech grows through transcript deltas, without the assistant-run flags.
    // Give it the same in-place rendering as chat streaming, including the final fragment.
    // This is only an animation rule: stored transcripts remain complete/readable comments,
    // and backend results/recaps (isCallTranscript: false) still announce a new reply.
    const isSpokenTranscript =
        displayedComment?.source === 'browser_call' && displayedComment?.isCallTranscript === true
    const arrivalId = useLastCommentArrival({
        scopeKey,
        commentKey: buildLastCommentKey({ objectType, objectId, commentText }),
        commentId: buildLastCommentIdentity({ objectType, objectId, commentId: displayedComment?.id }),
        isStreaming: isLiveComment(displayedComment) || isSpokenTranscript,
    })

    if (commentText === null || commentText === undefined || !chat) {
        return failed ? (
            <View
                testID="assistant-last-comment-unavailable"
                style={{ minHeight: LAST_COMMENT_PREVIEW_HEIGHT, justifyContent: 'center' }}
            >
                <Text style={{ color: colors.Text03 }}>{translate('The last comment could not be loaded.')}</Text>
                <TouchableOpacity accessibilityRole="button" onPress={retry}>
                    <Text style={{ color: colors.Primary100, paddingVertical: 8 }}>{translate('Try again')}</Text>
                </TouchableOpacity>
            </View>
        ) : (
            <LastCommentPreviewSkeleton compact={compact} />
        )
    }

    const assistantId = fromChatNotification
        ? chat.assistantId || defaultAssistantId
        : chat.assistantId || project.assistantId || defaultAssistantId

    return (
        <LastAssistantCommentWrapper
            projectId={project.id}
            isNew={!!fromChatNotification}
            unreadComments={fromChatNotification ? unreadComments : 0}
            isFollowedNotification={isFollowedNotification}
            objectId={objectId}
            objectType={objectType}
            objectName={chat.title}
            assistantId={assistantId}
            commentText={commentText}
            setAModalIsOpen={setAModalIsOpen}
            compact={compact}
            arrivalId={arrivalId}
            scopeKey={scopeKey}
            onOpenAllChats={onOpenAllChats}
        />
    )
}
