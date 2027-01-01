/**
 * AT-3317 browser harness: generated task cards (show_ui ObjectCard / ObjectList, and a task tool
 * card with Done / Postpone) in every kind of chat.
 *
 *   ?view=chat&type=tasks|notes|topics|contacts   the chat of a detail view: REAL `MessageItem`s (with
 *                                                 their swipe-to-quote Swipeable), as ChatBoard draws them
 *   ?view=popup                                   the REAL task comment popup (TaskChatPopup →
 *                                                 RichCommentModal → CommentsList → Comment), outside Anna
 *   ?view=anna[&popup=1]                          Assistant Mode, Anna only (the iPhone/Duo layout): the
 *                                                 REAL AnnaMessageBody in anna.css bubbles; a click is decided
 *                                                 as AnnaShell.interceptLink decides it (real resolveAnnaLink).
 *                                                 With popup=1 the task chat popup is open over the chat, with
 *                                                 the opener AnnaShell gives it (openChatUiPathFromPopup).
 *   &screen=mobile  small-screen navigation      &shell=1  the iOS shell's page origin (AT-3316 leaf)
 *   &dark=1         dark mode
 *
 * What a tap did is recorded, nothing navigates: `window.__opened` (the app's router, i.e. Alldone),
 * `window.__annaOpened` (Anna opened it beside the chat or in the App view: visible), and
 * `window.__hiddenNavigation` (in Anna only, the router moved the app hidden behind the chat: the
 * reported "nothing happens"). Synthetic data only.
 */
import 'setimmediate'
import React, { useRef, useState } from 'react'
import { View, Text } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

const params = new URLSearchParams(window.location.search)
const VIEW = params.get('view') || 'chat'
const TYPE = params.get('type') || 'tasks'
const MOBILE = params.get('screen') === 'mobile'
if (params.get('shell') === '1') {
    window.__shellOrigin = 'capacitor://localhost'
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: {} }
}

import store from '../../redux/store'
import { createServerClock } from '../../hooks/Chats/useServerClock'
import { initFirebase } from '../../utils/backends/firestore'
import URLTrigger from '../../URLSystem/URLTrigger'
import { setColorModePreference } from '../../Themes/colorMode'
import { setLanguage } from '../../i18n/TranslationService'
import { colors } from '../../components/styles/global'
import { toggleSmallScreenNavigation } from '../../redux/actions'
import MessageItem from '../../components/ChatsView/ChatDV/EditorView/MessageItem'
import { CHAT_BOARD_CONTENT_OFFSET } from '../../components/ChatsView/ChatDV/chatComposerLayout'
import '../../components/Anna/anna.css'
import { ANNA_THEME_VARIABLES } from '../../components/Anna/annaThemeVariables'
import AnnaMessageBody from '../../components/Anna/AnnaMessageBody'
import { getAnnaMessageClassName } from '../../components/Anna/annaMessageBubble'
import { getAnnaChatPopupTarget } from '../../components/Anna/annaReplyTarget'
import { isAnnaNavigationPath, resolveAnnaLink } from '../../components/Anna/annaNavigation'
import { getAppLinkOrigin } from '../../utils/LinkingHelper'
import TaskChatPopup from '../../components/UIComponents/FloatModals/RichCommentModal/TaskChatPopup'
import { ChatUiOpenerContext } from '../../components/ChatsView/ChatDV/EditorView/ChatUi/ChatUiOpenLink'
import { useWorkspaceViewportOwner } from '../../hooks/useWorkspaceViewport'
import { MESSAGES, PROJECT_ID } from './cards'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'
import icons from '../../assets/fonts/alldone.ttf'

const serverClock = createServerClock(Date.now())

const DARK = params.has('dark')
setColorModePreference(DARK ? 'dark' : 'light')
setLanguage('de')

const style = document.createElement('style')
style.textContent = [
    ['Roboto-Regular', regular],
    ['Roboto-Medium', medium],
    ['alldone', icons],
]
    .map(([family, url]) => `@font-face{font-family:${family};src:url('${url}')}`)
    .concat([
        'html,body,#root{font-family:Roboto-Regular,Arial,sans-serif;background:var(--ad-AppBackground)}',
        '#firebase-emulator-warning,.firebase-emulator-warning{display:none!important}',
    ])
    .join('\n')
document.head.append(style)

const UID = 'user-1'
const user = {
    uid: UID,
    displayName: 'Demo User',
    email: 'demo@example.com',
    photoURL: '',
    photoURL300: '',
    defaultProjectId: PROJECT_ID,
    activeProjects: [PROJECT_ID],
    inactiveProjects: [],
    projectIds: [PROJECT_ID],
    realGuideProjectIds: [],
    realTemplateProjectIds: [],
    realArchivedProjectIds: [],
    isAnonymous: false,
    gold: 100,
    noticeAboutTheBotBehavior: true,
    premium: { status: 'premium' },
}
store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
store.dispatch({
    type: 'Set project initial data',
    project: {
        id: PROJECT_ID,
        name: 'Demo Product',
        color: '#0c66ff',
        isShared: false,
        parentTemplateId: null,
        userIds: [UID],
        globalAssistantIds: [],
        assistantId: 'cto',
    },
    users: [user],
    workstreams: [],
    contacts: [],
    assistants: [{ uid: 'cto', displayName: 'Demo CTO', photoURL50: '', isAssistant: true }],
})
if (MOBILE) store.dispatch(toggleSmallScreenNavigation(true))

// The app's router, recorded. In Anna only, the app it moves is hidden behind the chat.
const record = (key, path) => (window[key] = [...(window[key] || []), path])
URLTrigger.processUrl = (navigation, path) => {
    record(VIEW === 'anna' ? '__hiddenNavigation' : '__opened', path)
    return Promise.resolve()
}

