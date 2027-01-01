import React, { memo, useEffect, useMemo, useRef, useState } from 'react'
import { View, Animated, StyleSheet } from 'react-native'
import Swipeable from 'react-native-gesture-handler/Swipeable'
import { useDispatch, useSelector } from 'react-redux'
import { setQuotedText, setActiveChatMessageId } from '../../../../redux/actions'
import { colors } from '../../../styles/global'
import { resolveColors, useColorMode } from '../../../../Themes/colorMode'
import SwipeAreasContainer from '../../../TaskListView/SwipeAreasContainer'

import MessageItemContent from './MessageItemContent'
import MessageItemHeader from './MessageItemHeader'
import useGetUserPresentationData from '../../../ContactsView/Utils/useGetUserPresentationData'
import { getTimestampInMilliseconds } from '../../Utils/messageTimestamps'
import SharedHelper from '../../../../utils/SharedHelper'
import { resolveEffectiveMessageLoading } from './messageLoadingState'
import useSwipeCloseGuard from '../../../../hooks/useSwipeCloseGuard'
import { getLinkedEmailFromMessage, isOwnSentEmailComment } from '../linkedEmailActions'
import MessageSendStatus from './MessageSendStatus'
import { getChatBubbleStyle, isChatBubbleWorking, isOwnChatMessage } from './chatMessageBubble'
import { useForeignMessageProject } from './messageProject'
import useLoadingExpiry from './useLoadingExpiry'

export const QUEUED_CONTENT_STYLE = { opacity: 0.6 }
// Inside a bubble the text starts at the bubble's inset, not under the name (as in Assistant Mode).
const BUBBLE_BODY_STYLE = { marginLeft: 0 }

/**
 * Memoized: a chat shows a hundred of these, and a streamed answer changes one of them several times a
 * second. Every prop has to stay the same object while nothing changed, and whatever a row reads besides
 * its props it must subscribe to (AT-3457).
 */
