/**
 * AT-3233 browser harness: Assistant Mode answers are chat bubbles, and the Thinking card keeps
 * the answer bubble's width and side.
 *
 * Mounts the REAL `AnnaMessageAuthor`, `AnnaMessageBody` (and through it `MessageItemBody`, the
 * markdown/table/code renderers and `AssistantProgress` with its Stop button), the class helper
 * `AnnaConversation` uses (`annaMessageBubble.js`), the Anna theme tokens and `anna.css` inside the
 * assistant shell's DOM skeleton. All content is synthetic. Query string:
 *   layout=chat-only|both   chat alone (centered 760px column) or beside the screen (`width`)
 *   width=<px>              chat column width for layout=both
 *   dark=1                  dark mode through the app's own color mode
 *   state=thinking|pending|done   the last answer: live Thinking card, local pending card
 *                           (before any text exists), or finished
 */
import 'setimmediate'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import { setColorModePreference } from '../../Themes/colorMode'
import { setLanguage, translate } from '../../i18n/TranslationService'
import '../../components/Anna/anna.css'
import AnnaMessageBody from '../../components/Anna/AnnaMessageBody'
import AnnaMessageAuthor from '../../components/Anna/AnnaMessageAuthor'
import AssistantProgress from '../../components/ChatsView/ChatDV/EditorView/AssistantProgress'
import { ANNA_THEME_VARIABLES } from '../../components/Anna/annaThemeVariables'
import { getAnnaMessageClassName, isAnnaMessageWorking } from '../../components/Anna/annaMessageBubble'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'
import bold from '../../assets/fonts/Roboto-Bold.ttf'
import italic from '../../assets/fonts/Roboto-Italic.ttf'
import icons from '../../assets/fonts/alldone.ttf'

const params = new URLSearchParams(window.location.search)
const layout = params.get('layout') || 'chat-only'
const width = Number(params.get('width')) || 420
const state = params.get('state') || 'thinking'
if (params.has('dark')) setColorModePreference('dark')
else setColorModePreference('light')
setLanguage('de')

const style = document.createElement('style')
// The app's own fonts (the shell loads them the same way), and no Firebase emulator banner: the
// harness has no backend at all, the banner only covers the composer area in screenshots.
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
    project: { id: PROJECT_ID, name: 'Demo Project', color: '#0c66ff', isShared: false, parentTemplateId: null },
    users: [user],
    workstreams: [],
    contacts: [],
    assistants: [],
})

const avatar = `data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" rx="20" fill="#7a9cc6"/><text x="20" y="26" font-size="18" text-anchor="middle" fill="#fff" font-family="Arial">A</text></svg>'
)}`
const assistant = { uid: 'a1', displayName: 'Anna Demo', photoURL: avatar, isAssistant: true }
const me = { uid: UID, displayName: 'Demo User' }
const now = Date.now()

const LONG_ANSWER = [
    'Kurz: **Ein Go für den Beta-Release der Demo-App ist noch nicht dokumentiert.** Geplant ist die Freigabe nach dem Design-Review; das Ziel bleibt Freitag. Erste Einladungen hängen an belastbaren Testergebnissen.',
    '',
    '**Noch offen:**',
    '- **Design-PR mergen und testen.** Der große PR (~120 Dateien) braucht noch einen manuellen Durchlauf, weil Frontend-Tests fehlen.',
    '- **Testergebnisse prüfen.** Letzter Stand: 18 von 40 Fällen bestanden (Beispieldaten).',
    '- **Produktionsreife absichern:** Timeouts robuster machen, Monitoring einschalten und den öffentlichen Endpunkt schützen.',
    '',
    '| Bereich | Status | Verantwortlich |',
    '| --- | --- | --- |',
    '| Design | in Review | Team A |',
    '| Tests | offen | Team B |',
    '',
    '```bash',
    'npm run build-web-webpack',
    '```',
    '',
    'Quelle: https://example.com/wiki/demo-release-checklist',
].join('\n')

const activityHistory = [
    { phase: 'thinking', startedAt: now - 9000 },
    {
        phase: 'tool',
        toolName: 'create_task',
        actionKey: 'assistant_activity_create_task',
        subject: 'Design-PR der Demo-App testen',
        startedAt: now - 4000,
    },
]

