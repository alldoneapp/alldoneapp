/**
 * AT-3316 browser harness: the task chip after "Antworte im Task-Chat:" in Anna's chat.
 *
 * Anna only, as the iPhone Duo shows it. The messages are rendered by the REAL `AnnaMessageBody`
 * (→ MessageItemBody → LinkTag, the blue chip of the report), inside the REAL anna.css bubbles. A
 * click is decided exactly as AnnaShell.interceptLink decides it, with the REAL `resolveAnnaLink`,
 * `getAnnaReplyPath` and `getAnnaChatPopupTarget`; the popup is the REAL `TaskChatPopup`.
 *
 * `?shell=1` emulates the iOS shell: the page origin AnnaShell and utils/safeUrl.js see is
 * `capacitor://localhost` (see safeUrlLeaf.js) and `window.Capacitor` is a native platform, so
 * `getAppLinkOrigin()` is the hosting URL. A navigation of the app behind Anna (LinkTag's own
 * `URLTrigger.processUrl`) is only recorded in `window.__hiddenNavigation`: in Anna only that app
 * is not visible, which is why the tap "did nothing". Synthetic data only.
 */
import 'setimmediate'
import React, { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

const params = new URLSearchParams(window.location.search)
const SHELL = params.get('shell') === '1'
if (SHELL) {
    window.__shellOrigin = 'capacitor://localhost'
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: {} }
}

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import Backend from '../../utils/BackendBridge'
import URLTrigger from '../../URLSystem/URLTrigger'
import { setColorModePreference } from '../../Themes/colorMode'
import '../../components/Anna/anna.css'
import { ANNA_THEME_VARIABLES } from '../../components/Anna/annaThemeVariables'
import { AnnaActivityGroup } from '../../components/Anna/AnnaActivityNotice'
import AnnaMessageBody from '../../components/Anna/AnnaMessageBody'
import { getAnnaMessageClassName } from '../../components/Anna/annaMessageBubble'
import { getAnnaChatPopupTarget, getAnnaReplyPath } from '../../components/Anna/annaReplyTarget'
import { resolveAnnaLink } from '../../components/Anna/annaNavigation'
import { getAppLinkOrigin } from '../../utils/LinkingHelper'
import TaskChatPopup from '../../components/UIComponents/FloatModals/RichCommentModal/TaskChatPopup'
import { useWorkspaceViewportOwner } from '../../hooks/useWorkspaceViewport'
import { setLanguage } from '../../i18n/TranslationService'
import AllDoneFont from '../../assets/fonts/alldone.ttf'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'

const MODE = params.get('mode') === 'light' ? 'light' : 'dark'
setColorModePreference(MODE)
setLanguage('de')

const style = document.createElement('style')
style.textContent = [
    `@font-face{font-family:Roboto-Regular;src:url('${regular}')}`,
    `@font-face{font-family:Roboto-Medium;src:url('${medium}')}`,
    'html,body,#root{font-family:Roboto-Regular,Arial,sans-serif}',
    '#firebase-emulator-warning,.firebase-emulator-warning{display:none!important}',
].join('\n')
document.head.append(style)

const PROJECT_ID = 'proj-1'
const TASK_ID = 'task-1'
const UID = 'user-1'
const TASK_NAME = 'Alle Texteingabefelder mit Ein-Klick-Löschen ausstatten'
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
    premium: { status: 'premium' },
    gold: 100,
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

// The chip's title comes from its own listener on the task.
Backend.watchObjectLTag = (objectType, path, watchId, callback) =>
    setTimeout(() => callback({ id: TASK_ID, name: TASK_NAME, extendedName: TASK_NAME, userId: UID, isPublicFor: [0] }))
Backend.unwatchObjectLTag = () => {}
// The app behind Anna is hidden in Anna only: a navigation there is only recorded.
URLTrigger.processUrl = (navigation, path) => {
    window.__hiddenNavigation = [...(window.__hiddenNavigation || []), path]
    return Promise.resolve()
}

