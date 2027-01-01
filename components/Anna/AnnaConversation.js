import React, {
    forwardRef,
    useCallback,
    useEffect,
    useImperativeHandle,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react'
import { useSelector } from 'react-redux'
import useGetMessages from '../../hooks/Chats/useGetMessages'
import { getAssistantFromState } from '../AdminPanel/Assistants/assistantStateLookup'
import AnnaMessageBody from './AnnaMessageBody'
import { getAnnaReplyPath } from './annaReplyTarget'
import { ChatUiReplyContext } from '../ChatsView/ChatDV/EditorView/ChatUi/chatUiReply'
import { getAnnaWorkspaceContext } from '../../utils/annaWorkspaceContext'
import { getTimestampInMilliseconds } from '../ChatsView/Utils/ChatHelper'
import {
    resolveEffectiveMessageLoading,
    showsAssistantLiveActivity,
} from '../ChatsView/ChatDV/EditorView/messageLoadingState'
import { translate } from '../../i18n/TranslationService'
import useAnnaMessageReadState from './useAnnaMessageReadState'
import useAnnaContextNotices from './useAnnaContextNotices'
import useAnnaProjectSwitchNotices from './useAnnaProjectSwitchNotices'
import useAnnaActivityNotices, { useAnnaUnreadActivityIds } from './useAnnaActivityNotices'
import useAnnaMessageSends from './useAnnaMessageSends'
import { getAssistantReplies, replyConfirmsProcessing } from './annaSubmissionReconciliation'
import { getAnnaWorkspaceWorkState } from './annaWorkspaceWorkState'
import { getUserPresentationData } from '../ContactsView/Utils/ContactsHelper'
import Icon from '../Icon'
import { AnnaMessagesSkeleton } from './AnnaConversationSkeleton'
import AnnaCallAudioControls, { AnnaCallActions } from './AnnaCallAudioControls'
import VoiceCallConnecting from '../UIComponents/VoiceCallConnecting'
import RambleButton, { RAMBLE_PHASE_IDLE } from '../UIControls/RambleButton'
import { resolveComposerMicSlot } from '../UIControls/composerMicSlot'
import { colors } from '../styles/global'
import AddFeedAttachButton from '../Feeds/AddFeed/AddFeedAttachButton'
import AssistantTaskSearchButtonWrapper from '../MyDayView/AssistantLine/AssistantOptions/Search/AssistantTaskSearchButtonWrapper'
import { isDictationSupported } from '../../hooks/useRambleRecorder'
import { LIVE_GOLD_PER_MINUTE, LIVE_INITIALIZATION_SECONDS } from '../../functions/WhatsApp/assistantLivePricing'
import { isBrowserOffline } from '../../utils/connectionState'
import AnnaChatComposer from './AnnaChatComposer'
import AnnaGoldNotice, { ANNA_GOLD_REQUIRED } from './AnnaGoldNotice'
import useAnnaDraft from './useAnnaDraft'
import AnnaMessageAuthor from './AnnaMessageAuthor'
import AnnaTimestamp from './AnnaTimestamp'
import { annaMessageCache } from './annaMessageCache'
import { getAnnaMessageClassName, getAnnaProjectTint, isAnnaMessageWorking } from './annaMessageBubble'
import { useForeignMessageProject } from '../ChatsView/ChatDV/EditorView/messageProject'
import { AnnaActivityGroup } from './AnnaActivityNotice'
import { isEnterActivation } from './annaKeyboard'
import AnnaActivityMarkReadButton from './AnnaActivityMarkReadButton'
import { markAnnaActivityRead } from './annaActivityReadState'
import useAnnaUnreadFilter, { getAnnaMessageKey } from './useAnnaUnreadFilter'
import { hasAnnaActivityReadTargets } from './annaActivityReadTargets'
import { groupAnnaTimeline } from './annaActivityGroups'
import { getAnnaThreadKey, placeAnnaActivity } from './annaActivityPlacement'
import AssistantProgress from '../ChatsView/ChatDV/EditorView/AssistantProgress'
import useAnnaChatScroll from './useAnnaChatScroll'
import { createScrollThrough } from '../ChatsView/Utils/chatEnd'
import useAnnaFileDrop from './useAnnaFileDrop'
import { isAnnaProjectSelectable } from './annaProjectSelection'
import { scopeAnnaThreads } from './annaThreadScope'
import { generateTaskFromPreConfig } from '../../utils/assistantHelper'
import { ANNA_TEMPLATE_ROUTE_CHAT, getAnnaTemplateMessageText, getAnnaTemplateRoute } from './annaTemplateRouting'
import ComposerModelButton from '../ChatsView/ChatDV/EditorView/BotOption/ComposerModelButton'
import { useThreadAssistantModel } from '../ChatsView/ChatDV/EditorView/BotOption/threadAssistantModelState'

// How long a message asked for from outside (annaHomeBridge.js) waits for its chat before it is dropped.
const COMPOSE_REQUEST_WAIT_MS = 30000

const MESSAGES_PER_PAGE = 50
// AT-3119: a loading day is smaller than the whole chat's first load (AnnaConversationSkeleton).
const THREAD_SKELETON_ROWS = [
    { own: false, lines: [88, 62] },
    { own: true, lines: [58] },
]
// AT-3032: below this composer width the Templates button drops its label (icon only, same
// accessible name), so +, Templates, mic, call and send stay on one row on the narrowest phones.
export const ANNA_TEMPLATES_COMPACT_WIDTH = 360
// The Templates list (up to 520px) is wider than the chat pane, so it opens upwards over the
// window rather than inside the pane; without a viewport it would be pushed into the workspace
// pane (window.__alldoneWorkspaceViewport). Phones get the usual bottom sheet.
const ANNA_TEMPLATES_POSITION = ['top', 'bottom', 'right', 'left']
const getTemplatesViewport = () => ({
    top: 0,
    left: 0,
    right: window.innerWidth,
    bottom: window.innerHeight,
    width: window.innerWidth,
    height: window.innerHeight,
    active: true,
})

const getMessageCreator = (message, user, assistant) => {
    if (message.creatorId === user.uid && !message.fromAssistant) return user
    const creator = getUserPresentationData(message.creatorId)
    if (!creator?.isUnknownUser || !message.fromAssistant) return creator
    const selectedCreator = assistant?.uid && message.creatorId === assistant.uid ? assistant : null
    return {
        displayName: selectedCreator?.displayName || translate('Assistant'),
        photoURL: selectedCreator?.photoURL50,
        isAssistant: true,
    }
}

const AnnaConversation = forwardRef(function AnnaConversation(
    {
        conversation,
        assistant,
        user,
        call,
        onExpand,
        onSendingChange,
        onWorkStateChange,
        threads,
        resolveConversation,
        loadEarlier,
        hasEarlier = false,
        offline = false,
        visible = true,
        active = true,
        resumeRequest,
        onResumeHandled,
        composeRequest,
        onComposeRequestHandled,
        onBeforeSend,
        pageContext,
        // AT-2903: true while the selected project's chat is still being resolved.
        switching = false,
        // AT-3036: the project being opened, for the loading state shown meanwhile.
        switchingProjectName = '',
        // AT-2914: the latest project chosen in the switcher ({ id, projectId, name, created }).
        projectSwitch = null,
        // AT-3036: other projects' threads, offered as jumps; `onOpenProject(projectId)` switches there.
        otherThreads = [],
        onOpenProject,
        // AT-3036: called with the project id once a project switch has ended and the new chat's
        // messages are on screen (right before the snap to the bottom).
        onSwitchSettled,
        // AT-3079: false hides the navigation dividers ("Switched to project: …", "Looking at: …").
        // AnnaShell shows them only in Both, never in Anna only. The hooks below keep recording
        // either way, so the dividers come back with their original times when Both returns.
        showNavigationNotices = true,
        // Assistant switcher rendered in the composer toolbar directly left of "+".
        assistantPicker = null,
    },
    ref
) {
    // AT-2914: one indicator of the view open right now, always at the end of the chat.
    const trackedViewNotice = useAnnaContextNotices(user.uid, conversation, pageContext)
    const trackedProjectNotices = useAnnaProjectSwitchNotices(user.uid, conversation, projectSwitch)
    const viewNotice = showNavigationNotices ? trackedViewNotice : null
    const projectNotices = showNavigationNotices ? trackedProjectNotices : []
    const activityNotices = useAnnaActivityNotices(user.uid, conversation, active)
    const unreadActivityIds = useAnnaUnreadActivityIds()
    // AT-3442: unread messages shown here although their day is not on screen; they stay once read.
    const carriedActivityIds = useRef(new Set())
    const assistantName = assistant?.displayName?.trim() || translate('Assistant')
    // The draft belongs to the continuous conversation, including across midnight.
    const {
        initialText,
        draft: draftRef,
        hasText,
        change: changeDraft,
    } = useAnnaDraft({
        userId: user.uid,
        projectId: user.defaultProjectId || conversation.projectId,
        objectType: 'anna',
        objectId: 'conversation',
    })
    const [error, setError] = useState('')
    // AT-3211: the Gold notice goes away by itself once Gold has arrived (bought on the Premium page
    // it links to, or earned), instead of telling the user to get what they already have.
    useEffect(() => {
        if (user.gold > 0) setError(current => (current === ANNA_GOLD_REQUIRED ? '' : current))
    }, [user.gold])
    const {
        messages: localMessages,
        sending,
        submit,
        submitTask,
        retry,
        acknowledge,
        sendNow,
        remove: removeQueued,
    } = useAnnaMessageSends({
        userId: user.uid,
        conversation,
        resolveConversation,
        onBeforeSend,
        onSendingChange,
    })
    const [newMessages, setNewMessages] = useState(false)
    const scroll = useRef(null)
    const content = useRef(null)
    const chatScroll = useAnnaChatScroll(scroll, content, visible)
    const { follow, update: updateScroll, stop: stopFollowing } = chatScroll
    const scrollAnchor = useRef(null)
    const composer = useRef(null)
    const composerForm = useRef(null)
    const [compactTemplates, setCompactTemplates] = useState(false)
    // AT-3162: the model button pins the chat on screen, exactly like the model choice in the
    // comment popup (AT-2502): the same field on the same chat document, which the server reads when
    // it answers a message here. Nothing chosen leaves the assistant's own model in place.
    const {
        model: threadModel,
        isSupported: canPinThreadModel,
        updateModel: pinThreadModel,
    } = useThreadAssistantModel(conversation.projectId, conversation.id, 'topics')
    // AT-3082: a template that runs as its own task tells this chat that it started and, with Anna's
    // summary, when it has its result (preConfigOriginNotice on the server). Since AT-3153 the chat
    // starts templates itself (`runTemplate` below, which names the chat its message landed in); this
    // origin is only the modal's fallback.
    const templateOrigin = useMemo(
        () =>
            conversation?.projectId && conversation?.id
                ? { projectId: conversation.projectId, objectType: 'topics', objectId: conversation.id }
                : null,
        [conversation?.projectId, conversation?.id]
    )
    const hasAssistantPicker = Boolean(assistantPicker)
    useLayoutEffect(() => {
        const form = composerForm.current
        if (!form) return
        const compactWidth = hasAssistantPicker ? 460 : ANNA_TEMPLATES_COMPACT_WIDTH
        const measure = () => {
            const width = form.getBoundingClientRect().width
            if (width > 0) setCompactTemplates(width < compactWidth)
        }
        measure()
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(measure)
        observer.observe(form)
        return () => observer.disconnect()
    }, [hasAssistantPicker])
    const [dictationPhase, setDictationPhase] = useState(RAMBLE_PHASE_IDLE)
    // AT-3025: the second mic, drawn in the send button's place while the draft is empty.
    const [sendSlotDictationPhase, setSendSlotDictationPhase] = useState(RAMBLE_PHASE_IDLE)
    const dictationBusy = dictationPhase !== RAMBLE_PHASE_IDLE || sendSlotDictationPhase !== RAMBLE_PHASE_IDLE
    const resumed = useRef(null)
    const mounted = useRef(true)
    // Set only when the latest transcript really reached the composer; consumed by the
    // hold-to-send below so a failed or empty take can never send the draft on its own.
    const dictationInserted = useRef(false)
    // AT-3346: whether the field had the focus before the latest transcript went in.
    const focusedBeforeDictation = useRef(false)
    const insertDictatedText = text => {
        dictationInserted.current = false
        const input = composer.current
        const transcript = text?.replace(/\r\n?/g, '\n').trim()
        if (!mounted.current || !input || !transcript) return
        focusedBeforeDictation.current = input.hasFocus()
        dictationInserted.current = input.insertDictation(transcript, visible) === true
    }
    // "Unread only" would hide what is sent or said next, so sending and calling end it. Through a ref:
    // the filter needs the threads on screen, which are resolved further down.
    const unreadFilterRef = useRef(null)
    const unreadRequest = composeRequest?.action === 'unread' ? composeRequest : null
    const showAllMessages = () => {
        unreadFilterRef.current?.showAll()
        // What the person sends must not be hidden by a filter that is still waiting to come on.
        if (unreadRequest) onComposeRequestHandled?.(unreadRequest.id)
    }
    const [preparingVoice, setPreparingVoice] = useState(false)
    const voiceRequest = useRef(0)
    const preparingVoiceRef = useRef(false)
    const voiceConnecting = preparingVoice || call.status === 'connecting'
    const voiceActive = preparingVoice || call.status !== 'idle'
    const placeholder = voiceActive
        ? translate('Voice call in progress')
        : translate('Talk or type to %{assistantName}…', { assistantName })
    const keepLatestVisible = useCallback(() => {
        updateScroll()
    }, [updateScroll])
    const seconds = Math.floor(call.voiceSeconds || 0)
    const voiceLabel = translate(
        voiceActive
            ? preparingVoice || call.status === 'connecting'
                ? 'Cancel call'
                : 'End call'
            : 'Talk with %{assistantName}',
        { assistantName }
    )
    const voiceHint = voiceActive
        ? voiceLabel
        : `${voiceLabel}. ${translate('Voice costs %{gold} Gold/min plus normal assistant usage', {
              gold: LIVE_GOLD_PER_MINUTE,
          })}. ${translate('Voice has a %{seconds}-second minimum; connected time includes silence', {
              seconds: LIVE_INITIALIZATION_SECONDS,
          })}`
    const [loadingEarlier, setLoadingEarlier] = useState(false)
    useEffect(() => {
        mounted.current = true
        return () => {
            mounted.current = false
            voiceRequest.current++
            if (preparingVoiceRef.current) call.endCall()
        }
    }, [])
    const toggleVoiceCall = async () => {
        if (dictationBusy) return
        if (preparingVoiceRef.current) {
            preparingVoiceRef.current = false
            voiceRequest.current++
            setPreparingVoice(false)
            call.endCall()
            return
        }
        if (call.status !== 'idle') return call.endCall()
        if (offline || isBrowserOffline()) return
        const request = ++voiceRequest.current
        preparingVoiceRef.current = true
        setPreparingVoice(true)
        setError('')
        showAllMessages()
        try {
            // Enter the provider synchronously in the click: audio activation
            // and the screen wake lease must precede thread/network awaits.
            await call.startCall({
                assistant,
                resolveTarget: async () => {
                    const thread = resolveConversation
                        ? await resolveConversation(conversation.projectId)
                        : conversation
                    if (!mounted.current || request !== voiceRequest.current) return null
                    if (!thread?.id)
                        throw new Error(translate('Your conversation could not be loaded. Please try again.'))
                    await onBeforeSend?.()
                    if (!mounted.current || request !== voiceRequest.current) return null
                    preparingVoiceRef.current = false
                    setPreparingVoice(false)
                    return {
                        assistant: { ...assistant, uid: thread.assistantId },
                        projectId: thread.projectId,
                        chatId: thread.id,
                    }
                },
                skipNavigationOnThreadCreate: true,
            })
        } catch (failure) {
            if (mounted.current && request === voiceRequest.current) setError(failure.message)
        } finally {
            if (mounted.current && request === voiceRequest.current) {
                preparingVoiceRef.current = false
                setPreparingVoice(false)
            }
        }
    }
    const messagesChanged = useCallback(
        options => {
            const element = scroll.current
            if (!element) return
            const anchor = scrollAnchor.current
            if (anchor?.element.isConnected) {
                element.scrollTop += anchor.element.getBoundingClientRect().top - anchor.top
                return
            }
            if (follow.current) updateScroll(options)
            else setNewMessages(true)
        },
        [updateScroll]
    )
    const preservePosition = () => {
        stopFollowing()
        const top = scroll.current?.getBoundingClientRect().top || 0
        const element = [...(scroll.current?.querySelectorAll('[data-anna-message-id]') || [])].find(
            node => node.getBoundingClientRect().bottom > top
        )
        scrollAnchor.current = element ? { element, top: element.getBoundingClientRect().top } : null
    }
    const earlier = async () => {
        if (loadingEarlier || offline || isBrowserOffline()) return
        preservePosition()
        setLoadingEarlier(true)
        try {
            await loadEarlier()
        } catch (failure) {
            setError(failure.message)
        } finally {
            setLoadingEarlier(false)
        }
    }

    const send = (event, continuation = null, { fromDictation = false } = {}) => {
        event?.preventDefault()
        const text = continuation?.text || draftRef.current.trim()
        // A hold-to-send arrives while the dictation phase is still 'processing' (the mic
        // finishes its own phase after handing over the transcript), so only it may pass.
        if (voiceActive || (dictationBusy && !fromDictation) || !text || offline || isBrowserOffline()) return
        // Wait for the selected project's chat, so a message never lands in the previous one.
        if (switching && !continuation) return
        if (!(user.gold > 0)) {
            setError(ANNA_GOLD_REQUIRED)
            return
        }
        setError('')
        showAllMessages()
        follow.current = true
        scrollAnchor.current = null
        submit(text, getAnnaWorkspaceContext() || { path: '/', title: assistantName }, continuation)
        if (!continuation) {
            // Clear synchronously as well as in React, so two submit events in
            // the same frame cannot send the same draft twice.
            changeDraft('')
            composer.current?.clear()
            // AT-3346: sending leaves the focus alone. A field that had it keeps it (and a phone's
            // open keyboard, see `keepComposerFocus`), one the user has left stays left. So no
            // `focus()` here, now or once the message is delivered: it would open a closed keyboard.
        }
    }
    // AT-3346: a press on Send must not take the focus from the field, which on a phone closes the
    // keyboard. Touch gets here too: the browser moves the focus on the mousedown it derives from a
    // tap. Cancelling it leaves the click alone.
    const keepComposerFocus = event => {
        if (composer.current?.hasFocus()) event.preventDefault()
    }
    // AT-3209: a chat card's answer is posted like a typed message, through the same queue
    // and with the same guards as `send`, but it leaves the draft alone. A refusal is thrown, so
    // the card says it next to the answer that did not go out. Read through a ref so the context
    // value stays the same across renders and a streaming answer does not re-render every card.
    // `checkOnly` runs the guards alone (the card asks before it records the answer); `id` is the
    // message id the server chose for the answer, so a retried post is the same message.
    const sendCardReplyRef = useRef(null)
    sendCardReplyRef.current = (text, { id, checkOnly } = {}) => {
        let refusal = ''
        if (offline || isBrowserOffline()) refusal = translate('chat_ui_offline')
        else if (voiceActive) refusal = translate('chat_ui_end_call')
        else if (switching) refusal = translate('Opening the chat…')
        else if (!(user.gold > 0))
            refusal = translate('You need Gold to talk with %{assistantName}.', { assistantName })
        if (refusal) {
            throw Object.assign(new Error(refusal), offline || isBrowserOffline() ? { code: 'offline' } : {})
        }
        if (checkOnly) return
        setError('')
        showAllMessages()
        follow.current = true
        scrollAnchor.current = null
        submit(text, getAnnaWorkspaceContext() || { path: '/', title: assistantName }, undefined, { id })
    }
    const sendCardReply = useCallback((text, options) => sendCardReplyRef.current(text, options), [])
    // AT-2929: holding the microphone and releasing sends the take at once. The mic decides
    // what a release means (a tap keeps the toggle and leaves the text for review, sliding
    // away or a too-short take discards) and calls this once per held take, right after
    // `insertDictatedText`. The draft is read from its ref, so the transcript is already in
    // it; together with anything typed before, it goes out exactly like a manual send, with
    // every guard of `send` (offline, Gold, project switch, voice call) still applying. When
    // one of them refuses, the transcript simply stays in the composer.
    const sendDictation = () => {
        if (!dictationInserted.current) return
        dictationInserted.current = false
        // AT-3346: inserting the transcript can focus the field (Quill restores its caret). A take that
        // is sent at once leaves the focus as it was, so a closed keyboard stays closed.
        if (!focusedBeforeDictation.current) composer.current?.blur()
        send(null, null, { fromDictation: true })
    }
    // AT-3153: a template picked here is posted in this chat at once, as the user's own message.
    // A template of this chat's assistant without settings of its own is then answered here like
    // any message; every other template still runs as its own task (AT-3082), and its message
    // shows that task's status until the run is over. Refusals are said, never silent.
    const runTemplate = ({ template, prompt, aiSettings = null, taskMetadata = null }) => {
        const text = getAnnaTemplateMessageText(template, prompt)
        if (!text) return false
        let refusal = ''
        if (offline || isBrowserOffline()) refusal = translate('You are offline. Reconnect to start a template.')
        else if (voiceActive) refusal = translate('End the call to start a template.')
        else if (switching) refusal = translate('The chat is still opening. Pick the template again in a moment.')
        else if (!(user.gold > 0)) refusal = ANNA_GOLD_REQUIRED
        if (refusal) {
            setError(refusal)
            return false
        }
        setError('')
        showAllMessages()
        follow.current = true
        scrollAnchor.current = null
        const context = getAnnaWorkspaceContext() || { path: '/', title: assistantName }
        const route = getAnnaTemplateRoute(
            template,
            { projectId: conversation.projectId, assistantId: conversation.assistantId || assistant?.uid },
            prompt
        )
        if (route === ANNA_TEMPLATE_ROUTE_CHAT) {
            submit(text, context)
            return true
        }
        submitTask(text, context, thread =>
            generateTaskFromPreConfig(
                template.projectId,
                template.name,
                template.assistantId,
                prompt,
                aiSettings,
                taskMetadata,
                // The task announces itself and its result in the chat its message was posted in.
                {
                    skipNavigation: true,
                    originConversation: { projectId: thread.projectId, objectType: 'topics', objectId: thread.id },
                }
            )
        )
        return true
    }
    // "Just paste" in a template's form puts the prompt into this composer for editing.
    const pasteTemplate = prompt => {
        const text = typeof prompt === 'string' ? prompt.trim() : ''
        if (!text || voiceActive) return
        const draft = draftRef.current.trim()
        const next = draft ? `${draft}\n\n${text}` : text
        changeDraft(next)
        composer.current?.setContent(next)
        onExpand?.()
    }
    const retryMessage = key => {
        if (voiceActive || offline || isBrowserOffline()) return
        if (!(user.gold > 0)) {
            setError(ANNA_GOLD_REQUIRED)
            return
        }
        retry(key)
    }
    useEffect(() => {
        if (
            !resumeRequest ||
            resumed.current === resumeRequest.id ||
            sending ||
            switching ||
            voiceActive ||
            dictationBusy ||
            offline ||
            isBrowserOffline()
        )
            return
        resumed.current = resumeRequest.id
        send(null, resumeRequest)
        onResumeHandled?.(resumeRequest.id)
    }, [resumeRequest, sending, switching, voiceActive, dictationBusy, offline])
    // Keep pending/failed submissions visible even when today's resolved thread
    // differs from the cached conversation or a rollover changes the history.
    // AT-3036: only those of the project on screen; another project's are reached through the project
    // picker (the "Chats in other projects" row is gone, 2026-11-16).
    const { threads: displayedThreads } = scopeAnnaThreads({
        conversation,
        threads,
        otherThreads,
        localThreads: localMessages.map(message => message.thread),
        canOpen: projectId => !!onOpenProject && isAnnaProjectSelectable(user, projectId),
    })
    const isCurrentThread = thread =>
        thread.projectId === conversation.projectId && (thread.chatId || thread.id) === conversation.id
    // AT-2903: the composer writes into the current thread, so `scopeAnnaThreads` keeps it the
    // last section, also after switching back to a project whose chat started earlier today.
    const showProject =
        new Set(displayedThreads.map(thread => thread.projectId)).size > 1 ||
        conversation.projectId !== user.defaultProjectId
    const placedActivity = placeAnnaActivity({
        notices: activityNotices,
        threads: displayedThreads,
        conversation,
        defaultProjectId: user.defaultProjectId,
        unreadIds: unreadActivityIds,
        carried: carriedActivityIds.current,
    })
    const getContextNotices = thread => {
        const cards = placedActivity.get(getAnnaThreadKey(thread)) || []
        if (unreadFilter.on) return cards
        const switches = projectNotices.filter(
            notice => notice.projectId === thread.projectId && notice.chatId === (thread.chatId || thread.id)
        )
        return [...switches, ...cards].sort((a, b) => a.created - b.created)
    }
    // The unread activity cards on screen, for "Unread only" and its ✓✓ (AT-3075).
    const unreadShownActivity = switching
        ? []
        : [...placedActivity.values()].flat().filter(notice => unreadActivityIds.has(notice.id))
    const unreadFilter = useAnnaUnreadFilter({
        threads: switching ? [] : displayedThreads,
        unreadCards: unreadShownActivity,
        projectId: conversation.projectId,
        switching,
        active,
        request: visible && unreadRequest?.projectId === conversation.projectId ? unreadRequest : null,
        onRequestHandled: onComposeRequestHandled,
    })
    unreadFilterRef.current = unreadFilter
    const markAllRead = async () => {
        await markAnnaActivityRead(unreadFilter.unread)
        showAllMessages()
    }
    const latest = useCallback(() => {
        scrollAnchor.current = null
        chatScroll.latest()
        setNewMessages(false)
    }, [chatScroll.latest])
    const activate = useCallback(() => {
        scrollAnchor.current = null
        chatScroll.activate()
        setNewMessages(false)
    }, [chatScroll.activate])
    // AT-3308: the pill unmounts once the chat is at the end. Whoever pressed it from the keyboard
    // keeps their place in the conversation (the log) instead of dropping to the page body.
    const [scrollThroughLatest] = useState(() => createScrollThrough(() => scroll.current))
    const jumpToLatest = button => {
        const hadFocus = document.activeElement === button
        latest()
        if (hadFocus) scroll.current?.focus({ preventScroll: true })
    }
    // Every activation returns to the end, including restored URLs and async
    // mounting. Streaming and the Latest messages button retain smooth motion.
    useLayoutEffect(() => {
        if (active && visible) activate()
    }, [active, visible, activate])
    // Filtering swaps what is in the log: like opening the chat, it starts at the latest.
    const filtered = useRef(unreadFilter.on)
    useLayoutEffect(() => {
        if (filtered.current === unreadFilter.on) return
        filtered.current = unreadFilter.on
        activate()
    }, [unreadFilter.on, activate])
    // AT-3036: a project switch (from the chat's chip or picker, a jump, or the workspace) ends at
    // the very bottom of the new project's chat, once its messages are really on screen. The
    // current thread reports when its messages have loaded (`threadLoaded`); the switch is keyed
    // to the conversation it ends in, so a slower thread of an earlier, overtaken switch never
    // scrolls. It snaps once (`activate`) and then follows like any open chat: later images or
    // markdown keep it at the bottom until the reader scrolls up, and nothing else forces it down.
    const conversationKey = `${conversation.projectId}/${conversation.id}`
    const loadedThreads = useRef(new Set())
    const switchScroll = useRef(null)
    const switchingRef = useRef(switching)
    switchingRef.current = switching
    const shownProjectId = useRef(conversation.projectId)
    const onSwitchSettledRef = useRef(onSwitchSettled)
    onSwitchSettledRef.current = onSwitchSettled
    const snapAfterSwitch = useCallback(() => {
        const pending = switchScroll.current
        if (!pending?.key || switchingRef.current || !loadedThreads.current.has(pending.key)) return
        switchScroll.current = null
        // The shell may focus the composer (a switch picked in the chat); the snap comes after it,
        // so nothing the focus does moves the chat away from the bottom.
        onSwitchSettledRef.current?.(pending.projectId)
        activate()
    }, [activate])
    const threadLoaded = useCallback(
        (key, loaded) => {
            if (!loaded) {
                loadedThreads.current.delete(key)
                return
            }
            loadedThreads.current.add(key)
            snapAfterSwitch()
        },
        [snapAfterSwitch]
    )
    // Runs after the threads' own layout effects, so a thread that loaded in this very commit
    // (from the message cache) has already reported.
    useLayoutEffect(() => {
        if (switching) {
            switchScroll.current = { key: null }
            return
        }
        if (shownProjectId.current !== conversation.projectId) switchScroll.current = { key: null }
        shownProjectId.current = conversation.projectId
        if (!switchScroll.current) return
        switchScroll.current = { key: conversationKey, projectId: conversation.projectId }
        snapAfterSwitch()
    }, [switching, conversation.projectId, conversationKey, snapAfterSwitch])
    // AT-2928: a file dropped anywhere on the chat pane joins the draft, under the same
    // conditions as the attach button.
    const attachmentsBlocked = voiceActive || dictationBusy || offline || !conversation.projectId
    // Both mics (toolbar and send slot) share one wiring; only where they sit and when they show
    // differ (AT-3025, composerMicSlot.js).
    const dictationAvailable = !offline && !!conversation.projectId && isDictationSupported()
    const { micInSendSlot, inlineMicVisible } = resolveComposerMicSlot({
        enabled: dictationAvailable,
        isEmpty: !hasText,
        inlinePhase: dictationPhase,
        sendSlotPhase: sendSlotDictationPhase,
    })
    // PT-5866: a message asked for from outside the page (the iOS widget), once that chat is ready and on
    // screen. `write` focuses the composer. `record` starts the microphone, and the take is sent when the person stops it: they pressed a button that
    // sends a message. With a draft in the composer the transcript only joins it, for review.
    const [dictationStart, setDictationStart] = useState(null)
    useEffect(() => {
        // `unread` asks for no message, but for the filter (useAnnaUnreadFilter).
        if (!composeRequest || composeRequest.action === 'unread') return
        const expired = Date.now() - composeRequest.id > COMPOSE_REQUEST_WAIT_MS
        const busy = voiceActive || dictationBusy
        const writes = composeRequest.action === 'write'
        const ready =
            visible &&
            !switching &&
            (writes || dictationAvailable) &&
            conversation.projectId === composeRequest.projectId
        if (!expired && !busy && !ready) return
        onComposeRequestHandled?.(composeRequest.id)
        if (expired || busy) return
        if (writes) {
            composer.current?.focus()
            return
        }
        setDictationStart({ id: composeRequest.id, inSendSlot: micInSendSlot, submit: !hasText })
    }, [
        composeRequest,
        voiceActive,
        dictationBusy,
        visible,
        switching,
        dictationAvailable,
        conversation.projectId,
        micInSendSlot,
        hasText,
    ])
    const clearDictationStart = useCallback(() => setDictationStart(null), [])
    const dictationProps = {
        onStartRequestHandled: clearDictationStart,
        projectId: conversation.projectId,
        targetKind: 'generic',
        getCurrentText: () => draftRef.current,
        onTextReady: insertDictatedText,
        onLiveTextChange: text => composer.current?.setDictationPreview(text),
        onSubmit: sendDictation,
        getOverlayViewport: () => {
            const pane = composer.current?.getPane()
            return pane && { ...pane.getBoundingClientRect().toJSON(), active: true }
        },
    }
    const draggingFiles = useAnnaFileDrop({
        getPane: () => scroll.current?.closest('.anna-conversation') || scroll.current?.parentElement,
        canAccept: () => !attachmentsBlocked && !isBrowserOffline(),
        onFiles: files => {
            if (composer.current?.addFiles(files)?.length) onExpand?.()
        },
    })
    useImperativeHandle(ref, () => ({ scrollToLatest: activate, focusInput: () => composer.current?.focus() }), [
        activate,
    ])
    return (
        <>
            {draggingFiles && (
                <div className="anna-drop-overlay" aria-hidden="true" data-testid="anna-drop-overlay">
                    <div className="anna-drop-overlay-card">
                        <Icon name="paperclip" size={24} color="currentColor" />
                        <span>{translate('Drop files to attach')}</span>
                    </div>
                </div>
            )}
            <div
                className="anna-messages"
                ref={scroll}
                role="log"
                aria-label={translate('Conversation with %{assistantName}', { assistantName })}
                tabIndex={0}
                onWheel={event => {
                    scrollAnchor.current = null
                    chatScroll.onWheel(event)
                }}
                onMouseDown={chatScroll.onMouseDown}
                onTouchStart={event => {
                    scrollAnchor.current = null
                    chatScroll.onTouchStart(event)
                }}
                onTouchMove={chatScroll.onTouchMove}
                onKeyDown={chatScroll.onKeyDown}
                onScroll={() => {
                    if (chatScroll.onScroll()) setNewMessages(false)
                }}
            >
                <div className="anna-message-timeline" ref={content}>
                    {/* AT-3036: while another project's chat opens, the previous project's
                        messages are not shown as if they were the new chat's. */}
                    {switching && (
                        <div
                            className="anna-project-switch-loading"
                            role="status"
                            aria-live="polite"
                            data-testid="anna-project-switch-loading"
                        >
                            <span className="anna-project-switch-spinner" aria-hidden="true" />
                            <span>
                                {switchingProjectName
                                    ? translate('Opening the chat in %{projectName}…', {
                                          projectName: switchingProjectName,
                                      })
                                    : translate('Opening the chat…')}
                            </span>
                        </div>
                    )}
                    {!switching && hasEarlier && (
                        <button className="anna-text-button" disabled={loadingEarlier || offline} onClick={earlier}>
                            {translate(loadingEarlier ? 'Loading earlier days…' : 'Earlier days')}
                        </button>
                    )}
                    <ChatUiReplyContext.Provider value={sendCardReply}>
                        {(switching ? [] : displayedThreads).map(thread => (
                            <AnnaThreadMessages
                                key={`${thread.projectId}/${thread.chatId || thread.id}`}
                                thread={thread}
                                conversation={conversation}
                                assistant={assistant}
                                user={user}
                                scroll={scroll}
                                current={isCurrentThread(thread)}
                                showProject={showProject}
                                localMessages={localMessages.filter(
                                    message =>
                                        message.thread?.projectId === thread.projectId &&
                                        message.thread?.id === (thread.chatId || thread.id)
                                )}
                                onRetry={retryMessage}
                                onSendNow={sendNow}
                                onRemoveQueued={removeQueued}
                                onAcknowledge={acknowledge}
                                onWorkStateChange={onWorkStateChange}
                                onChange={messagesChanged}
                                onLoaded={threadLoaded}
                                onLoadEarlier={preservePosition}
                                visible={visible}
                                offline={offline}
                                reducedMotion={chatScroll.reducedMotion}
                                shownMessages={unreadFilter.shownMessages}
                                contextNotices={getContextNotices(thread)}
                                unreadActivityIds={unreadActivityIds}
                                viewNotice={isCurrentThread(thread) && !unreadFilter.on ? viewNotice : null}
                                onSuggest={text => {
                                    changeDraft(text)
                                    composer.current?.setContent(text)
                                    onExpand()
                                }}
                            />
                        ))}
                    </ChatUiReplyContext.Provider>
                </div>
            </div>
            <div className="anna-messages-fade" aria-hidden="true" />
            {(newMessages || chatScroll.awayFromEnd || unreadFilter.offered) && (
                <div className="anna-chat-pills">
                    {unreadFilter.offered && (
                        <div className="anna-unread-pill" role="group" aria-label={translate('Unread messages')}>
                            <button
                                type="button"
                                className="anna-unread-toggle"
                                aria-pressed={unreadFilter.on}
                                onClick={unreadFilter.toggle}
                                onKeyDown={event => {
                                    // As for "Latest messages" below.
                                    if (!isEnterActivation(event)) return
                                    event.preventDefault()
                                    unreadFilter.toggle()
                                }}
                            >
                                {translate('Anna activity unread only')}
                            </button>
                            {hasAnnaActivityReadTargets(unreadFilter.unread) && (
                                <AnnaActivityMarkReadButton
                                    compact
                                    className="anna-mark-all-read"
                                    label={translate('Anna activity mark all read')}
                                    onMarkRead={markAllRead}
                                />
                            )}
                        </div>
                    )}
                    {/* AT-3438: one button. A small arrow while the reader is not at the end, the labelled
                        pill once something new arrived below. */}
                    {(newMessages || chatScroll.awayFromEnd) && (
                        <button
                            type="button"
                            className={`anna-latest${newMessages ? '' : ' anna-latest-arrow'}`}
                            aria-label={newMessages ? undefined : translate('Jump to newest message')}
                            // Keeps the message field focused, and with it a phone's keyboard open.
                            onMouseDown={event => event.preventDefault()}
                            {...scrollThroughLatest}
                            onClick={event => jumpToLatest(event.currentTarget)}
                            onKeyDown={event => {
                                // The composer's editor (CustomTextInput3) cancels every Enter keydown
                                // on the document, which would leave this button dead to Enter.
                                if (!isEnterActivation(event)) return
                                event.preventDefault()
                                jumpToLatest(event.currentTarget)
                            }}
                        >
                            {newMessages ? (
                                <>
                                    {translate('Latest messages')} <span aria-hidden="true">↓</span>
                                </>
                            ) : (
                                <Icon name="arrow-down" size={20} color="currentColor" />
                            )}
                        </button>
                    )}
                </div>
            )}
            <form className="anna-composer" ref={composerForm} onSubmit={send}>
                {offline && (
                    <p className="anna-muted" role="status">
                        {translate(
                            'You are offline. You can read saved messages and write a draft. Reconnect to send.'
                        )}
                    </p>
                )}
                {error === ANNA_GOLD_REQUIRED ? (
                    <AnnaGoldNotice assistantName={assistantName} />
                ) : (
                    (error || call.error) && (
                        <div className="anna-error" role="alert">
                            {error || call.error}
                        </div>
                    )
                )}
                <div
                    className={`anna-composer-slot${voiceConnecting ? ' anna-composer-slot-connecting' : ''}${voiceActive ? ' anna-composer-slot-voice' : ''}`}
                >
                    {/* The invisible draft and toolbar retain the exact responsive call footprint. */}
                    <div className="anna-composer-field">
                        <div
                            className="anna-composer-draft"
                            aria-hidden={voiceActive || undefined}
                            inert={voiceActive ? '' : undefined}
                        >
                            {/* AT-3055: no project chip here. The assistant picker at the top of the
                                sidebar already chooses who answers, and with it the project. */}
                            <div>
                                <AnnaChatComposer
                                    ref={composer}
                                    projectId={conversation.projectId}
                                    label={translate('Message %{assistantName}', { assistantName })}
                                    placeholder={placeholder}
                                    initialText={initialText}
                                    onResize={keepLatestVisible}
                                    disabled={voiceActive}
                                    onFocus={onExpand}
                                    onChangeText={changeDraft}
                                    onSubmit={() => send()}
                                />
                            </div>
                            <div className="anna-composer-toolbar">
                                {/* Assistant picker, +, Templates and (AT-3162) the model icon on the left;
                                    mic, call and send on the right. */}
                                <div className="anna-composer-tools">
                                    {assistantPicker && (
                                        <div className="anna-composer-assistant">{assistantPicker}</div>
                                    )}
                                    <div className="anna-composer-attachment">
                                        <AddFeedAttachButton
                                            compact
                                            buttonStyle={{
                                                width: 40,
                                                height: 40,
                                                minHeight: 40,
                                                borderRadius: 20,
                                                alignSelf: 'center',
                                            }}
                                            projectId={conversation.projectId}
                                            getPopoverViewport={() => {
                                                const pane = composer.current?.getPane()
                                                return (
                                                    pane && { ...pane.getBoundingClientRect().toJSON(), active: true }
                                                )
                                            }}
                                            isDisabled={attachmentsBlocked}
                                            addAttachmentTag={(text, uri) => {
                                                if (voiceActive || dictationBusy || offline || isBrowserOffline())
                                                    return
                                                composer.current?.addAttachment(text, uri)
                                            }}
                                        />
                                    </div>
                                    {canPinThreadModel && (
                                        <div className="anna-composer-model">
                                            <ComposerModelButton
                                                selectedModel={threadModel}
                                                assistantModel={assistant?.model}
                                                onSelectModel={pinThreadModel}
                                                position={ANNA_TEMPLATES_POSITION}
                                                getPopoverViewport={getTemplatesViewport}
                                                // While another project's chat opens, a pin would land on
                                                // the chat being left.
                                                disabled={switching}
                                                testID="anna-composer-model-button"
                                            />
                                        </div>
                                    )}
                                    {/* The assistant line's own Templates button and modal, right of model selection. */}
                                    <div className="anna-composer-templates">
                                        <AssistantTaskSearchButtonWrapper
                                            preferredAssistantId={conversation.assistantId || assistant?.uid}
                                            preferredProjectId={conversation.projectId}
                                            originConversation={templateOrigin}
                                            onRunTemplate={runTemplate}
                                            onPasteTemplate={pasteTemplate}
                                            compact={compactTemplates}
                                            position={ANNA_TEMPLATES_POSITION}
                                            getPopoverViewport={getTemplatesViewport}
                                        />
                                    </div>
                                </div>
                                <div className="anna-composer-actions">
                                    {dictationAvailable && (
                                        <RambleButton
                                            {...dictationProps}
                                            startRequest={dictationStart?.inSendSlot ? null : dictationStart}
                                            visible={inlineMicVisible}
                                            onPhaseChange={setDictationPhase}
                                            style={{ minWidth: 40, height: 40, borderRadius: 20, flexShrink: 0 }}
                                        />
                                    )}
                                    <button
                                        type="button"
                                        className="anna-voice-button"
                                        aria-label={translate('Talk with %{assistantName}', { assistantName })}
                                        title={voiceHint}
                                        disabled={voiceActive || offline || sending || dictationBusy || switching}
                                        onClick={toggleVoiceCall}
                                    >
                                        <Icon name="phone-call" size={20} color="currentColor" />
                                    </button>
                                    {/* AT-3025: an empty draft offers the mic where Send sits. Both mics
                                        stay mounted so a take survives the draft filling up. */}
                                    {dictationAvailable && (
                                        <RambleButton
                                            {...dictationProps}
                                            startRequest={dictationStart?.inSendSlot ? dictationStart : null}
                                            visible={micInSendSlot}
                                            variant="send"
                                            testID="anna-send-slot-dictation"
                                            onPhaseChange={setSendSlotDictationPhase}
                                            style={{ minWidth: 40, height: 40, borderRadius: 20, flexShrink: 0 }}
                                            sendIdleStyle={{ backgroundColor: colors.Primary200 }}
                                        />
                                    )}
                                    {!micInSendSlot && (
                                        <button
                                            type="submit"
                                            className="anna-send"
                                            onMouseDown={keepComposerFocus}
                                            disabled={offline || voiceActive || dictationBusy || switching || !hasText}
                                            aria-label={translate('Send message')}
                                        >
                                            <Icon name="arrow-up" size={20} color="currentColor" />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>
                        {voiceActive && !voiceConnecting && (
                            <AnnaCallAudioControls call={call} seconds={seconds}>
                                <AnnaCallActions call={call} endLabel={voiceLabel} onEnd={toggleVoiceCall} />
                            </AnnaCallAudioControls>
                        )}
                    </div>
                    {voiceConnecting && (
                        <div className="anna-composer-connecting">
                            <VoiceCallConnecting assistantName={assistantName} style={{ flex: 1, borderRadius: 20 }} />
                            {call.needsAudioPlayback && (
                                <button
                                    type="button"
                                    className="anna-text-button"
                                    aria-label={translate('Enable call audio')}
                                    onClick={call.playCallAudio}
                                >
                                    {translate('Enable call audio')}
                                </button>
                            )}
                            <button
                                type="button"
                                className="anna-text-button anna-composer-cancel"
                                aria-label={translate('Cancel call')}
                                onClick={toggleVoiceCall}
                            >
                                {translate('Cancel call')}
                            </button>
                        </div>
                    )}
                </div>
                {/* No "Shift + Enter for a new line" line under the composer since 2026-12-11: it took a
                    line of height from the conversation on every screen (iPhone Duo P2). */}
            </form>
        </>
    )
})

export default AnnaConversation

function AnnaThreadMessages({
    thread,
    conversation,
    assistant,
    user,
    scroll,
    current,
    onChange,
    onLoadEarlier,
    onSuggest,
    visible,
    offline,
    contextNotices,
    unreadActivityIds,
    viewNotice = null,
    // Under "Unread only" the keys of the messages to show; null shows everything.
    shownMessages = null,
    localMessages,
    onRetry,
    onSendNow,
    onRemoveQueued,
    onAcknowledge,
    onWorkStateChange,
    reducedMotion,
    showProject = false,
    onLoaded,
}) {
    // Earlier sections can belong to another project and its assistant (AT-2903).
    const threadAssistant = useSelector(state =>
        !current && thread.assistantId && thread.assistantId !== assistant?.uid
            ? getAssistantFromState(state, thread.assistantId)
            : null
    )
    assistant = threadAssistant || assistant
    const projectName = useSelector(state =>
        showProject ? state.loggedUserProjectsMap?.[thread.projectId]?.name || '' : ''
    )
    const assistantName = assistant?.displayName?.trim() || translate('Assistant')
    // AT-3046: an activity card names its project and actor only when they differ from this thread's.
    const activityContext = useMemo(
        () => ({
            projectId: thread.projectId,
            assistantName: assistant?.displayName || '',
            // AT-3442: a card from another day than this section's also names its date.
            dateKey: thread.dateKey || (thread.chatId || thread.id || '').match(/^AnnaChat(\d{8})/)?.[1] || '',
        }),
        [thread.projectId, thread.dateKey, thread.chatId, thread.id, assistant?.displayName]
    )
    const [limit, setLimit] = useState(MESSAGES_PER_PAGE)
    const chatId = thread.chatId || thread.id
    const messages = useGetMessages(false, false, thread.projectId, chatId, 'topics', limit, annaMessageCache)
    // A persisted response takes over from local startup feedback, including one that
    // has already finished while the callable is still completing its cleanup.
    const repliedMessageIds = new Set(
        messages
            .filter(message => message.assistantRun?.kind === 'chat')
            .map(message => message.assistantRun.triggerMessageId)
    )
    // Older servers omitted triggerMessageId. Only use their visible card as a fallback within
    // this thread; a card in yesterday's chat cannot represent a newly submitted request today.
    const hasLegacyLiveActivity = messages.some(
        message =>
            !message.assistantRun?.triggerMessageId &&
            showsAssistantLiveActivity(
                getMessageCreator(message, user, assistant)?.isAssistant,
                resolveEffectiveMessageLoading(message, getTimestampInMilliseconds(message.lastChangeDate)),
                message.assistantRun
            )
    )
    // A request whose connection dropped (app backgrounded) is still awaited, not failed (AT-2921).
    const pendingMessage =
        !hasLegacyLiveActivity &&
        localMessages.findLast(
            message =>
                (message.running || message.status === 'confirming') &&
                message.status !== 'queued' &&
                !repliedMessageIds.has(message.id)
        )
    const workStateKey = JSON.stringify(getAnnaWorkspaceWorkState(messages))
    useEffect(() => {
        if (current) onWorkStateChange?.({ projectId: thread.projectId, chatId, ...JSON.parse(workStateKey) })
    }, [current, thread.projectId, chatId, workStateKey, onWorkStateChange])
    const isShown = message =>
        !shownMessages || shownMessages.has(getAnnaMessageKey(thread.projectId, chatId, message.id))
    // Only rendered messages can be seen, so only those are observed.
    useAnnaMessageReadState(
        thread.projectId,
        chatId,
        scroll,
        shownMessages ? messages.filter(isShown) : messages,
        visible
    )
    const savedMessageIds = JSON.stringify(messages.map(message => message.id))
    const localMessageIds = JSON.stringify(localMessages.map(message => [message.id, message.status]))
    const replyStates = JSON.stringify(getAssistantReplies(messages))
    useEffect(() => {
        onAcknowledge(thread.projectId, chatId, JSON.parse(savedMessageIds), JSON.parse(replyStates))
    }, [thread.projectId, chatId, savedMessageIds, localMessageIds, replyStates, onAcknowledge])
    const replies = JSON.parse(replyStates)
    const localById = new Map(localMessages.filter(message => message.id).map(message => [message.id, message]))
    const savedIds = new Set(messages.map(message => message.id))
    const displayedMessages = [
        ...messages.map(message => ({ ...message, submission: localById.get(message.id) })),
        ...localMessages
            .filter(message => !savedIds.has(message.id))
            .map(message => ({
                id: message.id || message.key,
                creatorId: user.uid,
                commentText: message.text,
                created: message.created,
                submission: message,
                lastChangeDate: message.created,
            })),
    ]
    const last = displayedMessages[displayedMessages.length - 1]
    // Historical rows can land after the initial snap (cache, then server). Only live
    // additions and streaming text should travel through the viewport.
    // Compare the tail because the latest 50 rows can change without growing in count.
    const previousTail = useRef(null)
    useLayoutEffect(() => {
        const history =
            messages.loaded &&
            (previousTail.current === null ||
                (previousTail.current !== last?.id && previousTail.current !== displayedMessages.at(-2)?.id))
        previousTail.current = messages.loaded ? last?.id : null
        onChange({ immediate: history })
    }, [
        displayedMessages.length,
        messages.loaded,
        savedMessageIds,
        last?.commentText,
        last?.submission?.status,
        contextNotices.length,
        contextNotices.at(-1)?.id,
        viewNotice?.id,
        pendingMessage?.key,
        pendingMessage?.status,
        onChange,
    ])
    // AT-3036: the conversation scrolls to the bottom after a project switch once this (current)
    // thread's messages are rendered, which is now: after this commit's layout.
    const loadedKey = `${thread.projectId}/${chatId}`
    useLayoutEffect(() => {
        if (!current || !onLoaded) return
        onLoaded(loadedKey, !!messages.loaded)
        return () => onLoaded(loadedKey, false)
    }, [current, loadedKey, messages.loaded, onLoaded])
    const timeline = groupAnnaTimeline(
        [
            ...displayedMessages.map(message => ({
                message,
                // AT-2922: a queued message is not part of the history yet; it stays at the end,
                // after the answer it is waiting for.
                created:
                    message.submission?.status === 'queued'
                        ? Number.MAX_SAFE_INTEGER // sort() is stable: queued messages keep their order
                        : getTimestampInMilliseconds(message.created || message.lastChangeDate),
            })),
            ...contextNotices.map(notice => ({ notice, created: notice.created })),
        ].sort((a, b) => a.created - b.created)
    ).filter(
        // After grouping, so a card looks the same with and without the filter.
        ({ message, notices }) =>
            !shownMessages ||
            (message ? isShown(message) : !!notices?.some(notice => unreadActivityIds?.has(notice.id)))
    )
    const threadKey = getAnnaMessageKey(thread.projectId, chatId, '')
    // Under the filter, older messages are only of interest if an unread one is among them.
    const hasEarlierShown =
        !shownMessages ||
        [...shownMessages].some(key => key.startsWith(threadKey) && !savedIds.has(key.slice(threadKey.length)))
    const offersEarlier = messages.length >= limit && hasEarlierShown
    const expandEarlier = () => {
        onLoadEarlier()
        setLimit(value => value + MESSAGES_PER_PAGE)
    }
    return (
        <section aria-label={thread.dateKey || translate('Earlier conversation')}>
            {(thread.dateKey || projectName) && (!shownMessages || timeline.length > 0 || offersEarlier) && (
                <div className="anna-date-divider">
                    {[
                        thread.dateKey && thread.dateKey.replace(/^(....)(..)(..)$/, '$1-$2-$3'),
                        projectName,
                        projectName && assistantName,
                    ]
                        .filter(Boolean)
                        .join(' · ')}
                </div>
            )}
            {offersEarlier && (
                <button className="anna-text-button" onClick={expandEarlier}>
                    {translate('Earlier messages')}
                </button>
            )}
            {/* AT-3119: a thread without saved messages on this device shows their shape while they load. */}
            {!messages.loaded && (
                <AnnaMessagesSkeleton label={translate('Loading your conversation…')} rows={THREAD_SKELETON_ROWS} />
            )}
            {offline && !shownMessages && messages.loaded && displayedMessages.length === 0 && (
                <p className="anna-muted">{translate('This conversation is not available offline yet.')}</p>
            )}
            {current && !shownMessages && !offline && messages.loaded && displayedMessages.length === 0 && (
                <div className="anna-welcome">
                    <h1>{translate('What’s on your mind?')}</h1>
                    <p>
                        {translate(
                            'Talk with %{assistantName}. Your tasks, notes and projects are right here when you need them.',
                            { assistantName }
                        )}
                    </p>
                    <div className="anna-suggestions">
                        {['Help me plan my day', 'Show me my tasks', 'Find a note'].map(text => (
                            <button key={text} onClick={() => onSuggest(translate(text))}>
                                {translate(text)}
                            </button>
                        ))}
                    </div>
                </div>
            )}
            {timeline.map(({ message, notice, notices }) => {
                if (notices)
                    return (
                        <AnnaActivityGroup
                            key={`context-${notices[0].id}`}
                            notices={notices}
                            onChange={onChange}
                            unread={!!unreadActivityIds && notices.some(item => unreadActivityIds.has(item.id))}
                            context={activityContext}
                            onMarkRead={() =>
                                markAnnaActivityRead(notices.filter(item => unreadActivityIds?.has(item.id)))
                            }
                        />
                    )
                if (notice)
                    return (
                        <p
                            className="anna-context-notice anna-project-switch-notice"
                            key={`context-${notice.id}`}
                            data-anna-project-switch={notice.projectId}
                        >
                            <span>
                                {translate('Switched to project:')} {notice.title}
                            </span>
                            <AnnaTimestamp timestamp={notice.created} />
                        </p>
                    )
                return (
                    <AnnaThreadMessage
                        key={message.id}
                        message={message}
                        thread={thread}
                        conversation={conversation}
                        assistant={assistant}
                        user={user}
                        reducedMotion={reducedMotion}
                        processed={replyConfirmsProcessing(replies[message.id])}
                        onRetry={onRetry}
                        onSendNow={onSendNow}
                        onRemoveQueued={onRemoveQueued}
                    />
                )
            })}
            {pendingMessage && !shownMessages && (
                <div
                    className={`${getAnnaMessageClassName({ own: false, working: true })} anna-pending-activity`}
                    role="status"
                    aria-label={assistantName}
                >
                    <AssistantProgress
                        runId={pendingMessage.key}
                        activity={{ phase: 'preparing', startedAt: pendingMessage.created }}
                        preparingText={translate(
                            pendingMessage.status === 'sending'
                                ? 'assistant_progress_sending'
                                : pendingMessage.kind === 'task'
                                  ? 'assistant_progress_template_task'
                                  : 'assistant_progress_waiting'
                        )}
                    />
                </div>
            )}
            {viewNotice && (
                <p className="anna-context-notice anna-view-notice" key="view-notice">
                    <span>
                        {translate('Looking at:')} {viewNotice.title}
                    </span>
                    <AnnaTimestamp timestamp={viewNotice.created} />
                </p>
            )}
        </section>
    )
}

// A component of its own, so the message can look up the project it is about (AT-3395).
function AnnaThreadMessage({
    message,
    thread,
    conversation,
    assistant,
    user,
    reducedMotion,
    processed,
    onRetry,
    onSendNow,
    onRemoveQueued,
}) {
    const chatId = thread.chatId || thread.id
    const own = message.creatorId === user.uid && !message.fromAssistant
    const creator = getMessageCreator(message, user, assistant)
    const isLoading = resolveEffectiveMessageLoading(message, getTimestampInMilliseconds(message.lastChangeDate))
    const working = isAnnaMessageWorking({
        own,
        isAssistant: creator?.isAssistant,
        isLoading,
        assistantRun: message.assistantRun,
    })
    // AT-3395: about another project than this chat's, by the message's stored reference.
    const project = useForeignMessageProject(message, thread.projectId)
    return (
        <article
            data-anna-message-id={message.id}
            data-anna-chat-id={chatId}
            data-anna-project-id={thread.projectId}
            // AT-3244: a server notice that asks for an answer in a task chat names that
            // chat; its link opens the task's comment popup (AnnaShell.interceptLink).
            data-anna-reply-path={getAnnaReplyPath(message) || undefined}
            // AT-3233: both sides are chat bubbles (annaMessageBubble.js).
            className={getAnnaMessageClassName({
                own,
                working,
                queued: message.submission?.status === 'queued',
            })}
            {...getAnnaProjectTint(project, { own, working })}
        >
            <AnnaMessageAuthor
                message={message}
                creator={creator}
                own={own}
                project={project}
                onSendNow={() => onSendNow?.(message.submission?.key)}
                onRemove={() => onRemoveQueued?.(message.submission?.key)}
            />
            <AnnaMessageBody
                reducedMotion={reducedMotion}
                messageId={message.id}
                projectId={thread.projectId}
                commentText={message.commentText || ''}
                // Only what a message needs: the chat document changes with every screen the assistant is
                // shown and every message, and each change rendered every message again (AT-3457).
                chat={{ id: chatId, type: thread.type || conversation?.type }}
                objectType="topics"
                creatorData={creator}
                isLoading={isLoading}
                assistantRun={message.assistantRun}
                ui={message.ui}
                toolCards={message.toolCards}
                uiState={message.uiState}
                assistantId={message.creatorId}
                creatorId={message.creatorId}
                via={message.via}
                containerStyle={{ margin: 0, padding: 0 }}
                onAccent={own}
            />
            {message.submission?.error && !processed && (
                <div className="anna-error" role="alert">
                    {message.submission.error}{' '}
                    {message.submission.retryable !== false && (
                        <button type="button" onClick={() => onRetry(message.submission.key)}>
                            {translate('Retry')}
                        </button>
                    )}
                </div>
            )}
        </article>
    )
}
