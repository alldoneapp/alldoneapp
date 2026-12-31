import React, { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, View, Keyboard, Text, TouchableOpacity } from 'react-native'
import { useSelector, useDispatch } from 'react-redux'

import styles, { colors } from '../../../styles/global'
import CustomScrollView from '../../../UIControls/CustomScrollView'
import EditForm from './EditForm'
import { applyPopoverWidthV2 } from '../../../../utils/HelperFunctions'
import { MODAL_SHEET_BREAKPOINT, MODAL_SHEET_MAX_SHORT_SIDE } from '../../../styles/modals'
import useWindowSize from '../../../../utils/useWindowSize'
import CloseButton from './CloseButton'
import {
    StatusColumnIconButton,
    StatusColumnSlot,
    StatusColumnSlotsContext,
} from '../../../TopBar/StatusColumn/DetailViewStatusColumn'
import { SHEET_COLUMN_ARCHIVE } from '../../ModalShell/SheetStatusColumn'
import CommentsList from './CommentsList'
import AttachmentsSelectorModal from '../AttachmentsSelectorModal'
import {
    insertAttachmentInsideEditor,
    RECORD_SCREEN_MODAL_ID,
    RECORD_VIDEO_MODAL_ID,
} from '../../../Feeds/CommentsTextInput/textInputHelper'
import { updateNewAttachmentsData } from '../../../Feeds/Utils/HelperFunctions'
import { exportRef } from '../../../NotesView/NotesDV/EditorView/NotesEditorView'
import {
    BOT_OPTION_MODAL_ID,
    BOT_WARNING_MODAL_ID,
    COMMENT_MODAL_ID,
    MENTION_MODAL_ID,
    removeModal,
    RUN_OUT_OF_GOLD_MODAL_ID,
    storeModal,
} from '../../../ModalsManager/modalsManager'
import useGetMessages from '../../../../hooks/Chats/useGetMessages'
import useChatAutoScroll from '../../../../hooks/Chats/useChatAutoScroll'
import JumpToLatestButton from '../../../ChatsView/ChatDV/JumpToLatestButton'
import useOpeningUnreadBoundary from '../../../../hooks/Chats/useOpeningUnreadBoundary'
import { getPopupCommentsLimit, readUnreadBoundary } from '../../../ChatsView/Utils/openingUnreadBoundary'
import { DV_TAB_NOTE_EDITOR } from '../../../../utils/TabNavigationConstants'
import URLTrigger from '../../../../URLSystem/URLTrigger'
import NavigationService from '../../../../utils/NavigationService'
import { checkIsLimitedByTraffic } from '../../../Premium/PremiumHelper'
import { setActiveChatData, setAssistantEnabled } from '../../../../redux/actions'
import BotMessagePlaceholder from './BotMessagePlaceholder'
import { CHAT_INPUT_LIMIT_IN_CHARACTERS } from '../../../../utils/assistantHelper'
import { getAssistant } from '../../../AdminPanel/Assistants/assistantsHelper'
import { getDvChatTabLink } from '../../../../utils/LinkingHelper'
import {
    getChatCommentsWithLinkedEmails,
    markChatMessagesAsRead,
    getParentObjectData,
} from '../../../../utils/backends/Chats/chatsComments'
import { translate } from '../../../../i18n/TranslationService'
import {
    hasAssistantReplyToPendingSend,
    hasLoadingAssistantMessage,
    hasNewVisibleAssistantMessage,
    shouldShowAssistantScrollIndicator,
    snapshotAssistantMessageIds,
} from '../../../ChatsView/Utils/assistantWaiting'
import {
    archiveAndMarkReadLinkedEmails,
    getLinkedEmailsFromMessages,
} from '../../../ChatsView/ChatDV/linkedEmailActions'
import Icon from '../../../Icon'
import SharedHelper from '../../../../utils/SharedHelper'
import AttachmentDropZone from '../../../Feeds/CommentsTextInput/AttachmentDropZone'
import useNewEmailCommentIds from '../../../ChatsView/ChatDV/useNewEmailCommentIds'
import CommentPopupObjectHeader from './CommentPopupObjectHeader'
import CommentPopupFooter from './CommentPopupFooter'
import useCommentPopupAutoFocus, {
    COMMENT_POPUP_FOCUS_BLUR,
    COMMENT_POPUP_FOCUS_DELAYED,
    resolveCommentPopupFocusAction,
} from './commentPopupAutoFocus'
import RichCommentDismissSurface from './RichCommentDismissSurface'
import DeferredCommentComposer from './DeferredCommentComposer'
import { readCommentDraft, saveCommentDraft, clearCommentDraft } from '../../../../utils/commentDraftStore'
import { getTimestampInMilliseconds } from '../../../ChatsView/Utils/ChatHelper'
import {
    ASSISTANT_LOADING_TIMEOUT_MS,
    resolveEffectiveMessageLoading,
} from '../../../ChatsView/ChatDV/EditorView/messageLoadingState'
import { useAssistantLinePendingSendForChat } from '../../../MyDayView/AssistantLine/assistantLinePendingSend'
import { subscribeBotSpinnerWaitEnd } from '../../../ChatsView/Utils/botSpinnerTrigger'
import { getSafeAreaModalMaxHeight } from '../../../../utils/modalSafeArea'
import { useModalShellContentMaxHeight, useModalShellPresentation } from '../../ModalShell/ModalShellContext'
import useCompactAssistantComposer from '../../../MyDayView/AssistantLine/useCompactAssistantComposer'
import { themed } from '../../../../Themes/colorMode'
import useMarkObjectUpdatesRead from '../../../../hooks/useMarkObjectUpdatesRead'