const TASK_LINK = `https://my.alldone.app/projects/${PROJECT_ID}/tasks/${TASK_ID}/chat`
const now = Date.now()
const MESSAGES = [
    {
        id: 'follow',
        commentText: `Aufgabe aufgenommen: **AT-1 – ${TASK_NAME}**. Die Umsetzung läuft im Aufgaben-Workflow.\n\n${TASK_LINK}`,
    },
    {
        id: 'card',
        card: [
            {
                id: `chat/${PROJECT_ID}/${TASK_ID}/c-${now - 90000}`,
                userId: 'someone-else',
                kind: 'chat',
                projectId: PROJECT_ID,
                chatId: 'anna',
                sourceProjectId: PROJECT_ID,
                projectName: 'Demo Product',
                created: now - 90000,
                path: '/',
                content: {
                    version: 1,
                    objectType: 'tasks',
                    objectName: TASK_NAME,
                    preview: '💬 Claude needs your input before continuing.',
                    actorName: 'Demo CTO',
                },
            },
        ],
    },
    {
        id: 'vm-notice',
        commentText: [
            `💬 Claude braucht deine Antwort zu AT-1 „${TASK_NAME}“, bevor es weitergeht.`,
            '',
            '• AT-1 (Ein-Klick-Löschen): Soll das × in Rich-Text-Feldern alles im Feld leeren?',
            '• AT-1 Umfang: Wie breit soll der erste MR ausrollen?',
            '',
            `Antworte im Task-Chat: ${TASK_LINK}`,
        ].join('\n'),
        replyTarget: { projectId: PROJECT_ID, objectType: 'tasks', objectId: TASK_ID, reason: 'vm_input' },
    },
]

const assistant = { uid: 'cto', displayName: 'Demo CTO', photoURL50: '', isAssistant: true }

function AnnaOnly() {
    const [popup, setPopup] = useState(null)
    const stage = useRef(null)
    useWorkspaceViewportOwner(stage, true, false)
    // Closing is AT-3244's subject (browser-tests/at3244); here it only resets between steps.
    window.__closePopup = () => setPopup(null)
    const origin = window.__shellOrigin || window.location.origin
    // AnnaShell.interceptLink, with the real helpers.
    const onClickCapture = event => {
        const anchor = event.target.closest?.('a[href]')
        // `anchor.href` is resolved against the page: in the shell a relative link reads
        // `capacitor://localhost/...`, which this page (served over http) has to supply itself.
        const href = anchor && (window.__shellOrigin ? new URL(anchor.getAttribute('href'), origin).href : anchor.href)
        const path = anchor && resolveAnnaLink(href, origin, getAppLinkOrigin())
        window.__taps = [...(window.__taps || []), { href: anchor?.getAttribute('href') || null, path: path || null }]
        if (!path) return
        event.preventDefault()
        event.stopPropagation()
        const activityCard = anchor.hasAttribute('data-anna-activity-link')
        const replyPath = anchor.closest('[data-anna-reply-path]')?.getAttribute('data-anna-reply-path') || ''
        const target = getAnnaChatPopupTarget(path, { activityCard, replyPath })
        if (target) {
            window.__popupOpened = [...(window.__popupOpened || []), target]
            setPopup(target)
        } else {
            // Anna opens it beside the chat (or in the App view): visible, unlike the hidden app.
            window.__annaOpened = [...(window.__annaOpened || []), path]
        }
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
                                    {MESSAGES.map(message =>
                                        message.card ? (
                                            <div key={message.id} data-case={message.id}>
                                                <AnnaActivityGroup
                                                    notices={message.card}
                                                    unread={true}
                                                    context={{ projectId: PROJECT_ID, assistantName: 'Demo CTO' }}
                                                    onMarkRead={async () => {}}
                                                />
                                            </div>
                                        ) : (
                                            <article
                                                key={message.id}
                                                data-case={message.id}
                                                data-anna-reply-path={getAnnaReplyPath(message) || undefined}
                                                className={getAnnaMessageClassName({ own: false })}
                                            >
                                                <AnnaMessageBody
                                                    messageId={message.id}
                                                    projectId={PROJECT_ID}
                                                    commentText={message.commentText}
                                                    chat={{ id: 'anna', projectId: PROJECT_ID, type: 'topics' }}
                                                    objectType="topics"
                                                    creatorData={assistant}
                                                    isLoading={false}
                                                    assistantId="cto"
                                                    creatorId="cto"
                                                    containerStyle={{ margin: 0, padding: 0 }}
                                                />
                                            </article>
                                        )
                                    )}
                                </section>
                            </div>
                        </div>
                    </div>
                    <div className="anna-divider" />
                    <div className="anna-stage" ref={stage} aria-hidden="true" />
                </div>
            </div>
            {popup && (
                <TaskChatPopup
                    projectId={popup.projectId}
                    objectType={popup.objectType}
                    objectId={popup.objectId}
                    onClose={() => setPopup(null)}
                    onOpenChat={() => setPopup(null)}
                />
            )}
        </>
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
                <AnnaOnly />
            </Provider>
        )
        window.harnessReady = true
    })
