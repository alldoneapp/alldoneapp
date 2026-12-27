/**
 * AT-3367 browser harness: the project's colour and the assistant's avatar on activity cards.
 *
 * Mounts the REAL `AnnaActivityGroup`, `anna.css`, redux store, project colours and avatar component
 * in the assistant shell's DOM skeleton (`?width=380&mode=dark`). Every name, picture and project is
 * synthetic, and `run.js` blocks every request that leaves localhost.
 */
import 'setimmediate'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import { setColorModePreference } from '../../Themes/colorMode'
import * as projectColors from '../../Themes/Modern/ProjectColors'
import '../../components/Anna/anna.css'
import { ANNA_THEME_VARIABLES } from '../../components/Anna/annaThemeVariables'
import { AnnaActivityGroup } from '../../components/Anna/AnnaActivityNotice'
import { setLanguage } from '../../i18n/TranslationService'
import AllDoneFont from '../../assets/fonts/alldone.ttf'

const params = new URLSearchParams(window.location.search)
setColorModePreference(params.get('mode') === 'light' ? 'light' : 'dark')
setLanguage('de')

const { PROJECT_COLOR_BLUE, PROJECT_COLOR_VIOLET, PROJECT_COLOR_GREEN, PROJECT_COLOR_SYSTEM } = projectColors
const HOME = 'home'
const UID = 'user-1'
const LONG = 'Ein Projekt mit einem wirklich sehr langen Namen, der auf keine Karte in eine Zeile passt'

