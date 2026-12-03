/**
 * AT-3212 browser harness: "Nachfass-Erinnerung öffnen" under the "… hat geantwortet. Die
 * Nachfass-Erinnerung für diese E-Mail ist erledigt." comment.
 *
 * Mounts the REAL comment popover list (`CommentsList` -> `Comment`, the popover of the SM-496
 * screenshot) and the REAL thread renderer (`MessageItemBody`, task chat tab / chat view), each with
 * the real `EmailFollowUpReminderLink`. Synthetic data only; the task read and the navigation are
 * recorded leaves (see setup.js).
 */
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { createStore } from 'redux'
import CommentsList from '../../components/UIComponents/FloatModals/RichCommentModal/CommentsList'
import MessageItemBody from '../../components/ChatsView/ChatDV/EditorView/MessageItemBody'
import { colors } from '../../components/styles/global'
import { setColorModePreference } from '../../Themes/colorMode'
import font from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'
import icons from '../../assets/fonts/alldone.ttf'

const params = new URLSearchParams(window.location.search)
const scene = params.get('scene') || 'popover-sm496'
const viewer = params.get('viewer') || 'karsten'
setColorModePreference(params.get('mode') === 'dark' ? 'dark' : 'light')

const style = document.createElement('style')
style.textContent = `@font-face{font-family:Roboto-Regular;src:url('${font}')} @font-face{font-family:Roboto-Medium;src:url('${medium}')} @font-face{font-family:alldone;src:url('${icons}')} html,body,#root{margin:0;font-family:Roboto-Regular,Arial}`
document.head.append(style)

const PROJECT = 'steercom'
// What the viewer's Firestore read of each task returns (backendLeaf.js).
const ownerOnly = { userId: 'karsten', isPublicFor: ['karsten'], isPrivate: true }
window.harnessTasks = {
    // SM-496: the email task was REUSED as the reminder and stays open (the reply needs an answer).
    [`${PROJECT}/sm-496`]: {
        id: 'sm-496',
        name: 'Reply to Carsten: Zusage zum Donnerstagabend',
        ...ownerOnly,
        done: false,
    },
    // A reminder task created for the follow-up and completed by the reply.
    [`${PROJECT}/emailFollowUp_abc`]: {
        id: 'emailFollowUp_abc',
        name: 'Nachfassen bei Anna',
        ...ownerOnly,
        done: true,
        inDone: true,
    },
    [`${PROJECT}/denied-task`]: 'denied',
}

const now = Date.now()
const CLEARED = who => `${who} hat geantwortet. Die Nachfass-Erinnerung für diese E-Mail ist erledigt.`
const cleared = (id, who, reference, minutesAgo = 1) => ({
    id,
    creatorId: 'karsten',
    lastChangeDate: now - minutesAgo * 60000,
    commentText: CLEARED(who),
    ...(reference !== undefined ? { emailFollowUpReminder: reference } : {}),
})

const SM496 = [
    cleared('cleared', 'Carsten Leminsky', { projectId: PROJECT, taskId: 'sm-496' }),
    {
        id: 'email',
        creatorId: 'anna',
        fromAssistant: true,
        lastChangeDate: now - 60000,
        commentText:
            'Carsten Leminsky (Thu, 3 Dec 2026 20:46:27 +0000): Carsten korrigiert den Termin auf den 7. Januar und schlägt ein Treffen in Karstens Nähe vor.',
    },
    {
        id: 'sent',
        creatorId: 'karsten',
        lastChangeDate: now - 120000,
        commentText: 'Moin, Ja sehr gerne - also das wäre dann am Donnerstag den 10.12. oder?',
    },
]

const CASES = [
    cleared('done', 'Anna Smith', { projectId: PROJECT, taskId: 'emailFollowUp_abc' }, 1),
    cleared('legacy', 'Bob Legacy', undefined, 2),
    cleared('missing', 'Clara Gone', { projectId: PROJECT, taskId: 'deleted-task' }, 3),
    cleared(
        'ambiguous',
        'Dan Twice',
        [
            { projectId: PROJECT, taskId: 'sm-496' },
            { projectId: PROJECT, taskId: 'emailFollowUp_abc' },
        ],
        4
    ),
    cleared('denied', 'Eve Private', { projectId: PROJECT, taskId: 'denied-task' }, 5),
]

window.popoverClosed = 0

function Popover({ comments, title }) {
    return (
        <div data-ad-popup="true" style={{ background: colors.Secondary400, padding: 16, minHeight: '100vh' }}>
            <div style={{ color: '#fff', font: '15px Roboto-Medium,Arial', marginBottom: 16 }}>{title}</div>
            <div id="comment-list">
                <CommentsList
                    projectId={PROJECT}
                    objectType="tasks"
                    objectId="sm-496"
                    comments={comments}
                    archivingEmailKeys={[]}
                    archivedEmailKeys={[]}
                    onNavigateAway={() => {
                        window.popoverClosed += 1
                    }}
                />
            </div>
        </div>
    )
}

function Thread() {
    const message = SM496[0]
    return (
        <div style={{ background: colors.Surface, padding: 16, minHeight: '100vh' }}>
            <div style={{ font: '15px Roboto-Medium,Arial', color: colors.Text01, marginBottom: 12 }}>
                SM-496 · Chat
            </div>
            <div style={{ font: '14px Roboto-Medium,Arial', color: colors.Text02, marginLeft: 36 }}>Karsten Wysk</div>
            <div id="thread-message">
                <MessageItemBody
                    messageId={message.id}
                    projectId={PROJECT}
                    commentText={message.commentText}
                    chat={{ id: 'sm-496', type: 'tasks' }}
                    creatorData={{ displayName: 'Karsten Wysk' }}
                    objectType="tasks"
                    emailFollowUpReminder={message.emailFollowUpReminder}
                />
            </div>
        </div>
    )
}

const viewers = {
    karsten: { uid: 'karsten', isAnonymous: false, projectIds: [PROJECT] },
    teammate: { uid: 'teammate', isAnonymous: false, projectIds: [PROJECT] },
}

createRoot(document.getElementById('root')).render(
    <Provider
        store={createStore(() => ({
            smallScreenNavigation: false,
            dateFormat: 'DD.MM.YYYY',
            loggedUser: viewers[viewer],
        }))}
    >
        {scene === 'thread' ? (
            <Thread />
        ) : scene === 'popover-cases' ? (
            <Popover comments={CASES} title="Fälle: erledigt · alt · gelöscht · mehrdeutig · kein Zugriff" />
        ) : (
            <Popover comments={SM496} title="SM-496 · Reply to Carsten: Zusage zum Donnerstagabend" />
        )}
    </Provider>
)
window.harnessReady = true
