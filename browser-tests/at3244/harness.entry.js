/**
 * AT-3244 browser harness: a notification that asks for an answer opens the task's comment popup in
 * place.
 *
 * `?view=anna` (default): Anna only, as a desktop shows it. The REAL `AnnaActivityGroup` (with the
 * real `anna.css`) for a task chat that waits for the user and for a task change, Anna's VM notice
 * with its structured `replyTarget` and the ordinary "follow it here" link. The click is decided by
 * the REAL `annaReplyTarget` helpers AnnaShell uses (the resolve/present plumbing around them is
 * pinned by AnnaShell.test.js); a click that would navigate is only recorded in `window.__navigated`.
 * The popup is the REAL `TaskChatPopup` → `RichCommentModal` → `CommentsList` → `VmInteractionCard`.
 *
 * `?view=row`: a task row's REAL `TaskExecutionStatusChip` in "Waiting for you", whose press opens
 * the same popup.
 *
 * `?mode=dark|light`, `?phone=1` (390px, the popup becomes the bottom sheet).
 * Synthetic data only; run.js aborts every request that leaves the local server.
 */
import 'setimmediate'
import React, { useRef, useState } from 'react'
import { View, Text } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import { setColorModePreference } from '../../Themes/colorMode'
import '../../components/Anna/anna.css'
import { ANNA_THEME_VARIABLES } from '../../components/Anna/annaThemeVariables'
import { AnnaActivityGroup } from '../../components/Anna/AnnaActivityNotice'
import { getAnnaMessageClassName } from '../../components/Anna/annaMessageBubble'
import { getAnnaReplyPath, opensInTaskChatPopup, parseTaskChatPath } from '../../components/Anna/annaReplyTarget'
import { resolveAnnaLink } from '../../components/Anna/annaNavigation'
import TaskChatPopup from '../../components/UIComponents/FloatModals/RichCommentModal/TaskChatPopup'
import { TaskExecutionStatusChip } from '../../components/Tags/TaskExecutionStatusTag'
import { useWorkspaceViewportOwner } from '../../hooks/useWorkspaceViewport'
import { colors } from '../../components/styles/global'
import { setLanguage } from '../../i18n/TranslationService'
import AllDoneFont from '../../assets/fonts/alldone.ttf'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'

const params = new URLSearchParams(window.location.search)
const MODE = params.get('mode') === 'light' ? 'light' : 'dark'
const VIEW = params.get('view') || 'anna'
setColorModePreference(MODE)
setLanguage('de')

const style = document.createElement('style')
style.textContent = [
    `@font-face{font-family:Roboto-Regular;src:url('${regular}')}`,
    `@font-face{font-family:Roboto-Medium;src:url('${medium}')}`,
    'html,body,#root{font-family:Roboto-Regular,Arial,sans-serif}',
    '#firebase-emulator-warning,.firebase-emulator-warning{display:none!important}',
    '.h-chip{display:inline-flex;align-items:center;gap:4px;padding:0 8px;border-radius:12px;background:var(--anna-accent-soft,#e6efff);color:var(--anna-accent-text,#0c66ff);text-decoration:none}',
    '.h-nav{position:fixed;left:8px;bottom:8px;z-index:20000;font:12px Arial;background:#fff;color:#000;padding:4px 6px;border-radius:4px}',
].join('\n')
document.head.append(style)

const PROJECT_ID = 'proj-1'
const TASK_ID = 'task-1'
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

const now = Date.now()
const TASK_CHAT = `/projects/${PROJECT_ID}/tasks/${TASK_ID}/chat`
const TASK_LINK = `https://my.alldone.app${TASK_CHAT}`
const card = (kind, created, content) => ({
    id:
        kind === 'chat'
            ? `chat/${PROJECT_ID}/${TASK_ID}/c-${created}`
            : `feed/${PROJECT_ID}/tasks/${TASK_ID}/f-${created}`,
    // Not the logged user: the card renders from its saved content and never reads Firestore.
    userId: 'someone-else',
    kind,
    projectId: PROJECT_ID,
    chatId: 'anna',
    sourceProjectId: PROJECT_ID,
    projectName: 'Demo Product',
    created,
    path: '/',
    content: { version: 1, objectType: 'tasks', ...content },
})
const TASK_NAME = 'Assistant-Taskkarten: Aktionen kompakter gestalten'
const waitingCard = [
    card('chat', now - 120000, {
        objectName: TASK_NAME,
        preview: '💬 Claude needs your input before continuing.',
        actorName: 'Demo CTO',
    }),
    card('chat', now - 60000, {
        objectName: TASK_NAME,
        preview: '💬 Claude needs your input before continuing.',
        actorName: 'Demo CTO',
    }),
]
const changeCard = [
    card('feed', now - 30000, { objectName: TASK_NAME, actorName: 'Demo CTO', entryText: 'checked task as Done' }),
]

