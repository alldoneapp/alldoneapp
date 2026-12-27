/**
 * AT-3376 browser harness: activity cards between Anna's answer bubbles, at the bubbles' width.
 *
 * Mounts the REAL `AnnaActivityGroup`, `AnnaMessageAuthor`, `AnnaMessageBody`, the bubble class
 * helper, `anna.css` and Anna's theme tokens in the assistant shell's DOM skeleton. All content is
 * synthetic, and `run.js` blocks every request that leaves localhost. Query string:
 *   layout=chat-only|both   the chat alone (also a phone) or beside a screen (`width`)
 *   mode=dark|light
 */
import 'setimmediate'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import { setColorModePreference } from '../../Themes/colorMode'
import { PROJECT_COLOR_GREEN, PROJECT_COLOR_VIOLET } from '../../Themes/Modern/ProjectColors'
import { setLanguage } from '../../i18n/TranslationService'
import '../../components/Anna/anna.css'
import { ANNA_THEME_VARIABLES } from '../../components/Anna/annaThemeVariables'
import { AnnaActivityGroup } from '../../components/Anna/AnnaActivityNotice'
import AnnaMessageAuthor from '../../components/Anna/AnnaMessageAuthor'
import AnnaMessageBody from '../../components/Anna/AnnaMessageBody'
import { getAnnaMessageClassName } from '../../components/Anna/annaMessageBubble'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'
import icons from '../../assets/fonts/alldone.ttf'

const params = new URLSearchParams(window.location.search)
setColorModePreference(params.get('mode') === 'light' ? 'light' : 'dark')
setLanguage('de')

const style = document.createElement('style')
style.textContent = [
    ['Roboto-Regular', regular],
    ['Roboto-Medium', medium],
    ['alldone', icons],
]
    .map(([family, url]) => `@font-face{font-family:${family};src:url('${url}')}`)
    .concat([
        'html,body,#root{font-family:Roboto-Regular,Arial,sans-serif}',
        '#firebase-emulator-warning,.firebase-emulator-warning{display:none!important}',
    ])
    .join('\n')
document.head.append(style)