const now = Date.now()
const CHAT_ID = TYPE === 'topics' ? 'topic-1' : 'task-1'

function ChatView() {
    const chat = {
        id: CHAT_ID,
        title: 'Release planen',
        type: TYPE,
        members: [UID],
        usersFollowing: [UID],
        isPublicFor: [0],
    }
    return (
        <View style={{ flex: 1, backgroundColor: colors.Surface, paddingHorizontal: MOBILE ? 16 : 72, paddingTop: 16 }}>
            <Text style={{ color: colors.Text03, fontSize: 12, marginBottom: 8 }}>{`Chat: ${TYPE}`}</Text>
            <View style={{ marginLeft: -CHAT_BOARD_CONTENT_OFFSET }}>
                {MESSAGES.map(message => (
                    <View key={message.id} dataSet={{ case: `message-${message.id}` }}>
                        <MessageItem
                            chat={chat}
                            projectId={PROJECT_ID}
                            message={message}
                            serverClock={serverClock}
                            chatTitle={chat.title}
                            members={[]}
                            objectType={TYPE === 'topics' ? 'chats' : TYPE}
                            setAmountOfNewCommentsToHighligth={() => {}}
                        />
                    </View>
                ))}
            </View>
        </View>
    )
}

function PopupView() {
    const [open, setOpen] = useState(true)
    window.__popupOpen = () => open
    return (
        <View style={{ flex: 1, backgroundColor: colors.Surface, padding: 16 }}>
            <Text style={{ color: colors.Text03 }}>Aufgabenliste (hinter dem Kommentar-Pop-up)</Text>
            {open && (
                <TaskChatPopup
                    projectId={PROJECT_ID}
                    objectType="tasks"
                    objectId="task-1"
                    onClose={() => setOpen(false)}
                />
            )}
        </View>
    )
}

const assistant = { uid: 'cto', displayName: 'Demo CTO', photoURL50: '', isAssistant: true }

function AnnaView() {
    const [popup, setPopup] = useState(params.get('popup') === '1')
    window.__popupOpen = () => popup
    const stage = useRef(null)
    useWorkspaceViewportOwner(stage, true, false)
    const origin = window.__shellOrigin || window.location.origin
    // AnnaShell.interceptLink, with the real helpers (the real one is pinned by AnnaShell.test.js).
    const onClickCapture = event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return
        const anchor = event.target.closest?.('a[href]')
        const href = anchor && (window.__shellOrigin ? new URL(anchor.getAttribute('href'), origin).href : anchor.href)
        const path = anchor && resolveAnnaLink(href, origin, getAppLinkOrigin())
        record('__taps', { href: anchor?.getAttribute('href') || null, path: path || null })
        if (!path) return
        event.preventDefault()
        event.stopPropagation()
        if (getAnnaChatPopupTarget(path, { activityCard: false, replyPath: '' })) record('__popupTargets', path)
        else record('__annaOpened', path)
    }
    // AnnaShell.openChatUiPathFromPopup: the popup goes, the object opens as Anna's links do.
    const openFromPopup = path => {
        setPopup(false)
        if (!isAnnaNavigationPath(path)) return false
        record('__annaOpened', path)
        return true
    }
    return (
        <>
            <div
                className="anna-shell anna-zoom-shell anna-zoom-active anna-chat-only anna-one-card"
                style={{ ...ANNA_THEME_VARIABLES, '--anna-chat-width': '760px', height: '100vh' }}
                onClickCapture={onClickCapture}
            >
                <div className="anna-layout">
                    <div className="anna-conversation">
                        <div className="anna-messages" role="log" tabIndex={0} id="log">
                            <div className="anna-message-timeline">
                                <section>
                                    <div className="anna-date-divider">Heute · Demo Product · Demo CTO</div>
                                    {MESSAGES.map(message => (
                                        <article
                                            key={message.id}
                                            data-case={`message-${message.id}`}
                                            className={getAnnaMessageClassName({ own: !message.fromAssistant })}
                                        >
                                            <AnnaMessageBody
                                                messageId={message.id}
                                                projectId={PROJECT_ID}
                                                commentText={message.commentText}
                                                chat={{ id: 'anna', projectId: PROJECT_ID, type: 'topics' }}
                                                objectType="topics"
                                                creatorData={
                                                    message.fromAssistant
                                                        ? assistant
                                                        : { uid: UID, displayName: 'Demo User' }
                                                }
                                                isLoading={false}
                                                assistantRun={message.assistantRun}
                                                ui={message.ui}
                                                toolCards={message.toolCards}
                                                assistantId={message.creatorId}
                                                creatorId={message.creatorId}
                                                containerStyle={{ margin: 0, padding: 0 }}
                                            />
                                        </article>
                                    ))}
                                </section>
                            </div>
                        </div>
                    </div>
                    <div className="anna-divider" />
                    <div className="anna-stage" ref={stage} aria-hidden="true" />
                </div>
            </div>
            {popup && (
                <ChatUiOpenerContext.Provider value={openFromPopup}>
                    <TaskChatPopup
                        projectId={PROJECT_ID}
                        objectType="tasks"
                        objectId="task-1"
                        onClose={() => setPopup(false)}
                        onOpenChat={() => setPopup(false)}
                    />
                </ChatUiOpenerContext.Provider>
            )}
        </>
    )
}

const Root = VIEW === 'anna' ? AnnaView : VIEW === 'popup' ? PopupView : ChatView
initFirebase(() => {})
createRoot(document.getElementById('root')).render(
    <Provider store={store}>
        <Root />
    </Provider>
)
window.harnessReady = true
