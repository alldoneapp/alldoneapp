/**
 * AT-3307 browser harness: the fullscreen chat of a detail view no longer shows the "active
 * assistant" bar (close, assistant avatar + name, Gold) above the messages.
 *
 * Mounts the REAL detail-view headers (topic chat `ChatsView/ChatDV/Header`, task chat
 * `TaskDetailedView/Header/Header`) above REAL `MessageItem`s, inside the same padded panel
 * `ChatDetailedView` uses. Only the author lookup is stubbed (`../at3236/setup.js`). All content
 * is synthetic; one ordinary message deliberately talks about "the active assistant" so the run
 * can show it stays visible. Query:
 *   view=chat|task     which detail view's header
 *   fs=1               fullscreen (the state the reader reaches by scrolling into the thread)
 *   nav=1              also render the DV's tab bar (what fullscreen hides), for the height budget
 *   screen=desktop|tablet|mobile   breakpoint (middle-screen / small-screen navigation)
 *   dark=1             dark mode through the app's own color mode
 */
import 'setimmediate'
import React from 'react'
import { View } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { createServerClock } from '../../hooks/Chats/useServerClock'
import { initFirebase } from '../../utils/backends/firestore'
import { setColorModePreference } from '../../Themes/colorMode'
import { setLanguage } from '../../i18n/TranslationService'
import { colors, CONTENT_MARGIN, CONTENT_MARGIN_TABLET } from '../../components/styles/global'
import { setSelectedNavItem, toggleMiddleScreen, toggleSmallScreenNavigation } from '../../redux/actions'
import {
    DV_TAB_CHAT_BOARD,
    DV_TAB_CHAT_NOTE,
    DV_TAB_CHAT_PROPERTIES,
    DV_TAB_TASK_CHAT,
    DV_TAB_TASK_NOTE,
    DV_TAB_TASK_PROPERTIES,
} from '../../utils/TabNavigationConstants'
import ChatHeader from '../../components/ChatsView/ChatDV/Header'
import TaskHeader from '../../components/TaskDetailedView/Header/Header'
import NavigationBar from '../../components/NavigationBar/NavigationBar'
import MessageItem from '../../components/ChatsView/ChatDV/EditorView/MessageItem'
import { CHAT_BOARD_CONTENT_OFFSET } from '../../components/ChatsView/ChatDV/chatComposerLayout'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'
import bold from '../../assets/fonts/Roboto-Bold.ttf'
import italic from '../../assets/fonts/Roboto-Italic.ttf'
import icons from '../../assets/fonts/alldone.ttf'

const serverClock = createServerClock(Date.now())

const params = new URLSearchParams(window.location.search)
const view = params.get('view') || 'chat'
const fullscreen = params.get('fs') === '1'
const withNav = params.get('nav') === '1'
const screen = params.get('screen') || 'desktop'
const mobile = screen === 'mobile'
const tablet = screen === 'tablet'
setColorModePreference(params.has('dark') ? 'dark' : 'light')
setLanguage('de')

const style = document.createElement('style')
style.textContent = [
    ['Roboto-Regular', regular],
    ['Roboto-Medium', medium],
    ['Roboto-Bold', bold],
    ['Roboto-Italic', italic],
    ['alldone', icons],
]
    .map(([family, url]) => `@font-face{font-family:${family};src:url('${url}')}`)
    .concat([
        'html,body,#root{font-family:Roboto-Regular,Arial,sans-serif;background:var(--ad-AppBackground)}',
        '#firebase-emulator-warning,.firebase-emulator-warning{display:none!important}',
    ])
    .join('\n')
document.head.append(style)