// AT-3248: how many of the newest comments the popup shows; "open chat" has the rest.
export const COMMENT_POPUP_COMMENTS_LIMIT = 5
// The thread keeps at least this much room when the header and the composer are tall (a workflow
// bar on a phone); below it the whole card scrolls instead, as it did before AT-3248.
const COMMENT_LIST_MIN_HEIGHT = 96
const CONTAINER_PADDING = 16
const COMMENT_COMPOSER_FIELD_SELECTOR = '[data-testid="comment-composer-field"]'

export default function RichCommentModal({
    projectId,
    objectType,
    objectId,
    closeModal,
    processDone,
    currentComment,
    currentMentions,
    currentPrivacy,
    currentKarma,
    commentsLengthRef,
    inNotesEditor,
    inTaskModal,
    inSuggested,
    userGettingKarmaId,
    customHeader,
    showBotButton,
    objectName,
    initialObject,
    externalAssistantId,
    initialAssistantEnabled = false,
    openedFromUnreadComment = false,
    onOpenAllChats = null,
    // AT-3244: a host that is not part of the Alldone pane (Anna's reply popup) opens the full chat
    // its own way; without it "Open chat" navigates the app as always.
    onOpenChat = null,
}) {
    const dispatch = useDispatch()
    const isMiddleScreen = useSelector(state => state.isMiddleScreen)
    const smallScreenNavigation = useSelector(state => state.smallScreenNavigation)
    const loggedUser = useSelector(state => state.loggedUser)
    const gold = useSelector(state => state.loggedUser.gold)
    const chatNotifications = useSelector(state => state.projectChatNotifications[projectId][objectId])
    const botOptionModalIsOpen = useSelector(state => state.openModals[BOT_OPTION_MODAL_ID])
    const botWarningModalIsOpen = useSelector(state => state.openModals[BOT_WARNING_MODAL_ID])
    const mentionModalIsOpen = useSelector(state => state.openModals[MENTION_MODAL_ID])
    const recordScreenModalIsOpen = useSelector(state => state.openModals[RECORD_SCREEN_MODAL_ID])
    const recordVideoModalIsOpen = useSelector(state => state.openModals[RECORD_VIDEO_MODAL_ID])
    const runOutOfGoldModalIsOpen = useSelector(state => state.openModals[RUN_OUT_OF_GOLD_MODAL_ID])
    const isQuillTagEditorOpen = useSelector(state => state.isQuillTagEditorOpen)
    const assistantEnabled = useSelector(state => state.assistantEnabled)
    const showNotificationAboutTheBotBehavior = useSelector(state => state.showNotificationAboutTheBotBehavior)
    const [width, height] = useWindowSize()
    // On a phone the popup is a bottom sheet: it may take all the room the sheet has (on the iPhone
    // Duo up to just below the top edge), and the links to the full chat go (2026-12-14, Karsten:
    // more room for the comments). The ⤢ button beside the close button still opens the chat.
    const inSheet = useModalShellPresentation() === 'sheet'
    const sheetContentMaxHeight = useModalShellContentMaxHeight()
    // The Duo's inner display is wide enough for desktop navigation but uses a touch sheet.
    // Keep focus and the first paint on the same rules as the outer display.
    const mobileComposer = inSheet || smallScreenNavigation
    const tightSheet = inSheet && sheetContentMaxHeight != null && sheetContentMaxHeight < 400
    const wideSheet = inSheet && width >= MODAL_SHEET_BREAKPOINT
    // Every portrait sheet (the Duo's 669px inner display included) gives the project its own row, so
    // the title and the workflow buttons get the full width (AT-3352). Only the width decides: with a
    // keyboard up the height no longer tells portrait from landscape.
    const inlineHeader =
        inSheet &&
        width > MODAL_SHEET_MAX_SHORT_SIDE &&
        (objectType === 'tasks' || objectType === 'topics') &&
        !customHeader
    const editForm = useRef()
    const [assistantId, setAssistantId] = useState(externalAssistantId)
    const [showFileSelector, setShowFileSelector] = useState(false)
    const [inputCursorIndex, setInputCursorIndex] = useState(0)
    const [editor, setEditor] = useState(null)
    const [waitingForBotAnswer, setWaitingForBotAnswer] = useState(false)
    const [showRunOutGoalModal, setShowRunOutGoalModal] = useState(false)
    const selectedTab = useSelector(state => state.selectedNavItem)
    const editorOpsRef = useRef([])
    const commentsScrollRef = useRef()
    const assistantMessageIdsAtWaitStartRef = useRef(new Set())
    const modalMountedRef = useRef(true)
    const [isThreadAssistantEnabled, setIsThreadAssistantEnabled] = useState(initialAssistantEnabled)
    const draftContext = { userId: loggedUser.uid, projectId, objectType, objectId }
    const [initialComment, setInitialComment] = useState(
        () => readCommentDraft(draftContext)?.comment || currentComment || ''
    )
    const [sendError, setSendError] = useState('')
    const [isSending, setIsSending] = useState(false)
    const sendingRef = useRef(false)
    // Use the assistant line's one-tap focus and compact resting state. Short sheets
    // also keep the tools beside the field while typing, or behind More on narrow phones.
    const [composerBoxNode, setComposerBoxNode] = useState(null)
    const focusComposerField = useCallback(() => editForm.current?.focusAtEnd?.(), [])
    const {
        shortViewport,
        collapsed: composerCollapsed,
        release: releaseCompactComposer,
    } = useCompactAssistantComposer({
        boxNode: composerBoxNode,
        hasText: !!initialComment?.trim(),
        focusField: focusComposerField,
        fieldSelector: COMMENT_COMPOSER_FIELD_SELECTOR,
    })
    const inlineComposer = wideSheet || (inSheet && (shortViewport || tightSheet))
    const persistDraft = comment => {
        setInitialComment(comment)
        if (!saveCommentDraft(draftContext, { ...readCommentDraft(draftContext), comment })) {
            setSendError(translate('Could not save on this device. Keep this window open and try again.'))
        }
    }
    const [archivingEmailKeys, setArchivingEmailKeys] = useState([])
    const [archivedEmailKeys, setArchivedEmailKeys] = useState([])
    const [archivingAllEmails, setArchivingAllEmails] = useState(false)
    // AT-3309: opened with unread comments, load all of them (and the one before) instead of only the
    // newest five, so the thread can open at the first unread one. Decided once, at opening.
    const [commentsLimit] = useState(() =>
        getPopupCommentsLimit(COMMENT_POPUP_COMMENTS_LIMIT, readUnreadBoundary(chatNotifications).count)
    )
    const messages = useGetMessages(
        true,
        true,
        projectId,
        objectId,
        objectType === 'users' ? 'contacts' : objectType,
        commentsLimit
    )
    const pendingLineSend = useAssistantLinePendingSendForChat(projectId, objectId)

    const disableDoneButton = !!botOptionModalIsOpen || isSending

    const totalFollowed = chatNotifications ? chatNotifications.totalFollowed : 0
    const totalUnfollowed = chatNotifications ? chatNotifications.totalUnfollowed : 0
    const chatNotificationsAmount = totalFollowed || totalUnfollowed
    const shouldAutoFocusInput = useCommentPopupAutoFocus({
        mobile: mobileComposer,
        chatNotifications,
        openedFromUnreadComment,
    })

    // AT-3248: oldest first, newest right above the composer, like every chat. `useGetMessages`
    // already orders the thread the way the full chat shows it (queued sends last).
    const comments = messages
    const newEmailCommentIds = useNewEmailCommentIds(`${projectId}:${objectType}:${objectId}`, chatNotifications)
    const linkedEmails = getLinkedEmailsFromMessages(comments, { projectId, chatId: objectId })
    const unarchivedLinkedEmails = linkedEmails.filter(email => !archivedEmailKeys.includes(email.key))
    const canArchiveLinkedEmails = SharedHelper.accessGranted(loggedUser, projectId)
    const column = useContext(StatusColumnSlotsContext)
    const archiveInColumn = !!column?.nodes?.[SHEET_COLUMN_ARCHIVE]
    const allArchived = unarchivedLinkedEmails.length === 0
    const archiving = archivingEmailKeys.length > 0 || archivingAllEmails
    const archiveLabel = translate(allArchived ? 'Archived' : 'Archive all emails')
    const hasNewAssistantMessage = hasNewVisibleAssistantMessage(
        comments,
        assistantMessageIdsAtWaitStartRef.current,
        getAssistant
    )
    const hasActiveAssistantMessage = hasLoadingAssistantMessage(
        comments,
        creatorId => creatorId === assistantId || !!getAssistant(creatorId),
        message =>
            message.assistantRun?.kind === 'chat' &&
            resolveEffectiveMessageLoading(message, getTimestampInMilliseconds(message.lastChangeDate))
    )
    const lineReplyIsVisible = hasAssistantReplyToPendingSend(
        comments,
        pendingLineSend,
        creatorId => !!getAssistant(creatorId)
    )
    const showBotPlaceholder =
        !hasActiveAssistantMessage &&
        ((waitingForBotAnswer && !hasNewAssistantMessage) || (!!pendingLineSend && !lineReplyIsVisible))
    const assistantResponseIsLoading = showBotPlaceholder || hasActiveAssistantMessage

    // AT-3248: the thread is anchored at its bottom with the full chat's own rule (AT-2439): it opens
    // on the newest comment, follows a streaming answer while the reader stays there, and leaves a
    // reader who scrolled up where they are.
    // AT-3309: opened with unread comments, it opens at the first of them instead, below the
    // "Unread messages" divider, and stays there while comments load and the read state clears.
    const newestComment = comments[comments.length - 1]
    const unreadDividerRef = useRef(null)
    const { firstUnreadId, pending: firstUnreadPending } = useOpeningUnreadBoundary(
        `${projectId}:${objectType}:${objectId}`,
        chatNotifications,
        messages
    )
    const {
        handleScrollPosition,
        handleContentSizeChange,
        handleViewportLayout,
        pinToBottom,
        jumpToLatest,
        hasNewMessagesBelow,
        awayFromEnd,
        getScrollNode,
    } = useChatAutoScroll({
        scrollViewRef: commentsScrollRef,
        newestMessageSignal: `${newestComment?.id || ''}:${newestComment?.commentText?.length || 0}:${
            showBotPlaceholder ? 'waiting' : ''
        }`,
        unreadAnchor: { id: firstUnreadId, pending: firstUnreadPending, ref: unreadDividerRef },
    })
    const [threadContentHeight, setThreadContentHeight] = useState(0)
    const onThreadContentSizeChange = (contentWidth, contentHeight) => {
        setThreadContentHeight(contentHeight)
        handleContentSizeChange(contentWidth, contentHeight)
    }
    const handleCommentsScroll = ({ nativeEvent }) => {
        handleScrollPosition({
            scrollY: nativeEvent.contentOffset.y,
            contentHeight: nativeEvent.contentSize.height,
            viewportHeight: nativeEvent.layoutMeasurement.height,
        })
    }

    const toggleShowFileSelector = () => {
        if (showFileSelector || !checkIsLimitedByTraffic(projectId)) {
            const newValue = !showFileSelector
            setShowFileSelector(newValue)
            if (newValue) {
                editorOpsRef.current = []
            }
        } else {
            closeModal()
        }
    }

    const archiveLinkedEmails = emails => {
        const pendingEmails = emails.filter(
            email => !archivedEmailKeys.includes(email.key) && !archivingEmailKeys.includes(email.key)
        )
        if (pendingEmails.length === 0) return

        const pendingKeys = pendingEmails.map(email => email.key)
        setArchivingEmailKeys(current => [...new Set([...current, ...pendingKeys])])
        // Optimistic, like the chat list and the thread (AT-2424): the press has already cleared
        // the comment's unread state, so the button says "Archived" from the same frame and only
        // comes back if the mailbox refuses.
        setArchivedEmailKeys(current => [...new Set([...current, ...pendingKeys])])
        archiveAndMarkReadLinkedEmails(pendingEmails)
            .catch(error => {
                // The action put the unread state back; the button has to come back with it.
                if (modalMountedRef.current) {
                    setArchivedEmailKeys(current => current.filter(key => !pendingKeys.includes(key)))
                }
                console.error('Failed to archive linked email from comment popup', error)
                alert(`${translate("Email couldn't be archived")}: ${error.message}`)
            })
            .finally(() => {
                if (modalMountedRef.current) {
                    setArchivingEmailKeys(current => current.filter(key => !pendingKeys.includes(key)))
                }
            })
    }

    const archiveAllLinkedEmails = () => {
        if (archivingAllEmails) return
        setArchivingAllEmails(true)
        closeModal()

        const chatType = objectType === 'users' ? 'contacts' : objectType
        getChatCommentsWithLinkedEmails(projectId, chatType, objectId)
            .then(allLinkedEmailComments =>
                archiveAndMarkReadLinkedEmails(
                    getLinkedEmailsFromMessages(allLinkedEmailComments, { projectId, chatId: objectId })
                )
            )
            .catch(error => {
                console.error('Failed to archive linked emails from comment popup', error)
                alert(`${translate("Emails couldn't be archived")}: ${error.message}`)
            })
    }

    useEffect(() => {
        modalMountedRef.current = true
        return () => {
            modalMountedRef.current = false
        }
    }, [])

    useEffect(() => {
        // Diagnostics only — and the Firestore read below exists solely to fill in the log, so the
        // whole effect stands down in production rather than just the console call.
        if (__DEV__ && messages.loaded && comments.length === 0) {
            getParentObjectData(projectId, objectId, objectType)
                .then(data => {
                    const commentsData = data?.object?.commentsData || null
                    console.warn('[TaskComments] Comment popup loaded with no visible comments', {
                        projectId,
                        objectId,
                        objectType,
                        hasChatNotifications: chatNotificationsAmount > 0,
                        hasPreviewMetadata: !!commentsData,
                        previewCommentsAmount: commentsData?.amount || 0,
                    })
                })
                .catch(error => {
                    console.warn('[TaskComments] Could not load comment parent object', {
                        projectId,
                        objectId,
                        objectType,
                        error,
                    })
                })
        }
    }, [messages.loaded, comments.length, projectId, objectId, objectType, chatNotificationsAmount])

    useEffect(() => {
        setAssistantId(externalAssistantId)
    }, [externalAssistantId])

    useEffect(() => {
        getParentObjectData(projectId, objectId, objectType)
            .then(data => {
                if (data && data.object) {
                    const threadEnabled = data.object.isAssistantEnabled === true
                    setIsThreadAssistantEnabled(threadEnabled)
                    dispatch(setAssistantEnabled(threadEnabled))
                } else {
                    setIsThreadAssistantEnabled(false)
                    dispatch(setAssistantEnabled(false))
                }
            })
            .catch(error => {
                console.warn('[TaskComments] Could not load assistant state for parent object', {
                    projectId,
                    objectId,
                    objectType,
                    error,
                })
                setIsThreadAssistantEnabled(false)
                dispatch(setAssistantEnabled(false))
            })
        return () => {
            dispatch(setAssistantEnabled(false))
        }
    }, [projectId, objectId, objectType])

    const updateObjectState = updatedObj => {
        if (updatedObj && updatedObj.isAssistantEnabled !== undefined) {
            setIsThreadAssistantEnabled(updatedObj.isAssistantEnabled === true)
        }
    }

    const done = async ({ comment, mentions, privacy, hasKarma }) => {
        if (sendingRef.current) return
        const shouldTriggerAssistant = isThreadAssistantEnabled === true
        if (shouldTriggerAssistant && !(gold > 0)) {
            setShowRunOutGoalModal(true)
            dispatch(setAssistantEnabled(false))
            return
        }
        sendingRef.current = true
        setIsSending(true)
        setSendError('')
        try {
            if (!saveCommentDraft(draftContext, { comment, mentions, privacy, hasKarma })) {
                throw new Error(translate('Could not save on this device. Keep this window open and try again.'))
            }
            if (shouldTriggerAssistant) {
                assistantMessageIdsAtWaitStartRef.current = snapshotAssistantMessageIds(comments, getAssistant)
                setWaitingForBotAnswer(true)
            }
            // Sending is "show me what happens next", wherever the reader was (as in ChatBoard).
            pinToBottom({ animated: true })
            const text = inTaskModal ? comment : await updateNewAttachmentsData(projectId, comment)
            await processDone(text.trim(), mentions, privacy, hasKarma, shouldTriggerAssistant)
            clearCommentDraft(draftContext, comment)
            if (modalMountedRef.current) {
                editor?.setText('')
                editor?.setSelection(0)
                setInitialComment('')
                releaseCompactComposer()
                if (!inNotesEditor && !shouldTriggerAssistant) closeModal()
            }
        } catch (error) {
            if (modalMountedRef.current) {
                setWaitingForBotAnswer(false)
                setSendError(error.message || translate('Comment could not be sent. Your text is still here.'))
            }
            console.error('[RichCommentModal] Could not send comment', error)
        } finally {
            sendingRef.current = false
            if (modalMountedRef.current) setIsSending(false)
        }
    }

    const addAttachmentTag = (text, uri) => {
        insertAttachmentInsideEditor(inputCursorIndex, editor, text, uri)
        const ops = editor.getContents().ops
        editorOpsRef.current = ops
        setInputCursorIndex(inputCursorIndex + 3)
    }

    useEffect(() => {
        if (waitingForBotAnswer && hasNewAssistantMessage) setWaitingForBotAnswer(false)
    }, [waitingForBotAnswer, hasNewAssistantMessage])

    useEffect(() => {
        if (!isThreadAssistantEnabled) {
            setWaitingForBotAnswer(false)
        }
    }, [isThreadAssistantEnabled])

    useEffect(
        () =>
            subscribeBotSpinnerWaitEnd((endedProjectId, endedObjectId) => {
                if (endedProjectId === projectId && endedObjectId === objectId) setWaitingForBotAnswer(false)
            }),
        [projectId, objectId]
    )

    useEffect(() => {
        if (!waitingForBotAnswer) return undefined
        const timeout = setTimeout(() => setWaitingForBotAnswer(false), ASSISTANT_LOADING_TIMEOUT_MS)
        return () => clearTimeout(timeout)
    }, [waitingForBotAnswer])

    useEffect(() => {
        if (commentsLengthRef) {
            commentsLengthRef.current = messages.length
        }
    }, [messages])

    useEffect(() => {
        // On mobile the input is focused by CustomTextInput3's own mount-time
        // `autoFocus` (passed to EditForm below), which runs inside the tap that
        // opened the pop-up — being inside that gesture is precisely what lets the
        // browser raise the software keyboard (AT-2269). This is the same path
        // `TaskInput` has always used to open the keyboard when a task line turns
        // into an editor, so nothing new is being relied on.
        //
        // The delayed re-focus below is therefore skipped on mobile. It could not
        // open the keyboard even if it wanted to — a second later it is long
        // outside the gesture — while it can very easily re-open one the user just
        // dismissed to read the comments underneath. It also focuses the notes
        // document editor via `exportRef`, whose scroll-into-view is deliberately
        // unconfined (AT-2220), which on a phone would drag the page around.
        const focusAction = resolveCommentPopupFocusAction({
            inSuggested,
            shouldAutoFocus: shouldAutoFocusInput,
            mobile: mobileComposer,
        })

        if (focusAction === COMMENT_POPUP_FOCUS_BLUR) {
            exportRef?.getEditor()?.blur()
            editForm?.current?.blur()
            Keyboard.dismiss()
            return
        }

        if (focusAction !== COMMENT_POPUP_FOCUS_DELAYED) return

        const focusTimeout = setTimeout(() => {
            exportRef?.getEditor()?.focus()
            editForm?.current?.focus()
        }, 1000)
        return () => clearTimeout(focusTimeout)
    }, [inSuggested, shouldAutoFocusInput, mobileComposer])

    useEffect(() => {
        storeModal(COMMENT_MODAL_ID)

        return () => {
            removeModal(COMMENT_MODAL_ID)
        }
    }, [])

    useEffect(() => {
        if (!showFileSelector) {
            dispatch(setActiveChatData(projectId, objectId, objectType))
            return () => {
                dispatch(setActiveChatData('', '', ''))
            }
        }
    }, [showFileSelector])

    useMarkObjectUpdatesRead(projectId, objectId, { inPopup: true })

    useEffect(() => {
        if (chatNotificationsAmount > 0) {
            markChatMessagesAsRead(projectId, objectId)
        }
    }, [chatNotificationsAmount])

    const processShowMore = () => {
        if (selectedTab === DV_TAB_NOTE_EDITOR) {
            closeModal(true)
            navigateToComments()
        } else {
            navigateToComments()
        }
    }

    const navigateToComments = () => {
        const path = getDvChatTabLink(projectId, objectId, objectType === 'topics' ? 'chats' : objectType)

        setTimeout(() => closeModal(), 50)
        if (onOpenChat) onOpenChat(path)
        else URLTrigger.processUrl(NavigationService, path)
    }

    // A link inside a comment (AT-3212: the follow-up reminder) navigates itself; the popover
    // closes right after, like "Open chat" above.
    const closeAfterNavigation = () => {
        setTimeout(() => closeModal(), 50)
    }

    // AT-3020 — only the assistant line's Last comment popover passes this: it leads from the one
    // thread it shows to the whole Chats list, like the "All chats" link above that card.
    const openAllChats = () => {
        setTimeout(() => closeModal(), 50)
        onOpenAllChats()
    }

    const nestedPopupIsOpen =
        botOptionModalIsOpen ||
        botWarningModalIsOpen ||
        mentionModalIsOpen ||
        recordScreenModalIsOpen ||
        recordVideoModalIsOpen ||
        runOutOfGoldModalIsOpen ||
        isQuillTagEditorOpen ||
        showRunOutGoalModal

    return showNotificationAboutTheBotBehavior ? null : (
        <RichCommentDismissSurface
            disabled={!!nestedPopupIsOpen}
            onDismiss={closeModal}
            style={inSheet && !showFileSelector && localStyles.sheetSurface}
        >
            {showFileSelector ? (
                <AttachmentsSelectorModal
                    closeModal={toggleShowFileSelector}
                    addAttachmentTag={addAttachmentTag}
                    projectId={projectId}
                />
            ) : (
                // AT-3248: laid out like every chat. The object header stays on top, the thread scrolls
                // on its own (oldest first) and the composer with the footer links stays at the bottom.
                <View
                    testID="comment-popup"
                    style={[
                        localStyles.container,
                        inSheet
                            ? localStyles.containerInSheet
                            : applyPopoverWidthV2(isMiddleScreen, smallScreenNavigation, width),
                        // In a sheet the card takes all of its height, so the thread has the room
                        // and the composer does not move as comments load or the composer grows.
                        inSheet && sheetContentMaxHeight
                            ? { height: sheetContentMaxHeight, maxHeight: sheetContentMaxHeight }
                            : { maxHeight: getSafeAreaModalMaxHeight(height, 64) },
                    ]}
                >
                    <View
                        testID="comment-popup-header"
                        style={[
                            localStyles.header,
                            inSheet && localStyles.headerInSheet,
                            tightSheet && localStyles.tightHeader,
                        ]}
                    >
                        {customHeader}
                        <CommentPopupObjectHeader
                            compact={inSheet}
                            inline={inlineHeader}
                            projectId={projectId}
                            objectType={objectType}
                            objectId={objectId}
                            objectName={objectName}
                            initialObject={initialObject}
                            onOpen={processShowMore}
                            onWorkflowTransitionSuccess={closeModal}
                        />

                        {canArchiveLinkedEmails &&
                            linkedEmails.length > 0 &&
                            (archiveInColumn ? (
                                <StatusColumnSlot slot={SHEET_COLUMN_ARCHIVE}>
                                    {size => (
                                        <StatusColumnIconButton
                                            icon={allArchived ? 'check' : 'archive'}
                                            size={size}
                                            onPress={archiveAllLinkedEmails}
                                            disabled={allArchived || archiving}
                                            testID="comment-popup-archive-all"
                                            accessibilityLabel={archiveLabel}
                                        />
                                    )}
                                </StatusColumnSlot>
                            ) : (
                                <View style={localStyles.emailActionsBar}>
                                    <TouchableOpacity
                                        style={localStyles.emailActionButton}
                                        onPress={archiveAllLinkedEmails}
                                        disabled={allArchived || archiving}
                                        accessibilityLabel={archiveLabel}
                                    >
                                        {archiving ? (
                                            <ActivityIndicator size="small" color={colors.UtilityBlue125} />
                                        ) : (
                                            <Icon
                                                name={allArchived ? 'check' : 'archive'}
                                                size={14}
                                                color={colors.UtilityBlue125}
                                            />
                                        )}
                                        <Text style={localStyles.emailActionText}>{archiveLabel}</Text>
                                    </TouchableOpacity>
                                </View>
                            ))}
                    </View>

                    <CustomScrollView
                        ref={commentsScrollRef}
                        nativeID="comment-popup-thread"
                        containerStyle={[
                            localStyles.thread,
                            inSheet && sheetContentMaxHeight && localStyles.threadInSheet,
                            tightSheet
                                ? localStyles.tightThread
                                : { minHeight: Math.min(COMMENT_LIST_MIN_HEIGHT, threadContentHeight) },
                        ]}
                        showsVerticalScrollIndicator={false}
                        showIndicator={shouldShowAssistantScrollIndicator(
                            smallScreenNavigation,
                            assistantResponseIsLoading
                        )}
                        onScroll={handleCommentsScroll}
                        onContentSizeChange={onThreadContentSizeChange}
                        scrollOnLayout={handleViewportLayout}
                        fixedChildren={
                            awayFromEnd || hasNewMessagesBelow ? (
                                <JumpToLatestButton
                                    inPopup
                                    onPress={jumpToLatest}
                                    hasNewMessages={hasNewMessagesBelow}
                                    getScrollNode={getScrollNode}
                                />
                            ) : null
                        }
                    >
                        {comments && comments.length > 0 && (
                            <CommentsList
                                projectId={projectId}
                                objectType={objectType}
                                objectId={objectId}
                                comments={comments}
                                newEmailCommentIds={newEmailCommentIds}
                                canArchiveLinkedEmails={canArchiveLinkedEmails}
                                archivingAllEmails={archivingAllEmails}
                                archivingEmailKeys={archivingEmailKeys}
                                archivedEmailKeys={archivedEmailKeys}
                                onArchiveLinkedEmail={archiveLinkedEmails}
                                onNavigateAway={closeAfterNavigation}
                                firstUnreadId={firstUnreadId}
                                unreadDividerRef={unreadDividerRef}
                            />
                        )}
                        {messages.loaded && comments.length === 0 && !showBotPlaceholder && (
                            <View style={localStyles.emptyState}>
                                <Text style={[localStyles.emptyStateTitle, { color: '#FFFFFF' }]}>
                                    {translate('No comments yet')}
                                </Text>
                                <Text style={[localStyles.emptyStateText, { color: colors.UtilityBlue125 }]}>
                                    {translate('There are no visible comments to show right now.')}
                                </Text>
                            </View>
                        )}
                        {showBotPlaceholder && (
                            <View style={comments.length > 0 && localStyles.botPlaceholder}>
                                <BotMessagePlaceholder projectId={projectId} assistantId={assistantId} />
                            </View>
                        )}
                    </CustomScrollView>

                    <View
                        testID="comment-popup-composer"
                        ref={setComposerBoxNode}
                        dataSet={{ compact: composerCollapsed ? 'true' : 'false' }}
                        style={[localStyles.composer, inSheet && localStyles.composerInSheet]}
                    >
                        {!!sendError && (
                            <Text accessibilityRole="alert" style={{ color: '#ffffff', marginBottom: 8 }}>
                                {sendError}
                            </Text>
                        )}
                        <DeferredCommentComposer
                            defer={!mobileComposer}
                            resetKey={`${projectId}:${objectType}:${objectId}`}
                        >
                            <AttachmentDropZone
                                testID="modal-chat-image-drop-zone"
                                disabled={loggedUser.isAnonymous}
                                editor={editor}
                                inputCursorIndex={inputCursorIndex}
                                projectId={projectId}
                                setInputCursorIndex={setInputCursorIndex}
                            >
                                <EditForm
                                    ref={editForm}
                                    projectId={projectId}
                                    onSuccess={done}
                                    currentComment={initialComment}
                                    currentMentions={readCommentDraft(draftContext)?.mentions || currentMentions}
                                    currentPrivacy={readCommentDraft(draftContext)?.privacy ?? currentPrivacy}
                                    currentKarma={readCommentDraft(draftContext)?.hasKarma ?? currentKarma}
                                    toggleShowFileSelector={toggleShowFileSelector}
                                    setEditor={setEditor}
                                    editor={editor}
                                    setInputCursorIndex={setInputCursorIndex}
                                    initialCursorIndex={inputCursorIndex}
                                    initialDeltaOps={editorOpsRef.current.length > 0 ? editorOpsRef.current : null}
                                    setInitialComment={persistDraft}
                                    isSubmitting={isSending}
                                    loggedUserId={loggedUser.uid}
                                    userGettingKarmaId={userGettingKarmaId}
                                    objectType={objectType}
                                    userIsAnonymous={loggedUser.isAnonymous}
                                    showBotButton={showBotButton}
                                    setShowRunOutGoalModal={setShowRunOutGoalModal}
                                    showRunOutGoalModal={showRunOutGoalModal}
                                    objectId={objectId}
                                    characterLimit={CHAT_INPUT_LIMIT_IN_CHARACTERS}
                                    disableDoneButton={disableDoneButton}
                                    assistantId={assistantId}
                                    setAssistantId={setAssistantId}
                                    chatAssistantData={{
                                        objectId,
                                        objectAssistantId: assistantId,
                                        objectType: objectType,
                                    }}
                                    isAssistantEnabled={isThreadAssistantEnabled}
                                    updateObjectState={updateObjectState}
                                    autoFocus={shouldAutoFocusInput}
                                    compact={composerCollapsed}
                                    inlineTools={inlineComposer}
                                    narrowTools={inlineComposer && width < 600}
                                />
                            </AttachmentDropZone>
                        </DeferredCommentComposer>
                        {!inSheet && (
                            <CommentPopupFooter
                                onOpenChat={processShowMore}
                                onOpenAllChats={onOpenAllChats ? openAllChats : null}
                            />
                        )}
                    </View>

                    <CloseButton
                        closeModal={closeModal}
                        comments={comments}
                        openChat={processShowMore}
                        // On the project line (CommentPopupProjectLine): the card's top padding.
                        top={inlineHeader ? 6 : inSheet ? 0 : CONTAINER_PADDING}
                        right={inSheet ? 8 : CONTAINER_PADDING}
                    />
                </View>
            )}
        </RichCommentDismissSurface>
    )
}

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'column',
        padding: CONTAINER_PADDING,
        borderRadius: 4,
        backgroundColor: colors.Secondary400,
        boxShadow: themed.PopupShadow,
        elevation: 3,
        height: 'auto',
        maxWidth: 305,
        minWidth: 305,
        // Only a safety valve: the thread is the scroller. When the header and the composer alone
        // leave the thread less than COMMENT_LIST_MIN_HEIGHT, the whole card scrolls as before.
        overflowY: 'auto',
    },
    // BottomSheet already paints the background and accounts for side insets and edge gaps.
    sheetSurface: { alignSelf: 'stretch' },
    containerInSheet: {
        minWidth: 0,
        maxWidth: '100%',
        width: '100%',
        paddingTop: 0,
        paddingHorizontal: 8,
        paddingBottom: 6,
        borderRadius: 0,
        boxShadow: 'none',
        elevation: 0,
    },
    // With a keyboard, reserve the composer first. A long header or an expanded workflow
    // can scroll independently instead of pushing the send button out of the sheet.
    tightHeader: {
        flexShrink: 1,
        minHeight: 28,
        overflowX: 'hidden',
        overflowY: 'auto',
    },
    tightThread: {
        height: 0,
        minHeight: 40,
    },
    header: {
        flexShrink: 0,
    },
    // The task row breaks out 16px per side for the desktop card, but a sheet pads only 8px. Clip it
    // at the card's edge, otherwise the whole sheet can be dragged 8px sideways.
    headerInSheet: {
        marginHorizontal: -8,
        paddingHorizontal: 8,
        overflowX: 'clip',
    },
    // Takes the height its comments need and gives it up first when the card hits its maxHeight
    // (grow/shrink only: `flex-basis` stays `auto`, see web-bundler/index.html).
    thread: {
        flexGrow: 0,
        flexShrink: 1,
    },
    threadInSheet: {
        flexGrow: 1,
    },
    composer: {
        flexShrink: 0,
        marginTop: 16,
    },
    composerInSheet: {
        marginTop: 8,
    },
    botPlaceholder: {
        marginTop: 8,
    },
    emptyState: {
        borderRadius: 8,
        backgroundColor: colors.Secondary250,
        paddingHorizontal: 12,
        paddingVertical: 12,
        borderWidth: 1,
        borderColor: colors.Primary350,
    },
    emptyStateTitle: {
        ...styles.subtitle1,
        color: '#FFFFFF',
        marginBottom: 4,
    },
    emptyStateText: {
        ...styles.caption1,
        color: colors.Text04,
    },
    emailActionsBar: {
        alignItems: 'flex-end',
        marginBottom: 8,
    },
    emailActionButton: {
        minHeight: 28,
        paddingHorizontal: 8,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: colors.Primary350,
        flexDirection: 'row',
        alignItems: 'center',
    },
    emailActionText: {
        ...styles.caption2,
        color: colors.UtilityBlue125,
        marginLeft: 6,
    },
})
