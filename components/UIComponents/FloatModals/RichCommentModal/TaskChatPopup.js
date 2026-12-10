import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'

import AppPopover from '../../ModalShell/AppPopover'
import RichCommentModal from './RichCommentModal'
import store from '../../../../redux/store'
import { STAYWARD_COMMENT } from '../../../Feeds/Utils/HelperFunctions'
import { createObjectMessage, getParentObjectData } from '../../../../utils/backends/Chats/chatsComments'
import { popoverToTop, popoverToTopContainerStyle } from '../../../../utils/HelperFunctions'
import { RECORD_SCREEN_MODAL_ID, RECORD_VIDEO_MODAL_ID } from '../../../Feeds/CommentsTextInput/textInputHelper'
import {
    BOT_OPTION_MODAL_ID,
    BOT_WARNING_MODAL_ID,
    MENTION_MODAL_ID,
    RUN_OUT_OF_GOLD_MODAL_ID,
} from '../../../ModalsManager/modalsManager'
import useFloatPopupLock from '../../../../hooks/useFloatPopupLock'
import useEscapeKey from '../../../../hooks/useEscapeKey'

// While one of these is open inside the popup (mention list, recorder, model picker, …) a click
// outside or Escape belongs to it, not to the popup. Same list as TaskCommentsWrapper/CommentButton.
const NESTED_MODAL_IDS = [
    RECORD_VIDEO_MODAL_ID,
    RECORD_SCREEN_MODAL_ID,
    MENTION_MODAL_ID,
    BOT_OPTION_MODAL_ID,
    RUN_OUT_OF_GOLD_MODAL_ID,
    BOT_WARNING_MODAL_ID,
]

export const isTaskChatPopupBusy = (state = store.getState()) =>
    !!state.isQuillTagEditorOpen || NESTED_MODAL_IDS.some(modalId => !!state.openModals?.[modalId])

/**
 * AT-3244: a task's comment popup that is not anchored to a comment button. Since AT-3252 it also
 * hosts a chat topic's comment popup (`objectType: 'topics'`, e.g. the Daily Briefing), the same
 * popup the assistant line opens for a topic.
 *
 * Opened from a notification that asks for an answer (an Anna activity card about a task chat, the
 * task link in Anna's "answer in the task chat" notice, a task row's "Waiting for you" chip): the
 * same RichCommentModal, placement (`popoverToTop`), sheet on phones and dismissal as the comment
 * bubble of a task row, so the user answers in place and keeps the current view, project and scroll
 * position. Nothing here moves the task: approving a plan or a workflow step stays the explicit
 * buttons inside the popup.
 *
 * @param {object} props
 * @param {string} props.projectId
 * @param {string} [props.objectId] the task or topic id
 * @param {string} [props.taskId] the task id (AT-3244 callers; same as `objectId`)
 * @param {'tasks'|'topics'} [props.objectType] what the popup shows, a task by default
 * @param {() => void} props.onClose called once the popup should disappear
 * @param {() => void} [props.onOpenChat] replaces the popup's own "open chat" navigation (Anna opens
 *        the task chat beside the conversation, as its links do)
 */
export default function TaskChatPopup({
    projectId,
    taskId,
    objectId: objectIdProp,
    objectType = 'tasks',
    onClose,
    onOpenChat,
}) {
    const objectId = objectIdProp || taskId
    const isTopic = objectType === 'topics'
    const popupLock = useFloatPopupLock()
    // The task (or topic) itself; the popup works without it.
    const [task, setTask] = useState(null)
    const closedRef = useRef(false)

    useEffect(() => {
        popupLock.acquire()
        return () => popupLock.release()
    }, [])

    useEffect(() => {
        let active = true
        setTask(null)
        // The popup works without it; the object only names its assistant and karma receiver.
        getParentObjectData(projectId, objectId, objectType)
            .then(data => {
                if (active && data?.object) setTask({ ...data.object, id: objectId })
            })
            .catch(() => {})
        return () => {
            active = false
        }
    }, [projectId, objectId, objectType])

    const closeModal = useCallback(() => {
        if (closedRef.current || isTaskChatPopupBusy()) return
        closedRef.current = true
        // Let the closing click finish before the popup unmounts (as CommentButton does), so it
        // never reaches whatever lies below the popup.
        setTimeout(onClose)
    }, [onClose])

    useEscapeKey(closeModal)

    const addComment = async (comment, mentions, isPrivate, hasKarma, explicitAssistantEnabled) => {
        if (!comment || isTaskChatPopupBusy()) return
        // RichCommentModal closes itself after a send that does not wait for the assistant.
        await createObjectMessage(
            projectId,
            objectId,
            comment,
            objectType,
            STAYWARD_COMMENT,
            null,
            null,
            false,
            explicitAssistantEnabled
        )
    }

    return (
        <AppPopover
            content={
                <RichCommentModal
                    projectId={projectId}
                    objectType={objectType}
                    objectId={objectId}
                    closeModal={closeModal}
                    processDone={addComment}
                    // A topic has no karma receiver (as in the assistant line's topic popup).
                    userGettingKarmaId={isTopic ? undefined : task?.userId}
                    showBotButton={true}
                    objectName={isTopic ? task?.title : task?.name}
                    initialObject={task || undefined}
                    externalAssistantId={task?.assistantId}
                    openedFromUnreadComment={true}
                    onOpenChat={onOpenChat}
                />
            }
            onClickOutside={closeModal}
            isOpen={true}
            position={['bottom', 'left', 'right', 'top']}
            padding={4}
            align={'end'}
            disableReposition={true}
            disableTargetPositionListener={true}
            contentLocation={popoverToTop}
            containerStyle={popoverToTopContainerStyle}
        >
            {/* The popup has no button to hang from; `popoverToTop` places it like every comment popup. */}
            <View testID="task-chat-popup-anchor" pointerEvents="none" style={{ width: 0, height: 0 }} />
        </AppPopover>
    )
}