const PROJECT_ID = 'proj-1'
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
    isAnonymous: false,
    gold: 12345,
    noticeAboutTheBotBehavior: true,
    premium: { status: 'premium' },
}
store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
store.dispatch({
    type: 'Set project initial data',
    project: {
        id: PROJECT_ID,
        name: 'Demo Project',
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
store.dispatch(setSelectedNavItem(view === 'task' ? DV_TAB_TASK_CHAT : DV_TAB_CHAT_BOARD))
if (mobile) store.dispatch(toggleSmallScreenNavigation(true))
if (tablet) store.dispatch(toggleMiddleScreen(true))

const now = Date.now()
const minutes = n => now - n * 60000
const chat = {
    id: 'chat-1',
    title: 'Demo-App: Release planen',
    type: 'topics',
    assistantId: 'cto',
    members: [UID],
    usersFollowing: [UID],
    isPublicFor: [0],
    creatorId: UID,
    lastEditorId: UID,
    lastEditionDate: now,
    created: now - 3600000,
    hasStar: '#FFFFFF',
}
const task = {
    id: 'task-1',
    name: 'Demo-App: Release planen',
    extendedName: 'Demo-App: Release planen',
    userId: UID,
    userIds: [UID],
    assistantId: 'cto',
    isPublicFor: [0],
    estimations: {},
}

// The ordinary messages the chat must keep. `similar` talks about "the active assistant" on purpose:
// nothing filters message text, so it must render like any other message.
const messages = [
    {
        id: 'u-1',
        creatorId: UID,
        commentText: 'Welche drei Punkte fehlen noch für den Release der Demo-App?',
        lastChangeDate: minutes(42),
    },
    {
        id: 'a-1',
        creatorId: 'cto',
        fromAssistant: true,
        commentText:
            'Es fehlen noch **Release-Notizen**, der **Design-Review** und die **Beta-Einladungen**. Ich würde mit dem Design-Review anfangen.',
        lastChangeDate: minutes(41),
    },
    {
        id: 'similar',
        creatorId: UID,
        commentText: 'Kurze Frage: Wer ist hier der active assistant? Bleibt das Demo CTO?',
        lastChangeDate: minutes(12),
    },
    {
        id: 'a-2',
        creatorId: 'cto',
        fromAssistant: true,
        commentText: 'Ja, ich bin weiter der aktive Assistent in diesem Chat. Am Assistenten ändert sich nichts.',
        lastChangeDate: minutes(11),
    },
]

function DetailView() {
    const tabs =
        view === 'task'
            ? [DV_TAB_TASK_CHAT, DV_TAB_TASK_PROPERTIES, DV_TAB_TASK_NOTE]
            : [DV_TAB_CHAT_BOARD, DV_TAB_CHAT_PROPERTIES, DV_TAB_CHAT_NOTE]
    return (
        <View
            style={{
                flex: 1,
                backgroundColor: colors.Surface,
                paddingHorizontal: mobile ? 16 : tablet ? CONTENT_MARGIN_TABLET : CONTENT_MARGIN,
                paddingTop: 24,
            }}
        >
            <View dataSet={{ case: 'header' }}>
                {view === 'task' ? (
                    <TaskHeader
                        projectId={PROJECT_ID}
                        task={task}
                        assistantId="cto"
                        setAssistantId={() => {}}
                        isFullscreen={fullscreen}
                        setFullscreen={() => {}}
                        updateObjectState={() => {}}
                    />
                ) : (
                    <ChatHeader
                        projectId={PROJECT_ID}
                        chat={chat}
                        assistantId="cto"
                        setAssistantId={() => {}}
                        isFullscreen={fullscreen}
                        setFullscreen={() => {}}
                    />
                )}
            </View>
            {withNav && !fullscreen && (
                <View dataSet={{ case: 'nav' }} style={mobile ? { marginHorizontal: -16 } : undefined}>
                    <NavigationBar isSecondary tabs={tabs} />
                </View>
            )}
            <View dataSet={{ case: 'messages' }} style={{ marginLeft: -CHAT_BOARD_CONTENT_OFFSET, paddingTop: 8 }}>
                {messages.map(message => (
                    <View key={message.id} dataSet={{ case: `message-${message.id}` }}>
                        <MessageItem
                            chat={view === 'task' ? { ...chat, id: task.id, type: 'tasks' } : chat}
                            projectId={PROJECT_ID}
                            message={message}
                            serverClock={serverClock}
                            chatTitle={chat.title}
                            members={[]}
                            objectType={view === 'task' ? 'tasks' : 'topics'}
                            setAmountOfNewCommentsToHighligth={() => {}}
                        />
                    </View>
                ))}
            </View>
        </View>
    )
}

initFirebase(() => {})
createRoot(document.getElementById('root')).render(
    <Provider store={store}>
        <DetailView />
    </Provider>
)
window.harnessReady = true
