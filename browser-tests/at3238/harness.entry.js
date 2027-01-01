/**
 * AT-3238 browser harness: the live "assistant is working" card glows (two blues) instead of
 * a flat light border, and Assistant Mode's workspace frame glows while a tool changes it.
 *
 * Mounts the REAL `AssistantProgress` in every place it is rendered:
 *   - Assistant Mode: `AnnaMessageBody` (live run) and the pending card, with `anna.css` and the
 *     Anna theme variables, inside the shell's DOM skeleton; the workspace stage carries the
 *     working classes and label exactly as `AnnaShell` writes them;
 *   - the task chat tab: `MessageItem` (live run) and the ChatBoard `BotMessagePlaceholder`;
 *   - the comment popup: `CommentsList` (live run, `appearance="dark"`) and the popup
 *     `BotMessagePlaceholder`, inside the popup's navy card.
 * Only the author lookup is stubbed (`../at3236/setup.js`). All content is synthetic. Query:
 *   scene=anna|chat|popup
 *   dark=1                 dark mode through the app's own color mode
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
import { setLanguage, translate } from '../../i18n/TranslationService'
import { colors } from '../../components/styles/global'
import '../../components/Anna/anna.css'
import AnnaMessageBody from '../../components/Anna/AnnaMessageBody'
import AnnaMessageAuthor from '../../components/Anna/AnnaMessageAuthor'
import { ANNA_THEME_VARIABLES } from '../../components/Anna/annaThemeVariables'
import { getAnnaMessageClassName } from '../../components/Anna/annaMessageBubble'
import AssistantProgress from '../../components/ChatsView/ChatDV/EditorView/AssistantProgress'
import MessageItem from '../../components/ChatsView/ChatDV/EditorView/MessageItem'
import BotMessagePlaceholder from '../../components/ChatsView/ChatDV/EditorView/BotMessagePlaceholder'
import PopupBotMessagePlaceholder from '../../components/UIComponents/FloatModals/RichCommentModal/BotMessagePlaceholder'
import CommentsList from '../../components/UIComponents/FloatModals/RichCommentModal/CommentsList'
import { CHAT_BOARD_CONTENT_OFFSET } from '../../components/ChatsView/ChatDV/chatComposerLayout'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'
import bold from '../../assets/fonts/Roboto-Bold.ttf'
import italic from '../../assets/fonts/Roboto-Italic.ttf'
import icons from '../../assets/fonts/alldone.ttf'

const serverClock = createServerClock(Date.now())

const params = new URLSearchParams(window.location.search)
const scene = params.get('scene') || 'anna'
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

const now = Date.now()
const activityHistory = [
    { phase: 'thinking', startedAt: now - 9000 },
    {
        phase: 'tool',
        toolName: 'get_tasks',
        actionKey: 'assistant_activity_search_tasks',
        subject: 'Release Demo-App',
        startedAt: now - 6000,
    },
    {
        phase: 'tool',
        toolName: 'create_task',
        actionKey: 'assistant_activity_create_task',
        subject: 'Design-PR der Demo-App testen',
        startedAt: now - 3000,
    },
]
const assistantRun = {
    kind: 'chat',
    status: 'running',
    runId: 'run-1',
    activity: activityHistory[2],
    activityHistory,
}

const avatar = `data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" rx="20" fill="#6aa58a"/><text x="20" y="26" font-size="18" text-anchor="middle" fill="#fff" font-family="Arial">C</text></svg>'
)}`
const assistant = { uid: 'cto', displayName: 'Demo CTO', photoURL: avatar, isAssistant: true }
const me = { uid: UID, displayName: 'Demo User' }

// Assistant Mode: the chat card beside the workspace, which is being changed by a tool, so the
// stage has `anna-stage-working` and the label, as AnnaShell renders them.
function Anna() {
    return (
        <div
            className="anna-shell anna-zoom-shell anna-zoom-active anna-has-strip anna-workspace-busy"
            style={{ ...ANNA_THEME_VARIABLES, '--anna-chat-width': '460px', height: '100%', width: '100%' }}
        >
            <div className="anna-layout" style={{ paddingTop: 14 }}>
                <div className="anna-conversation">
                    <div className="anna-messages" role="log" tabIndex={0}>
                        <div className="anna-message-timeline">
                            <section>
                                <article className={getAnnaMessageClassName({ own: true, working: false })}>
                                    <AnnaMessageAuthor
                                        message={{ created: now - 20000, creatorId: UID }}
                                        creator={me}
                                        own
                                    />
                                    <AnnaMessageBody
                                        messageId="u-1"
                                        projectId={PROJECT_ID}
                                        commentText="Bitte lege eine Aufgabe für den Design-PR an."
                                        chat={{ id: 'chat1', projectId: PROJECT_ID }}
                                        objectType="topics"
                                        creatorData={me}
                                        creatorId={UID}
                                        containerStyle={{ margin: 0, padding: 0 }}
                                    />
                                </article>
                                <article
                                    data-case="live"
                                    className={getAnnaMessageClassName({ own: false, working: true })}
                                >
                                    <AnnaMessageAuthor
                                        message={{ created: now - 10000, creatorId: 'cto' }}
                                        creator={assistant}
                                        own={false}
                                    />
                                    <AnnaMessageBody
                                        messageId="a-live"
                                        projectId={PROJECT_ID}
                                        commentText=""
                                        chat={{ id: 'chat1', projectId: PROJECT_ID }}
                                        objectType="topics"
                                        creatorData={assistant}
                                        isLoading
                                        assistantRun={assistantRun}
                                        assistantId="cto"
                                        creatorId="cto"
                                        containerStyle={{ margin: 0, padding: 0 }}
                                    />
                                </article>
                                <div
                                    data-case="pending"
                                    className={`${getAnnaMessageClassName({
                                        own: false,
                                        working: true,
                                    })} anna-pending-activity`}
                                    role="status"
                                    aria-label="Demo CTO"
                                >
                                    <AssistantProgress
                                        runId="pending-1"
                                        activity={{ phase: 'preparing', startedAt: now - 1000 }}
                                        preparingText={translate('assistant_progress_waiting')}
                                    />
                                </div>
                            </section>
                        </div>
                    </div>
                </div>
                <div className="anna-divider" />
                <section className="anna-stage anna-stage-working" data-case="stage" aria-label="Alldone workspace">
                    <div className="anna-working-label" role="status">
                        <span className="anna-working-dot" aria-hidden="true" />
                        {translate('%{assistantName} is working here', { assistantName: 'Demo CTO' })}
                    </div>
                    <div className="anna-workspace" style={{ flex: 1 }}>
                        <div className="anna-workspace-content" style={{ flexDirection: 'column', padding: 24 }}>
                            {['Design-PR der Demo-App testen', 'Release-Notizen schreiben', 'Beta-Einladungen'].map(
                                title => (
                                    <div
                                        key={title}
                                        style={{
                                            padding: '12px 4px',
                                            borderBottom: `1px solid ${colors.Grey300}`,
                                            color: colors.Text01,
                                            fontSize: 14,
                                        }}
                                    >
                                        ☐ {title}
                                    </div>
                                )
                            )}
                        </div>
                    </div>
                </section>
            </div>
        </div>
    )
}

const chatMessages = [
    {
        id: 'u-1',
        creatorId: UID,
        commentText: 'Bitte lege eine Aufgabe für den Design-PR an.',
        lastChangeDate: now - 20000,
    },
    {
        id: 'a-live',
        creatorId: 'cto',
        fromAssistant: true,
        commentText: '',
        isLoading: true,
        lastChangeDate: now - 5000,
        assistantRun,
    },
]

// The task chat tab: MessageItems as ChatBoard renders them, plus the placeholder.
function Chat() {
    return (
        <View style={{ width: 820, alignSelf: 'center', backgroundColor: colors.Surface, minHeight: '100%' }}>
            <View style={{ marginLeft: -CHAT_BOARD_CONTENT_OFFSET, paddingTop: 8, paddingBottom: 32 }}>
                {chatMessages.map(message => (
                    <View key={message.id} dataSet={{ case: message.id }}>
                        <MessageItem
                            chat={{ id: 'task-1', title: 'Demo task', type: 'tasks', members: [UID] }}
                            projectId={PROJECT_ID}
                            message={message}
                            serverClock={serverClock}
                            chatTitle="Demo task"
                            members={[]}
                            objectType="tasks"
                            setAmountOfNewCommentsToHighligth={() => {}}
                        />
                    </View>
                ))}
                <View dataSet={{ case: 'pending' }}>
                    <BotMessagePlaceholder projectId={PROJECT_ID} assistantId="cto" />
                </View>
            </View>
        </View>
    )
}

// The comment popup's navy card (305px) with the real CommentsList and the popup placeholder.
function Popup() {
    return (
        <div style={{ padding: 24 }}>
            <div
                data-ad-popup="true"
                id="popup"
                style={{
                    width: 305,
                    boxSizing: 'border-box',
                    padding: 16,
                    borderRadius: 4,
                    background: colors.Secondary400,
                }}
            >
                <div data-case="pending">
                    <PopupBotMessagePlaceholder projectId={PROJECT_ID} assistantId="cto" />
                </div>
                <div data-case="a-live">
                    <CommentsList
                        projectId={PROJECT_ID}
                        objectType="tasks"
                        objectId="task-1"
                        comments={[...chatMessages].reverse()}
                        archivingEmailKeys={[]}
                        archivedEmailKeys={[]}
                    />
                </div>
            </div>
        </div>
    )
}

initFirebase(() => {})
createRoot(document.getElementById('root')).render(
    <Provider store={store}>{scene === 'popup' ? <Popup /> : scene === 'chat' ? <Chat /> : <Anna />}</Provider>
)
window.harnessReady = true