function MessageItem({
    chat,
    projectId,
    message,
    serverClock,
    chatTitle,
    members,
    objectType,
    highlight,
    linkedEmailNew,
    linkedEmailArchiving,
    linkedEmailArchived,
    onArchiveLinkedEmail,
    setAmountOfNewCommentsToHighligth,
}) {
    const dispatch = useDispatch()
    const loggedUserId = useSelector(state => state.loggedUser.uid)
    // Members can quote/edit messages; shared-resource viewers (anonymous + logged-in non-members)
    // see messages read-only.
    const accessGranted = useSelector(state => !!SharedHelper.accessGranted(state.loggedUser, projectId))
    // AT-2449 — Swipeable can deliver its close callbacks the wrong way round
    // and leave the message permanently uneditable. See the hook.
    const { blockOpen, ...swipeCloseGuard } = useSwipeCloseGuard()
    const [panColor, setPanColor] = useState(new Animated.Value(0))
    const itemSwipe = useRef(null)
    const dismissibleRef = useRef(null)
    const editOpenTimeoutRef = useRef(null)
    const creatorData = useGetUserPresentationData(message.creatorId, { fromAssistant: message.fromAssistant })
    const editing = useSelector(state => !!message.id && state.activeChatMessageId === message.id)
    const [editorOpen, setEditorOpen] = useState(false)
    const linkedEmail = useMemo(
        () => getLinkedEmailFromMessage(message, { projectId, chatId: chat.id }),
        [message, projectId, chat.id]
    )

    const enableEditMode = () => {
        const hasDismissibleRef = !!dismissibleRef.current
        const modalVisibleBefore = hasDismissibleRef ? dismissibleRef.current.modalIsVisible() : null

        console.log('[ChatEditDebug] enableEditMode called', {
            messageId: message.id,
            blockOpen,
            hasDismissibleRef,
            modalVisibleBefore,
        })

        if (!message.pendingSend && !blockOpen && dismissibleRef.current) {
            dispatch(setActiveChatMessageId(message.id))
            if (editOpenTimeoutRef.current) clearTimeout(editOpenTimeoutRef.current)
            editOpenTimeoutRef.current = setTimeout(() => {
                dismissibleRef.current?.openModal(true)
            })

            setTimeout(() => {
                console.log('[ChatEditDebug] enableEditMode after openModal', {
                    messageId: message.id,
                    modalVisibleAfter: dismissibleRef.current?.modalIsVisible?.(),
                })
            })
        } else {
            console.log('[ChatEditDebug] enableEditMode blocked', {
                messageId: message.id,
                blockOpen,
                hasDismissibleRef,
            })
        }
    }

    useEffect(() => {
        return () => {
            if (editOpenTimeoutRef.current) clearTimeout(editOpenTimeoutRef.current)
        }
    }, [])

    const onQuote = () => {
        const { displayName } = creatorData
        dispatch(
            setQuotedText({
                text: message.commentText,
                userName: displayName,
            })
        )
        dismissibleRef.current.closeModal()
    }

    const renderLeftSwipe = (progress, dragX) => {
        // Swipeable calls this during its own render, so setting state synchronously would update
        // this component while another one renders. dragX is stable per Swipeable instance, so
        // deferring the swap adopts it just as reliably, one render later.
        if (panColor !== dragX) {
            Promise.resolve().then(() => setPanColor(dragX))
        }
        return <View style={{ width: 150 }} />
    }

    const onLeftSwipe = () => {
        itemSwipe.current.close()
        onQuote()
    }

    // Expire stale running spinners, but never hide a plan, question, or approval
    // while the VM job is deliberately waiting for the user.
    useLoadingExpiry([message])
    const effectiveIsLoading = resolveEffectiveMessageLoading(
        message,
        getTimestampInMilliseconds(message.lastChangeDate)
    )

    const isQueued = message.pendingSend?.status === 'queued'
    const dimStyle = isQueued ? QUEUED_CONTENT_STYLE : undefined

    // AT-3236: every message is a chat bubble, as in Assistant Mode (chatMessageBubble.js). Yours
    // on the right, everyone else's on the left. A live Thinking card or a VM approval keeps the
    // bubble width without a bubble around it; while the message is open in the edit composer the
    // row keeps its full width.
    const own = isOwnChatMessage(message, loggedUserId)
    // While editing there is no bubble, so nothing sits on the strong blue.
    const onAccent = own && !editing
    // AT-3395: a message about another project than this chat's is tinted in that project's colour.
    const foreignProject = useForeignMessageProject(message, projectId)
    const bubbleStyle = getChatBubbleStyle({
        own,
        working: isChatBubbleWorking({
            own,
            isAssistant: creatorData?.isAssistant,
            isLoading: effectiveIsLoading,
            assistantRun: message.assistantRun,
        }),
        editing,
        project: foreignProject,
    })

    const { mode: colorMode } = useColorMode()
    const backColor = panColor.interpolate({
        inputRange: [-100, 0, 100],
        outputRange: resolveColors([colors.UtilityYellow125, colors.Surface, colors.UtilityGreen125], colorMode),
        extrapolate: 'clamp',
    })

    return (
        <View style={{ paddingVertical: 8, marginLeft: 14 }}>
            <SwipeAreasContainer pointerEvents="none" style={{ paddingBottom: 16 }} leftText="Quote" />
            <Swipeable
                useNativeAnimations={false}
                ref={itemSwipe}
                leftThreshold={80}
                enabled={accessGranted && !editorOpen}
                renderLeftActions={renderLeftSwipe}
                onSwipeableLeftWillOpen={onLeftSwipe}
                overshootLeft={false}
                overshootRight={false}
                friction={2}
                containerStyle={{ overflow: 'visible' }}
                failOffsetY={[-5, 5]}
                {...swipeCloseGuard}
            >
                <Animated.View
                    style={{
                        backgroundColor: backColor,
                        marginHorizontal: -8,
                        paddingHorizontal: 8,
                        borderRadius: 4,
                    }}
                >
                    {/* AT-2922: a queued message is not sent yet, so it is dimmed.
                        AT-2963: dim the header and the CONTENT, never this row. The row's opaque
                        background is what hides the swipe-to-quote layer underneath it; a
                        translucent row let the green "Quote" area show through and lie over the
                        avatar and the name.
                        AT-3236: the bubble stays at full strength too, and the queued note sits on
                        its own line under the author row, undimmed, as in Assistant Mode (AT-2927)
                        and the comment popup (AT-3037): inline it squeezed the name and time, and
                        its actions were hard to read on the bubble's tint. */}
                    <View testID="message-item-bubble" style={bubbleStyle}>
                        <View testID="message-item-foreground" style={dimStyle}>
                            <MessageItemHeader
                                projectId={projectId}
                                message={message}
                                serverClock={serverClock}
                                creatorData={creatorData}
                                highlight={highlight}
                                onEditPress={enableEditMode}
                                editDisabled={!accessGranted || !!message.pendingSend}
                                accessGranted={accessGranted}
                                linkedEmailNew={accessGranted && !!linkedEmail && linkedEmailNew}
                                inBubble={true}
                                onAccent={onAccent}
                                foreignProject={foreignProject}
                            />
                        </View>
                        {isQueued && (
                            <MessageSendStatus
                                prominent
                                pendingSend={message.pendingSend}
                                style={localStyles.queuedNote}
                            />
                        )}
                        <View testID="message-item-content" style={dimStyle}>
                            <MessageItemContent
                                chat={chat}
                                projectId={projectId}
                                commentText={message.commentText}
                                chatTitle={chatTitle}
                                members={members}
                                messageId={message.id}
                                creatorId={message.creatorId}
                                dismissibleRef={dismissibleRef}
                                onEditToggle={setEditorOpen}
                                creatorData={creatorData}
                                objectType={objectType}
                                setAmountOfNewCommentsToHighligth={setAmountOfNewCommentsToHighligth}
                                isLoading={effectiveIsLoading}
                                assistantRun={message.assistantRun}
                                ui={message.ui}
                                toolCards={message.toolCards}
                                uiState={message.uiState}
                                via={message.via}
                                emailFollowUpReminder={message.emailFollowUpReminder}
                                linkedEmail={linkedEmail}
                                linkedEmailGmailData={message.gmailData}
                                linkedEmailSentByOwner={isOwnSentEmailComment(message)}
                                linkedEmailArchiving={linkedEmailArchiving}
                                linkedEmailArchived={linkedEmailArchived}
                                onArchiveLinkedEmail={onArchiveLinkedEmail}
                                canArchiveLinkedEmail={accessGranted}
                                bodyContainerStyle={BUBBLE_BODY_STYLE}
                                onAccent={onAccent}
                            />
                        </View>
                    </View>
                </Animated.View>
            </Swipeable>
        </View>
    )
}

const localStyles = StyleSheet.create({
    queuedNote: {
        marginTop: -2,
        marginBottom: 8,
    },
})

export default memo(MessageItem)