const UID = 'user-1'
const HOME = 'home'
const PRODUCT = 'product'
const face = (background, hair, skin) =>
    `data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 50"><rect width="50" height="50" fill="${background}"/><circle cx="25" cy="21" r="13" fill="${hair}"/><circle cx="25" cy="24" r="9" fill="${skin}"/><path d="M6 50c2-13 10-16 19-16s17 3 19 16z" fill="${hair}"/></svg>`
    )}`

const PROJECTS = [
    { id: HOME, name: 'Privat', color: PROJECT_COLOR_GREEN },
    { id: PRODUCT, name: 'Demo Product', color: PROJECT_COLOR_VIOLET },
].map((project, index) => ({ userIds: [UID], index, ...project }))
const user = {
    uid: UID,
    displayName: 'Demo User',
    email: 'demo@example.com',
    photoURL: '',
    photoURL300: '',
    defaultProjectId: HOME,
    activeProjects: [HOME, PRODUCT],
    inactiveProjects: [],
    projectIds: [HOME, PRODUCT],
    isAnonymous: false,
    premium: { status: 'premium' },
}
store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
PROJECTS.forEach(project => store.dispatch({ type: 'Update user project', project }))
store.dispatch({
    type: 'Set assistants in project',
    projectId: PRODUCT,
    assistants: [{ uid: 'cto', displayName: 'Demo CTO', photoURL50: face('#123a6b', '#5b3a21', '#f2c9a5') }],
})

const anna = {
    uid: 'anna',
    displayName: 'Anna Demo',
    photoURL: face('#8fc1e3', '#d9b36c', '#f2c9a5'),
    isAssistant: true,
}
const me = { uid: UID, displayName: 'Demo User' }
const at = minutes => new Date(2026, 11, 27, 22, minutes).getTime()

// Not the logged user: rows render from saved content and never enrich or publish.
const notice = (id, minutes, content, { kind = 'chat', projectId = PRODUCT } = {}) => ({
    id: kind === 'chat' ? `chat/${projectId}/${id}/c1` : `feed/${projectId}/tasks/${id}/f1`,
    userId: 'someone-else',
    kind,
    projectId: HOME,
    chatId: 'anna',
    sourceProjectId: projectId,
    projectName: PROJECTS.find(project => project.id === projectId).name,
    created: at(minutes),
    path: `/projects/${projectId}/tasks/${id}/properties`,
    content: { version: 1, objectType: 'tasks', actorName: 'Demo CTO', actorAssistantId: 'cto', ...content },
})
const OWN = { actorName: 'Anna Demo', actorAssistantId: 'anna' }
const TITLE = 'Mobile: „Created artifact“ im Popup öffnen, Chat-Kontext erhalten'
const workflow = (from, to) => ({
    actionKey: 'Anna activity workflow changed',
    actionParams: { from, to },
})

// The reference first (answer, workflow card, answer, reply card), then the edges.
const ITEMS = [
    {
        id: 'a-long',
        text: 'Ach, wie witzig, dann ist sie ja nicht nur eine Gründerin aus Berlin, sondern auch eure Nachbarin von unten. Das macht mein berufliches Briefing plötzlich ziemlich alltagsnah. Mehr würde ich aus den öffentlichen Berufsinfos aber nicht ableiten.',
        minutes: 34,
    },
    {
        id: 'workflow',
        notices: [
            notice(
                'workflow',
                35,
                { objectName: TITLE, ...workflow('Test on Production once build is ready', 'AI: please build') },
                { kind: 'feed' }
            ),
        ],
    },
    {
        id: 'a-second',
        text: `**AT-3373** „${TITLE}“ ist von „Test on Production once build is ready“ zu „AI: please build“ gewechselt; der Assistent arbeitet jetzt daran.\n\nDu hast ihn selbst verschoben.`,
        minutes: 35,
    },
    {
        id: 'reply',
        notices: [
            notice('reply', 35, {
                objectName: TITLE,
                preview:
                    'Der Fix läuft im bestehenden MR: Der mobile Tap soll das Popup öffnen und alle ungelesenen Updates dieses Artefakts als gelesen markieren. Das Testergebnis steht noch aus.',
            }),
        ],
    },
    { id: 'u-short', own: true, text: 'Danke dir!', minutes: 36 },
    { id: 'a-short', text: 'Gern!', minutes: 36 },
    {
        id: 'short',
        notices: [notice('short', 37, { ...OWN, objectName: 'Milch kaufen' }, { projectId: HOME })],
    },
    {
        id: 'long-unread',
        unread: true,
        notices: [
            notice(
                'long-unread',
                38,
                {
                    objectName:
                        'Ein ausgesprochen langer Aufgabentitel, der auf keinem Bildschirm in eine Zeile passt und deshalb auch auf dem Desktop gekürzt werden muss, damit die Uhrzeit sichtbar bleibt',
                    ...workflow(
                        'Ein sehr langer Name für den vorherigen Workflow-Schritt auf dem Weg zur Freigabe',
                        'Ein ebenso langer Name für den nächsten Workflow-Schritt nach der Freigabe durch das Team'
                    ),
                },
                { kind: 'feed' }
            ),
            notice('long-unread', 38, {
                objectName:
                    'Ein ausgesprochen langer Aufgabentitel, der auf keinem Bildschirm in eine Zeile passt und deshalb auch auf dem Desktop gekürzt werden muss, damit die Uhrzeit sichtbar bleibt',
                preview:
                    'Siehe https://example.com/ein/sehr/langer/link/ohne/umbruch/der/nicht/aus/der/karte/laufen/darf und Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichenverordnung. Danach folgt noch genug Text, damit die Vorschau auf jeder Breite nach zwei Zeilen gekürzt werden muss, auch in einem sehr breiten Chat.',
            }),
        ],
    },
    {
        id: 'short-unread',
        unread: true,
        notices: [
            notice(
                'short-unread',
                39,
                { ...OWN, objectName: 'Release-Notiz', preview: 'Ist fertig.' },
                { projectId: HOME }
            ),
        ],
    },
    // AT-3379, IMG_0836: project line, title, preview, workflow label and reply label on one card.
    {
        id: 'all-lines',
        notices: [
            notice(
                'all-lines',
                53,
                {
                    objectName: 'iOS: Header bei aktiver Live Activity sauber layouten',
                    ...workflow('AI: Please merge', 'Test on Production once build is ready'),
                },
                { kind: 'feed' }
            ),
            notice('all-lines', 53, {
                objectName: 'iOS: Header bei aktiver Live Activity sauber layouten',
                preview:
                    'Der Merge hat geklappt, und die Pipeline danach ist grün. Auf deinem iPhone ist der Fix aber noch nicht sichtbar, weil die App erst neu gebaut werden muss.',
            }),
        ],
    },
]

function Item({ item }) {
    if (item.notices)
        return (
            <AnnaActivityGroup
                notices={item.notices}
                unread={!!item.unread}
                context={{ projectId: HOME, assistantName: anna.displayName }}
                onMarkRead={async () => {
                    window.__markedRead = [...(window.__markedRead || []), item.id]
                }}
            />
        )
    const creator = item.own ? me : anna
    return (
        <article data-case={item.id} className={getAnnaMessageClassName({ own: !!item.own })}>
            <AnnaMessageAuthor
                message={{ created: at(item.minutes), creatorId: creator.uid }}
                creator={creator}
                own={!!item.own}
            />
            <AnnaMessageBody
                messageId={item.id}
                projectId={HOME}
                commentText={item.text}
                chat={{ id: 'chat1', projectId: HOME }}
                objectType="topics"
                creatorData={creator}
                assistantId={item.own ? undefined : 'anna'}
                creatorId={creator.uid}
                containerStyle={{ margin: 0, padding: 0 }}
            />
        </article>
    )
}

function Harness() {
    const both = params.get('layout') === 'both'
    return (
        <div
            className={`anna-shell anna-zoom-shell anna-zoom-active${both ? '' : ' anna-chat-only'}`}
            style={{ ...ANNA_THEME_VARIABLES, '--anna-chat-width': `${Number(params.get('width')) || 420}px` }}
        >
            <div className="anna-layout">
                <div className="anna-conversation">
                    <div
                        className="anna-messages"
                        role="log"
                        tabIndex={0}
                        onClick={event => {
                            // Stands for AnnaShell's link interception.
                            const link = event.target.closest('a[href]')
                            if (!link) return
                            event.preventDefault()
                            window.__opened = [...(window.__opened || []), link.getAttribute('href')]
                        }}
                    >
                        <div className="anna-message-timeline">
                            {/* Cards and bubbles are siblings here, as in AnnaConversation. */}
                            <section>
                                {ITEMS.map(item => (
                                    <Item key={item.id} item={item} />
                                ))}
                            </section>
                        </div>
                    </div>
                </div>
                <div className="anna-divider" />
                <div className="anna-stage" />
            </div>
        </div>
    )
}

initFirebase(() => {})
createRoot(document.getElementById('root')).render(
    <Provider store={store}>
        <Harness />
    </Provider>
)
