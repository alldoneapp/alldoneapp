import React, { useEffect } from 'react'

import ChatInput from './ChatInput'
import DismissibleItem from '../../../UIComponents/DismissibleItem'
import { useDispatch, useSelector } from 'react-redux'
import { setActiveChatMessageId } from '../../../../redux/actions'
import MessageItemBody from './MessageItemBody'

export default function MessageItemContent({
    messageId,
    creatorId,
    projectId,
    commentText,
    chatTitle,
    members,
    chat,
    dismissibleRef,
    creatorData,
    objectType,
    setAmountOfNewCommentsToHighligth,
    isLoading,
    assistantRun,
    ui,
    toolCards,
    uiState,
    via,
    emailFollowUpReminder,
    linkedEmail,
    linkedEmailGmailData,
    linkedEmailSentByOwner,
    linkedEmailArchiving,
    linkedEmailArchived,
    onArchiveLinkedEmail,
    canArchiveLinkedEmail,
    bodyContainerStyle,
    onAccent,
    onEditToggle,
}) {
    const dispatch = useDispatch()
    const isActive = useSelector(state => state.activeChatMessageId === messageId)

    const closeEditMode = () => {
        dismissibleRef.current.closeModal()
    }

    useEffect(() => {
        if (dismissibleRef.current.modalIsVisible() && !isActive) {
            closeEditMode()
        }
    }, [isActive])

    return (
        <DismissibleItem
            ref={dismissibleRef}
            defaultComponent={
                // The message body itself lives in MessageItemBody so the chat list's unread
                // previews (AT-2256) can render it without dragging edit mode along.
                <MessageItemBody
                    messageId={messageId}
                    projectId={projectId}
                    commentText={commentText}
                    chat={chat}
                    creatorData={creatorData}
                    objectType={objectType}
                    isLoading={isLoading}
                    assistantRun={assistantRun}
                    ui={ui}
                    toolCards={toolCards}
                    uiState={uiState}
                    assistantId={creatorId}
                    creatorId={creatorId}
                    via={via}
                    emailFollowUpReminder={emailFollowUpReminder}
                    linkedEmail={linkedEmail}
                    linkedEmailGmailData={linkedEmailGmailData}
                    linkedEmailSentByOwner={linkedEmailSentByOwner}
                    linkedEmailArchiving={linkedEmailArchiving}
                    linkedEmailArchived={linkedEmailArchived}
                    onArchiveLinkedEmail={onArchiveLinkedEmail}
                    canArchiveLinkedEmail={canArchiveLinkedEmail}
                    containerStyle={bodyContainerStyle}
                    onAccent={onAccent}
                />
            }
            modalComponent={
                <ChatInput
                    chat={chat}
                    projectId={projectId}
                    chatTitle={chatTitle}
                    members={members}
                    containerStyle={{
                        bottom: undefined,
                        left: undefined,
                        right: undefined,
                        marginRight: 16,
                        marginTop: 8,
                    }}
                    initialText={commentText}
                    editing={true}
                    messageId={messageId}
                    closeEditMode={closeEditMode}
                    creatorId={creatorId}
                    creatorData={creatorData}
                    objectType={objectType}
                    setAmountOfNewCommentsToHighligth={setAmountOfNewCommentsToHighligth}
                />
            }
            onToggleModal={visable => {
                console.log('[ChatEditDebug] message edit modal toggled', {
                    messageId,
                    visible: visable,
                    isActive,
                })
                onEditToggle?.(visable)
                if (!visable) dispatch(setActiveChatMessageId(''))
            }}
        />
    )
}