const face = (background, hair, skin) =>
    `data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 50"><rect width="50" height="50" fill="${background}"/><circle cx="25" cy="21" r="13" fill="${hair}"/><circle cx="25" cy="24" r="9" fill="${skin}"/><path d="M6 50c2-13 10-16 19-16s17 3 19 16z" fill="${hair}"/></svg>`
    )}`

const PROJECTS = [
    { id: HOME, name: 'Privat', color: PROJECT_COLOR_GREEN },
    { id: 'product', name: 'Alldone Product', color: PROJECT_COLOR_BLUE },
    { id: 'business', name: 'Alldone Business', color: PROJECT_COLOR_VIOLET },
    { id: 'nocolor', name: 'Ohne Farbe' },
    { id: 'long', name: LONG, color: PROJECT_COLOR_VIOLET },
    ...Object.keys(PROJECT_COLOR_SYSTEM).map((color, index) => ({
        id: `color${index}`,
        name: `Farbe ${index + 1}`,
        color,
    })),
].map((project, index) => ({ userIds: [UID], index, ...project }))

const user = {
    uid: UID,
    displayName: 'Karsten Wysk',
    email: 'k@e.st',
    photoURL: '',
    photoURL300: '',
    defaultProjectId: HOME,
    activeProjects: PROJECTS.map(({ id }) => id),
    inactiveProjects: [],
    projectIds: PROJECTS.map(({ id }) => id),
    isAnonymous: false,
    premium: { status: 'premium' },
}
store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
PROJECTS.forEach(project => store.dispatch({ type: 'Update user project', project }))
store.dispatch({
    type: 'Set assistants in project',
    projectId: 'product',
    assistants: [
        { uid: 'cto', displayName: 'Alldone CTO', photoURL50: face('#123a6b', '#5b3a21', '#f2c9a5') },
        { uid: 'finance', displayName: 'Finanz-Assistentin', photoURL50: face('#ffd7a8', '#2b2b33', '#d9a07a') },
        { uid: 'nophoto', displayName: 'Ohne Foto' },
        { uid: 'broken', displayName: 'Bild fehlt', photoURL50: '/missing-avatar.png' },
    ],
})

const at = (hours, minutes) => new Date(2026, 11, 27, hours, minutes).getTime()
// Not the logged user: rows render from saved content and never enrich or publish.
const row = (id, projectId, content, { kind = 'chat', projectName, created = at(20, 43) } = {}) => ({
    id: kind === 'chat' ? `chat/${projectId}/${id}/c1` : `feed/${projectId}/tasks/${id}/f1`,
    userId: 'someone-else',
    kind,
    projectId: HOME,
    chatId: 'anna',
    sourceProjectId: projectId,
    projectName: projectName || PROJECTS.find(project => project.id === projectId)?.name || '',
    created,
    path: '/',
    content: {
        version: 1,
        objectType: 'tasks',
        objectName: 'Rechnung Q4 an Steuerberater',
        preview: 'Alles vorbereitet, bitte einmal prüfen.',
        actorName: 'Alldone CTO',
        actorAssistantId: 'cto',
        ...content,
    },
})
const REFERENCE = {
    objectName: 'Assistant Mode: „Both“ ins Chat-Dropdown rechts oben integrieren',
    preview:
        'Die Umsetzung läuft bereits im Workflow: „Both“ kommt als Option ins Dropdown rechts oben, der separate Split-Button entfällt. Als Nächstes steht dein Review an.',
}

// [case, notices, unread]
const CARDS = [
    ['reference', [row('t1', 'product', REFERENCE)], false],
    ['reference-unread', [row('t2', 'product', REFERENCE)], true],
    ['other-project', [row('t3', 'business', { actorName: 'Finanz-Assistentin', actorAssistantId: 'finance' })], true],
    ['no-avatar', [row('t4', 'business', { actorName: 'Neuer Assistent', actorAssistantId: 'gone' })], false],
    ['no-photo', [row('t13', 'product', { actorName: 'Ohne Foto', actorAssistantId: 'nophoto' })], false],
    ['no-color', [row('t5', 'nocolor', {})], false],
    ['unknown-project', [row('t6', 'left', {}, { projectName: 'Verlassenes Projekt' })], false],
    ['person', [row('t7', 'business', { actorName: 'Daniela', actorAssistantId: '' })], false],
    ['before-at3367', [row('t8', 'product', { actorAssistantId: undefined })], false],
    [
        'two-actors',
        [
            row('t9', 'product', { actorName: 'Daniela', actorAssistantId: '' }, { kind: 'feed' }),
            row('t9', 'product', {}, { created: at(20, 44) }),
        ],
        true,
    ],
    [
        'long-names',
        [row('t10', 'long', { actorName: 'Assistentin mit einem ausgesprochen langen Namen für alles Mögliche' })],
        true,
    ],
    ['broken-avatar', [row('t11', 'product', { actorName: 'Bild fehlt', actorAssistantId: 'broken' })], false],
    ['own', [row('t12', HOME, { actorName: 'Anna Alldone', actorAssistantId: 'anna' })], false],
]
const COLORS = Object.keys(PROJECT_COLOR_SYSTEM).map((_, index) => [
    `color${index}`,
    [row(`c${index}`, `color${index}`, { objectName: `Projektfarbe ${index + 1}`, preview: '' })],
    false,
])

function Harness() {
    const width = Number(params.get('width')) || 380
    const context = { projectId: HOME, assistantName: 'Anna Alldone' }
    return (
        <div
            className="anna-shell anna-zoom-shell"
            style={{ ...ANNA_THEME_VARIABLES, '--anna-chat-width': `${width}px` }}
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
                            <section>
                                {(params.get('view') === 'colors' ? COLORS : CARDS).map(([name, notices, unread]) => (
                                    <div key={name} data-case={name}>
                                        <AnnaActivityGroup
                                            notices={notices}
                                            unread={unread}
                                            context={context}
                                            onMarkRead={async () => {
                                                window.__markedRead = [...(window.__markedRead || []), name]
                                            }}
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

new FontFace('alldone', `url(${AllDoneFont})`)
    .load()
    .then(font => document.fonts.add(font))
    .catch(() => {})
    .finally(() => {
        initFirebase(() => {})
        createRoot(document.getElementById('root')).render(
            <Provider store={store}>
                <Harness />
            </Provider>
        )
    })
