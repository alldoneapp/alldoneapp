/**
 * AT-3252 browser harness: an Anna activity card about a chat topic (the Daily Briefing) opens the
 * topic's comment popup in place instead of the topic's detail view.
 *
 * Anna only, as a desktop shows it, with the cards of the report: a task card, the Daily Briefing
 * card ("💬 Antwort"), the same topic as a card saved before its type was known, and a note card.
 * All are the REAL `AnnaActivityGroup` with the real `anna.css`. The click is decided by the REAL
 * `getAnnaChatPopupTarget` that `AnnaShell.present` uses, with the same inputs: the object type the
 * target check read (`resolveAnnaActivityPath`, stubbed here with the chat object types of the
 * harness because Firestore is unreachable; `?offline=1` makes it answer "could not tell") and the
 * card's own type badge. The resolve/present plumbing around it is pinned by the AT-3252 block of
 * AnnaShell.test.js. A click that would navigate is only recorded in `window.__navigated`.
 * The popup is the REAL `TaskChatPopup` → `RichCommentModal` → `CommentsList` with `objectType:
 * 'topics'`.
 *
 * `?mode=dark|light`. Synthetic data only; run.js aborts every request that leaves the local server.
 */
import 'setimmediate'
import React, { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import { setColorModePreference } from '../../Themes/colorMode'
import '../../components/Anna/anna.css'
import { ANNA_THEME_VARIABLES } from '../../components/Anna/annaThemeVariables'
import { AnnaActivityGroup } from '../../components/Anna/AnnaActivityNotice'
import { getAnnaChatPopupTarget } from '../../components/Anna/annaReplyTarget'
import { resolveAnnaLink } from '../../components/Anna/annaNavigation'
import TaskChatPopup from '../../components/UIComponents/FloatModals/RichCommentModal/TaskChatPopup'
import { useWorkspaceViewportOwner } from '../../hooks/useWorkspaceViewport'
import { setLanguage } from '../../i18n/TranslationService'
import AllDoneFont from '../../assets/fonts/alldone.ttf'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'
import { HARNESS_PROJECT_ID as PROJECT_ID, HARNESS_TOPIC_ID as TOPIC_ID } from './topicLeaf'

const params = new URLSearchParams(window.location.search)
const MODE = params.get('mode') === 'light' ? 'light' : 'dark'
const OFFLINE = params.get('offline') === '1'
setColorModePreference(MODE)
setLanguage('de')

const style = document.createElement('style')
style.textContent = [
    `@font-face{font-family:Roboto-Regular;src:url('${regular}')}`,
    `@font-face{font-family:Roboto-Medium;src:url('${medium}')}`,
    'html,body,#root{font-family:Roboto-Regular,Arial,sans-serif}',
    '#firebase-emulator-warning,.firebase-emulator-warning{display:none!important}',
    '.h-nav{position:fixed;left:8px;bottom:8px;z-index:20000;font:12px Arial;background:#fff;color:#000;padding:4px 6px;border-radius:4px}',
].join('\n')
document.head.append(style)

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

// The chat object types `resolveAnnaActivityPath` would read (`chatObjects/{p}/chats/{id}.type`).
const CHAT_OBJECT_TYPES = { [TOPIC_ID]: 'topics' }
const resolveTarget = async path => {
    if (OFFLINE) return { path }
    const match = path.match(/^\/projects\/[^/]+\/chats\/([^/]+)\/chat$/)
    return match && CHAT_OBJECT_TYPES[match[1]] === 'topics' ? { path, objectType: 'topics' } : { path }
}

const now = Date.now()
const notice = (kind, objectType, objectId, created, content) => ({
    id:
        kind === 'chat'
            ? `chat/${PROJECT_ID}/${objectId}/c-${created}`
            : `feed/${PROJECT_ID}/${objectType}/${objectId}/f-${created}`,
    // Not the logged user: the card renders from its saved content and never reads Firestore.
    userId: 'someone-else',
    kind,
    projectId: PROJECT_ID,
    chatId: 'anna',
    sourceProjectId: PROJECT_ID,
    projectName: 'Demo Product',
    created,
    path: '/',
    content: { version: 1, ...(objectType ? { objectType } : {}), ...content },
})
const BRIEFING_TITLE = 'Daily Briefing (10. Dezember 2026)'
const BRIEFING_PREVIEW =
    '☀️ Guten Morgen! Das ist seit dem letzten Briefing rund um deine Projekte passiert (2 Projekte): Demo Product - Beispiel-Behörde veröffentlicht Arbeitspapier zu KI-Agenten: Ein synthetischer Eintrag für den Test.'
const CARDS = [
    {
        id: 'task-card',
        unread: true,
        notices: [
            notice('feed', 'tasks', 'task-1', now - 50 * 60000, {
                objectName: 'Demo Digest: Review issue #1',
                preview: 'Synthetischer Digest: Einträge für das Demo-Projekt prüfen.',
                actorName: 'Demo Agent',
                entryText: 'Aufgabe auf „Offen“ gesetzt',
            }),
        ],
    },
    {
        id: 'briefing-card',
        unread: false,
        notices: [
            notice('chat', 'topics', TOPIC_ID, now - 5 * 60000, {
                objectName: BRIEFING_TITLE,
                preview: BRIEFING_PREVIEW,
                actorName: 'Demo CTO',
            }),
        ],
    },
    {
        // The same topic saved before its thread type was known: the card shows "chat".
        id: 'briefing-card-untyped',
        unread: false,
        notices: [
            notice('chat', null, TOPIC_ID, now - 4 * 60000, {
                objectName: BRIEFING_TITLE,
                preview: BRIEFING_PREVIEW,
                actorName: 'Demo CTO',
            }),
        ],
    },
    {
        id: 'note-card',
        unread: true,
        notices: [
            notice('feed', 'notes', 'note-1', now - 60000, {
                objectName: 'Growth Log',
                actorName: 'Growth Lead',
                entryText: 'Notiz aktualisiert',
            }),
        ],
    },
]

// AnnaShell.interceptLink + present's decision, with the real helper; navigation is only recorded.
function useCardClicks(openPopup) {
    return event => {
        const anchor = event.target.closest?.('a[href]')
        const path = anchor && resolveAnnaLink(anchor.href, window.location.origin)
        if (!path) return
        event.preventDefault()
        event.stopPropagation()
        const activityCard = anchor.hasAttribute('data-anna-activity-link')
        const cardType = activityCard
            ? anchor.querySelector('[data-anna-activity-type]')?.getAttribute('data-anna-activity-type') || ''
            : ''
        resolveTarget(path).then(resolved => {
            const target = getAnnaChatPopupTarget(resolved.path, {
                activityCard,
                replyPath: '',
                cardType,
                objectType: resolved.objectType || '',
            })
            if (target) openPopup(target)
            else {
                window.__navigated = [...(window.__navigated || []), resolved.path]
                document.getElementById('nav').textContent = `Navigation: ${resolved.path}`
            }
        })
    }
}

function AnnaOnly() {
    const [popup, setPopup] = useState(null)
    const stage = useRef(null)
    useWorkspaceViewportOwner(stage, true, false)
    const onClickCapture = useCardClicks(target => {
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
                                    {CARDS.map(card => (
                                        <div key={card.id} data-case={card.id}>
                                            <AnnaActivityGroup
                                                notices={card.notices}
                                                unread={card.unread}
                                                context={{ projectId: PROJECT_ID, assistantName: 'Demo CTO' }}
                                                onMarkRead={async () => {}}
                                            />
                                        </div>
                                    ))}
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
                    onClose={() => {
                        window.__popupClosed = (window.__popupClosed || 0) + 1
                        setPopup(null)
                    }}
                    onOpenChat={path => {
                        window.__openChat = [...(window.__openChat || []), path]
                        setPopup(null)
                    }}
                />
            )}
            <div className="h-nav" id="nav" />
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
