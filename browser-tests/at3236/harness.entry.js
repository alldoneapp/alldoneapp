/**
 * AT-3236 browser harness: the task chat tab (ChatBoard → MessageItem) and the task comment popup
 * (RichCommentModal → CommentsList → Comment) draw their messages as chat bubbles, like Assistant
 * Mode (AT-3233).
 *
 * Mounts the REAL `MessageItem` (header, edit pencil, swipe row, `MessageItemBody` with markdown,
 * tables, code and link chips), the ChatBoard `BotMessagePlaceholder`, and the real popup
 * `CommentsList` (`Comment`, `AssistantProgress` with its Stop button) inside the popup's navy
 * card. Only the author lookup is stubbed (setup.js). All content is synthetic. Query string:
 *   view=chat|popup        the task chat tab column, or the 305px comment popup
 *   width=<px>             chat column width (view=chat)
 *   dark=1                 dark mode through the app's own color mode
 *   state=done|thinking|pending   the last answer: finished, live Thinking card, or the local
 *                          placeholder before the answer exists (view=chat)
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
import { colors } from '../../components/styles/global'
import MessageItem from '../../components/ChatsView/ChatDV/EditorView/MessageItem'
import BotMessagePlaceholder from '../../components/ChatsView/ChatDV/EditorView/BotMessagePlaceholder'
import CommentsList from '../../components/UIComponents/FloatModals/RichCommentModal/CommentsList'
import { CHAT_BOARD_CONTENT_OFFSET } from '../../components/ChatsView/ChatDV/chatComposerLayout'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'
import bold from '../../assets/fonts/Roboto-Bold.ttf'
import italic from '../../assets/fonts/Roboto-Italic.ttf'
import icons from '../../assets/fonts/alldone.ttf'

const serverClock = createServerClock(Date.now())

const params = new URLSearchParams(window.location.search)
const view = params.get('view') || 'chat'
const width = Number(params.get('width')) || 820
const state = params.get('state') || 'done'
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
        'html,body,#root{font-family:Roboto-Regular,Arial,sans-serif}',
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
        userIds: [UID, 'user-2'],
        globalAssistantIds: [],
        assistantId: 'cto',
    },
    users: [user],
    workstreams: [],
    contacts: [],
    // The pending placeholder's header (BotHeader) reads the project's assistant from the store.
    assistants: [{ uid: 'cto', displayName: 'Demo CTO', photoURL50: '', isAssistant: true }],
})

const now = Date.now()
const minutesAgo = minutes => now - minutes * 60000

const RICH_ANSWER = [
    '# AT-9999: Log-Kosten (Demo)',
    '',
    'Kurz: **Die größten Log-Quellen sind identifiziert.** Drei Funktionen schreiben über 70 % der Einträge.',
    '',
    '- **Debug-Ausgaben entfernen** in den drei lautesten Funktionen.',
    '- **Sink-Exclusions** für Health-Checks und Heartbeats.',
    '- Danach eine Woche messen und vergleichen.',
    '',
    '| Quelle | Anteil | Maßnahme |',
    '| --- | --- | --- |',
    '| demoFunctionA | 41 % | Debug-Logs raus |',
    '| demoFunctionB | 22 % | Sampling |',
    '',
    '```bash',
    'npm run build-web-webpack',
    '```',
    '',
    'Details: https://example.com/wiki/log-cost-demo',
].join('\n')

const MESSAGES = [
    {
        id: 'a-short',
        creatorId: 'anna',
        fromAssistant: true,
        commentText: 'Ich habe Demo Project gewählt, weil Cloud-Kosten hierher gehören.',
        lastChangeDate: minutesAgo(120),
    },
    {
        id: 'u-long',
        creatorId: UID,
        via: 'mcp',
        viaClient: 'Claude',
        commentText:
            'Aus dem Billing-Export der letzten 30 Tage (Beispieldaten): Log Storage ist der zweitgrößte Kostenblock. Ziel: die Hauptverursacher identifizieren, zum Beispiel ausführliche Debug-Ausgaben in Cloud Functions, und über gezielte Exclusions für Debug- und Health-Logs spürbar sparen.',
        lastChangeDate: minutesAgo(118),
    },
    {
        id: 'u-short',
        creatorId: UID,
        commentText: 'Bitte in der VM umsetzen 🙏',
        lastChangeDate: minutesAgo(117),
    },
    {
        id: 'a-medium',
        creatorId: 'cto',
        fromAssistant: true,
        commentText:
            'Ich starte einen interaktiven VM-Lauf, finde die größten Log-Quellen und bereite gezielte Fixes vor. Bei Rückfragen melde ich mich.',
        lastChangeDate: minutesAgo(116),
    },
    {
        id: 'a-long',
        creatorId: 'cto',
        fromAssistant: true,
        commentText: RICH_ANSWER,
        lastChangeDate: minutesAgo(60),
    },
    {
        id: 'o-short',
        creatorId: 'user-2',
        commentText: 'Sieht gut aus, danke!',
        lastChangeDate: minutesAgo(30),
    },
    ...(state === 'done'
        ? [
              {
                  id: 'u-queued',
                  creatorId: UID,
                  commentText: 'Und bitte danach die Kosten für eine Woche beobachten.',
                  lastChangeDate: minutesAgo(1),
                  pendingSend: { id: 'pending-1', userId: UID, status: 'queued' },
              },
          ]
        : []),
    ...(state === 'thinking'
        ? [
              {
                  id: 'a-thinking',
                  creatorId: 'cto',
                  fromAssistant: true,
                  commentText: '',
                  isLoading: true,
                  lastChangeDate: now - 5000,
                  assistantRun: {
                      kind: 'chat',
                      status: 'running',
                      runId: 'run-1',
                      activity: { phase: 'thinking', startedAt: now - 5000 },
                      activityHistory: [{ phase: 'thinking', startedAt: now - 5000 }],
                  },
              },
          ]
        : []),
]

const chat = { id: 'task-1', title: 'Demo task', type: 'tasks', members: [UID] }

// The task chat tab: ChatBoard renders `MessageItem`s in a scroll view shifted left by
// CHAT_BOARD_CONTENT_OFFSET, plus the placeholder while an answer is about to start.
function ChatColumn() {
    return (
        <View
            style={{ width, alignSelf: 'center', backgroundColor: colors.Surface, minHeight: '100%' }}
            testID="chat-column"
        >
            <View style={{ marginLeft: -CHAT_BOARD_CONTENT_OFFSET, paddingTop: 8, paddingBottom: 32 }}>
                {MESSAGES.map((message, index) => (
                    <View key={message.id} dataSet={{ case: message.id }}>
                        <MessageItem
                            chat={chat}
                            projectId={PROJECT_ID}
                            message={message}
                            serverClock={serverClock}
                            chatTitle="Demo task"
                            members={[]}
                            objectType="tasks"
                            highlight={index === MESSAGES.length - 1 && message.id === 'o-short'}
                            setAmountOfNewCommentsToHighligth={() => {}}
                        />
                    </View>
                ))}
                {state === 'pending' && (
                    <View dataSet={{ case: 'a-pending' }}>
                        <BotMessagePlaceholder projectId={PROJECT_ID} assistantId="cto" />
                    </View>
                )}
            </View>
        </View>
    )
}

// The comment popup: RichCommentModal's navy card (305px, 8px + 8px inset) with the real
// CommentsList, newest first. `data-ad-popup` gives it the popup palette, like the real popover.
function Popup() {
    const comments = [...MESSAGES].reverse()
    return (
        <div style={{ padding: 16 }}>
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
                <div id="comment-list">
                    <CommentsList
                        projectId={PROJECT_ID}
                        objectType="tasks"
                        objectId="task-1"
                        comments={comments}
                        archivingEmailKeys={[]}
                        archivedEmailKeys={[]}
                    />
                </div>
            </div>
        </div>
    )
}

// Listeners subscribe on mount; the harness has no Firebase project and run.js blocks the network.
initFirebase(() => {})
createRoot(document.getElementById('root')).render(
    <Provider store={store}>{view === 'popup' ? <Popup /> : <ChatColumn />}</Provider>
)
window.harnessReady = true
