/**
 * AT-3382 browser harness: a card whose VM waits for the user, and who is named where.
 *
 * Mounts the REAL `AnnaActivityGroup`, `anna.css` and theme tokens in the assistant shell's DOM
 * skeleton. The VM comments a card follows come from `firestoreLeaf.js`. All content is synthetic.
 * Query: `mode=dark|light`, `lang=de|en|es`, `layout=chat-only|both`, `width=<chat px>`,
 * `cards=<id,id,…>` (default: all).
 */
import 'setimmediate'
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { getDb } from '../../utils/backends/firestore'
import { setColorModePreference } from '../../Themes/colorMode'
import { PROJECT_COLOR_GREEN, PROJECT_COLOR_VIOLET } from '../../Themes/Modern/ProjectColors'
import { setLanguage } from '../../i18n/TranslationService'
import '../../components/Anna/anna.css'
import { ANNA_THEME_VARIABLES } from '../../components/Anna/annaThemeVariables'
import { AnnaActivityGroup } from '../../components/Anna/AnnaActivityNotice'
import { getAnnaChatPopupTarget } from '../../components/Anna/annaReplyTarget'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'
import icons from '../../assets/fonts/alldone.ttf'

const params = new URLSearchParams(window.location.search)
localStorage.clear()
setColorModePreference(params.get('mode') === 'light' ? 'light' : 'dark')
setLanguage(params.get('lang') || 'de')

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
    assistants: [
        { uid: 'cto', displayName: 'Demo CTO', photoURL50: face('#123a6b', '#5b3a21', '#f2c9a5') },
        { uid: 'anna', displayName: 'Anna Demo', photoURL50: face('#8fc1e3', '#d9b36c', '#f2c9a5') },
    ],
})

const at = minutes => new Date(2026, 11, 28, 0, minutes).getTime()
const commentPath = id => `chatComments/${PRODUCT}/tasks/${id}/comments/c1`
const ANNA = { actorName: 'Anna Demo', actorAssistantId: 'anna' }
const TITLE = 'Nach dem Aufräumen ungelesener Nachrichten zum richtigen Ziel zurückkehren'

const notice = (id, kind, minutes, content) => ({
    id: kind === 'chat' ? `chat/${PRODUCT}/${id}/c1` : `feed/${PRODUCT}/tasks/${id}/f1`,
    userId: UID,
    kind,
    projectId: HOME,
    chatId: 'anna-day',
    sourceProjectId: PRODUCT,
    projectName: 'Demo Product',
    created: at(minutes),
    path: `/projects/${PRODUCT}/user/${UID}/${kind === 'chat' ? 'chats' : 'updates'}/followed`,
    content: {
        version: 1,
        objectName: TITLE,
        objectType: 'tasks',
        actorName: 'Demo CTO',
        actorAssistantId: 'cto',
        preview: '',
        ...(kind === 'chat' ? { vmRun: '' } : {}),
        ...content,
    },
})
const moved = (from, to) => ({ actionKey: 'Anna activity workflow changed', actionParams: { from, to } })
const ASKED = { vmRun: 'live', preview: '💬 Claude needs your input before continuing.' }
// The card of the report: Anna moved the step, the CTO's VM asks.
const incident = (id, minutes, content) => [
    notice(id, 'feed', minutes, { ...ANNA, ...content, ...moved('Open', 'AI: please build') }),
    notice(id, 'chat', minutes + 3, { ...ASKED, ...content }),
]
const vmComment = (status, interaction = null, commentText = ASKED.preview) => ({
    commentText,
    assistantRun: { kind: 'vm_job', runId: 'run', requestUserId: UID, status, interaction },
})
const ask = (kind, payload, provider = 'claude') => ({
    requestId: 'r1',
    kind,
    provider,
    createdAt: at(13),
    expiresAt: Date.now() + 3600000,
    ...payload,
})
window.__vm = { vmComment, ask, commentPath }

const CARDS = [
    {
        id: 'normal',
        notices: [
            notice('normal', 'feed', 5, {
                objectName: 'Chat-Benachrichtigungen: Inhalt unter dem Task-Symbol weniger einrücken',
                ...moved('AI: please build', 'Check what AI did'),
            }),
            notice('normal', 'chat', 6, {
                objectName: 'Chat-Benachrichtigungen: Inhalt unter dem Task-Symbol weniger einrücken',
                preview:
                    'In den Chat-Benachrichtigungen beginnen Titel, Vorschau, Workflow-Zeile und Antwort jetzt 32 px weiter links.',
            }),
        ],
    },
    {
        id: 'question',
        unread: true,
        notices: incident('question', 10),
        comment: vmComment(
            'awaiting_user',
            ask('clarification', {
                questions: [
                    {
                        question:
                            'Soll die Einstellung nur auf diesem Gerät gelten oder für dein ganzes Konto? Davon hängt ab, wo ich sie speichere.',
                    },
                    { question: 'Soll der Standard „Zurück zum Chat“ sein?' },
                ],
            })
        ),
    },
    {
        id: 'plan',
        notices: incident('plan', 20, { objectName: 'Meeting-Kosten-Counter' }),
        comment: vmComment(
            'awaiting_user',
            ask(
                'plan_review',
                { plan: 'Zuerst den Zähler bauen, danach die Teilnehmerliste anbinden und testen.' },
                'codex'
            )
        ),
    },
    {
        id: 'approval',
        unread: true,
        notices: incident('approval', 30, { objectName: 'Paket veröffentlichen' }),
        comment: vmComment(
            'awaiting_user',
            ask('tool_approval', { toolName: 'Bash', reason: 'Schreibt an api.example.com', command: 'curl -X POST …' })
        ),
    },
    {
        id: 'answered',
        notices: incident('answered', 40, { objectName: 'iOS: Header sauber layouten' }),
        comment: vmComment('running'),
    },
    {
        id: 'done',
        unread: true,
        notices: incident('done', 50, { objectName: 'Popup für Artefakte' }),
        comment: vmComment('completed', null, 'Fertig: Der Merge Request ist offen, alle Tests sind grün.'),
    },
]
const shown = params.get('cards')?.split(',')
const ITEMS = CARDS.filter(card => !shown || shown.includes(card.id))
ITEMS.forEach(card => card.comment && window.__setComment(commentPath(card.id), card.comment))

function Harness() {
    const [read, setRead] = useState([])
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
                            // Stands for AnnaShell's link interception: the real decision what opens.
                            const link = event.target.closest('a[href]')
                            if (!link) return
                            event.preventDefault()
                            const target = getAnnaChatPopupTarget(link.getAttribute('href'), { activityCard: true })
                            window.__opened = [...(window.__opened || []), target]
                        }}
                    >
                        <div className="anna-message-timeline">
                            <section>
                                {ITEMS.map(card => (
                                    <div key={card.id} data-case={card.id}>
                                        <AnnaActivityGroup
                                            notices={card.notices}
                                            unread={!!card.unread && !read.includes(card.id)}
                                            context={{ projectId: HOME, assistantName: 'Anna Demo' }}
                                            onMarkRead={async () => setRead(ids => [...ids, card.id])}
                                        />
                                    </div>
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

getDb()
createRoot(document.getElementById('root')).render(
    <Provider store={store}>
        <Harness />
    </Provider>
)