const MESSAGES = [
    ...Array.from({ length: 8 }, (_, index) => ({
        id: `older-${index}`,
        own: index % 2 === 0,
        text:
            index % 2 === 0
                ? `Frühere Nachricht ${index + 1}: Bitte plane die nächsten Schritte für die Taskkarten.`
                : `Antwort ${index + 1}: Ich habe die Punkte notiert und kümmere mich darum.`,
    })),
    {
        id: 'follow',
        text: 'Die Umsetzung läuft in AT-1. Hier geht es mit AT-1 weiter:',
        link: TASK_LINK,
    },
    { card: waitingCard, unread: true, id: 'waiting-card' },
    {
        id: 'vm-notice',
        text: '💬 Claude braucht deine Antwort zu AT-1 „Assistant-Taskkarten“, bevor es weitergeht.\n\n• Sollen „Verschieben“ und „Erledigt“ nebeneinander stehen?\n\nAntworte im Task-Chat:',
        link: TASK_LINK,
        replyTarget: { projectId: PROJECT_ID, objectType: 'tasks', objectId: TASK_ID, reason: 'vm_input' },
    },
    { card: changeCard, unread: false, id: 'change-card' },
]

function AnnaMessage({ message }) {
    const replyPath = getAnnaReplyPath(message)
    return (
        <article
            data-case={message.id}
            data-anna-reply-path={replyPath || undefined}
            className={getAnnaMessageClassName({ own: !!message.own })}
        >
            <div className="anna-message-answer">
                <p style={{ margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                    {message.text}{' '}
                    {message.link && (
                        <a className="h-chip" href={message.link} data-case-link={message.id}>
                            💬 AT-1 Assistant-Taskkarten…
                        </a>
                    )}
                </p>
            </div>
        </article>
    )
}

// AnnaShell.interceptLink's decision, with the real helpers; navigation is only recorded.
function useReplyClicks(openPopup) {
    return event => {
        const anchor = event.target.closest?.('a[href]')
        const path = anchor && resolveAnnaLink(anchor.href, window.location.origin)
        if (!path) return
        event.preventDefault()
        event.stopPropagation()
        const activityCard = anchor.hasAttribute('data-anna-activity-link')
        const replyPath = anchor.closest('[data-anna-reply-path]')?.getAttribute('data-anna-reply-path') || ''
        if (opensInTaskChatPopup(path, { activityCard, replyPath })) {
            const target = parseTaskChatPath(path)
            openPopup({ projectId: target.projectId, taskId: target.objectId })
        } else {
            window.__navigated = [...(window.__navigated || []), path]
            document.getElementById('nav').textContent = `Navigation (unverändert): ${path}`
        }
    }
}

function AnnaOnly() {
    const [popup, setPopup] = useState(null)
    const stage = useRef(null)
    // Anna only on a desktop: the hidden Alldone stage still publishes the workspace viewport,
    // exactly as AnnaShell's useWorkspaceViewportOwner(…, visible=false) does.
    useWorkspaceViewportOwner(stage, true, false)
    const onClickCapture = useReplyClicks(target => {
        window.__popupOpened = [...(window.__popupOpened || []), target]
        setPopup(target)
    })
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
                                                    unread={message.unread}
                                                    context={{ projectId: PROJECT_ID, assistantName: 'Demo CTO' }}
                                                    onMarkRead={async () => {}}
                                                />
                                            </div>
                                        ) : (
                                            <AnnaMessage key={message.id} message={message} />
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
                    taskId={popup.taskId}
                    onClose={() => {
                        window.__popupClosed = (window.__popupClosed || 0) + 1
                        setPopup(null)
                    }}
                    onOpenChat={path => {
                        window.__navigated = [...(window.__navigated || []), path]
                        setPopup(null)
                    }}
                />
            )}
            <div className="h-nav" id="nav" />
        </>
    )
}

function TaskRow() {
    const [open, setOpen] = useState(false)
    return (
        <View style={{ padding: 24, backgroundColor: colors.Surface, minHeight: '100vh' }}>
            <View
                testID="task-row"
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingVertical: 12,
                    paddingHorizontal: 8,
                    borderRadius: 4,
                    backgroundColor: colors.Surface,
                }}
            >
                <TaskExecutionStatusChip
                    projectId={PROJECT_ID}
                    task={{ id: TASK_ID }}
                    session={{ status: 'paused', lastRunStatus: 'awaiting_user', blockedByCorrelationId: 'job-1' }}
                    onAnswer={() => {
                        window.__popupOpened = [
                            ...(window.__popupOpened || []),
                            { projectId: PROJECT_ID, taskId: TASK_ID },
                        ]
                        setOpen(true)
                    }}
                />
                <Text style={{ color: colors.Text01, fontSize: 16 }}>{TASK_NAME}</Text>
            </View>
            {open && (
                <TaskChatPopup
                    projectId={PROJECT_ID}
                    taskId={TASK_ID}
                    onClose={() => {
                        window.__popupClosed = (window.__popupClosed || 0) + 1
                        setOpen(false)
                    }}
                />
            )}
        </View>
    )
}

new FontFace('alldone', `url(${AllDoneFont})`)
    .load()
    .then(font => document.fonts.add(font))
    .catch(() => {})
    .finally(() => {
        initFirebase(() => {})
        createRoot(document.getElementById('root')).render(
            <Provider store={store}>{VIEW === 'row' ? <TaskRow /> : <AnnaOnly />}</Provider>
        )
        window.harnessReady = true
    })