const MESSAGES = [
    { id: 'u-short', own: true, text: 'Hi Anna 👋', created: now - 600000 },
    { id: 'a-short', text: 'Hallo! Woran arbeiten wir heute?', created: now - 590000 },
    { id: 'u-question', own: true, text: 'Was fehlt noch für den Release der Demo-App?', created: now - 400000 },
    { id: 'a-long', text: LONG_ANSWER, created: now - 380000 },
    {
        id: 'u-long',
        own: true,
        text: 'Danke! Bitte lege eine Aufgabe für den Design-PR an, setze sie auf morgen und erinnere mich am Nachmittag noch einmal daran, falls der Merge bis dahin nicht durch ist.',
        created: now - 20000,
    },
    ...(state === 'thinking'
        ? [
              {
                  id: 'a-thinking',
                  text: '',
                  created: now - 10000,
                  isLoading: true,
                  assistantRun: {
                      kind: 'chat',
                      status: 'running',
                      runId: 'run-1',
                      activity: activityHistory[1],
                      activityHistory,
                  },
              },
          ]
        : state === 'done'
          ? [
                {
                    id: 'a-done',
                    text: 'Erledigt: Die Aufgabe **Design-PR der Demo-App testen** ist für morgen angelegt.',
                    created: now - 5000,
                },
            ]
          : []),
]

function Conversation() {
    return (
        <div className="anna-messages" role="log" tabIndex={0}>
            <div className="anna-message-timeline">
                <section>
                    <div className="anna-date-divider">2026-12-08</div>
                    {MESSAGES.map(message => {
                        const own = !!message.own
                        const creator = own ? me : assistant
                        return (
                            <article
                                key={message.id}
                                data-case={message.id}
                                className={getAnnaMessageClassName({
                                    own,
                                    working: isAnnaMessageWorking({
                                        own,
                                        isAssistant: creator.isAssistant,
                                        isLoading: !!message.isLoading,
                                        assistantRun: message.assistantRun,
                                    }),
                                })}
                            >
                                <AnnaMessageAuthor
                                    message={{ created: message.created, creatorId: own ? UID : 'a1' }}
                                    creator={creator}
                                    own={own}
                                />
                                <AnnaMessageBody
                                    messageId={message.id}
                                    projectId={PROJECT_ID}
                                    commentText={message.text}
                                    chat={{ id: 'chat1', projectId: PROJECT_ID }}
                                    objectType="topics"
                                    creatorData={creator}
                                    isLoading={!!message.isLoading}
                                    assistantRun={message.assistantRun}
                                    assistantId={own ? undefined : 'a1'}
                                    creatorId={own ? UID : 'a1'}
                                    containerStyle={{ margin: 0, padding: 0 }}
                                />
                            </article>
                        )
                    })}
                    {state === 'pending' && (
                        // As AnnaConversation renders a request the server has not answered yet.
                        <div
                            data-case="a-pending"
                            className={`${getAnnaMessageClassName({ own: false, working: true })} anna-pending-activity`}
                            role="status"
                            aria-label="Anna Demo"
                        >
                            <AssistantProgress
                                runId="pending-1"
                                activity={{ phase: 'preparing', startedAt: now - 1000 }}
                                preparingText={translate('assistant_progress_waiting')}
                            />
                        </div>
                    )}
                </section>
            </div>
        </div>
    )
}

function Harness() {
    const shell =
        layout === 'chat-only'
            ? 'anna-shell anna-zoom-shell anna-zoom-active anna-chat-only'
            : 'anna-shell anna-zoom-shell anna-zoom-active'
    return (
        <div className={shell} style={{ ...ANNA_THEME_VARIABLES, '--anna-chat-width': `${width}px` }}>
            <div className="anna-layout">
                <div className="anna-conversation">
                    <Conversation />
                </div>
                <div className="anna-divider" />
                <div className="anna-stage" />
            </div>
        </div>
    )
}

// Listeners subscribe on mount; the harness has no Firebase project and run.js blocks the network.
initFirebase(() => {})
createRoot(document.getElementById('root')).render(
    <Provider store={store}>
        <Harness />
    </Provider>
)
