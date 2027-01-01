/**
 * AT-3395 browser harness: messages and cards from another project carry its colour. See README.md.
 *   view=anna|chat|popup   Assistant Mode, an object chat (MessageItem), the comment popup
 *   content=reference|edge|palette   mode=light|dark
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
import '../../components/Anna/anna.css'
import AnnaConversation from '../../components/Anna/AnnaConversation'
import { ANNA_THEME_VARIABLES } from '../../components/Anna/annaThemeVariables'
import MessageItem from '../../components/ChatsView/ChatDV/EditorView/MessageItem'
import CommentsList from '../../components/UIComponents/FloatModals/RichCommentModal/CommentsList'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'
import icons from '../../assets/fonts/alldone.ttf'
import { ASSISTANTS, HOME, MESSAGES, params, PEOPLE, PROJECTS, UID } from './data'

const serverClock = createServerClock(Date.now())

setColorModePreference(params.get('mode') === 'dark' ? 'dark' : 'light')
setLanguage('de')
const view = params.get('view') || 'anna'

const style = document.createElement('style')
style.textContent = `@font-face{font-family:Roboto-Regular;src:url('${regular}')}@font-face{font-family:Roboto-Medium;src:url('${medium}')}@font-face{font-family:alldone;src:url('${icons}')}
html,body,#root{font-family:Roboto-Regular,Arial,sans-serif;background:var(--ad-Surface)}
.anna-composer{display:none}#firebase-emulator-warning,.firebase-emulator-warning{display:none!important}`
document.head.append(style)

const ids = PROJECTS.map(({ id }) => id)
const user = {
    uid: UID,
    displayName: 'Demo User',
    email: 'demo@example.com',
    photoURL: '',
    photoURL300: '',
    defaultProjectId: HOME,
    activeProjects: ids,
    inactiveProjects: [],
    projectIds: ids,
    gold: 100,
    isAnonymous: false,
    premium: { status: 'premium' },
}
store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
store.dispatch({
    type: 'Set project initial data',
    project: PROJECTS[0],
    users: [user, { ...user, uid: 'colleague', ...PEOPLE.colleague }],
    workstreams: [],
    contacts: [],
    assistants: [],
})
PROJECTS.forEach(project => store.dispatch({ type: 'Update user project', project }))
store.dispatch({ type: 'Set assistants in project', projectId: HOME, assistants: ASSISTANTS })

const thread = { id: 'today', chatId: 'today', projectId: HOME, assistantId: 'anna', dateKey: '20261228' }

const Anna = () => (
    <main
        className="anna-shell anna-zoom-shell anna-zoom-active anna-chat-only"
        style={{ ...ANNA_THEME_VARIABLES, position: 'fixed', inset: 0 }}
    >
        <div className="anna-layout">
            <section className="anna-conversation">
                <AnnaConversation
                    user={user}
                    conversation={thread}
                    assistant={ASSISTANTS[0]}
                    call={{ status: 'idle' }}
                    threads={[thread]}
                    resolveConversation={async () => thread}
                />
            </section>
        </div>
    </main>
)

const ObjectChat = () => (
    <View style={{ width: '100%', maxWidth: 820, alignSelf: 'center', paddingRight: 14, paddingVertical: 8 }}>
        {MESSAGES.map(message => (
            <View key={message.id} dataSet={{ case: message.id }}>
                <MessageItem
                    chat={{ id: 'today', type: 'topics', members: [UID] }}
                    projectId={HOME}
                    message={message}
                    serverClock={serverClock}
                    chatTitle="Chat"
                    members={[]}
                    objectType="topics"
                    setAmountOfNewCommentsToHighligth={() => {}}
                />
            </View>
        ))}
    </View>
)

const Popup = () => (
    <div style={{ padding: 16 }}>
        <div
            data-ad-popup="true"
            style={{
                width: 305,
                boxSizing: 'border-box',
                padding: 16,
                borderRadius: 4,
                background: colors.Secondary400,
            }}
        >
            <CommentsList
                projectId={HOME}
                objectType="topics"
                objectId="today"
                comments={MESSAGES}
                archivingEmailKeys={[]}
                archivedEmailKeys={[]}
            />
        </div>
    </div>
)

const View3395 = { anna: Anna, chat: ObjectChat, popup: Popup }[view]
// Listeners subscribe on mount; the harness has no Firebase project and run.js blocks the network.
initFirebase(() => {})
createRoot(document.getElementById('root')).render(
    <Provider store={store}>
        <View3395 />
    </Provider>
)
window.__messageIds = MESSAGES.map(message => message.id)
window.harnessReady = true
