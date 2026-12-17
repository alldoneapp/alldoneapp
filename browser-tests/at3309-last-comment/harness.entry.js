/**
 * AT-3309 follow-up browser harness: the chat popup opened through the REAL "Last comment" row.
 *
 * The page renders the assistant line's `LastCommentArea` exactly as `AssistantLine` renders it
 * (the "Last comment" header and the card), on a project board (`?line=project`, default) or on the
 * All projects line (`?line=all`). The test clicks the card, which opens the real
 * `LastAssistantCommentWrapper` → `AppPopover` → `RichCommentModal` → `CommentsList`, with the real
 * `useGetMessages`, `useLastCommentPreview`, `useChatAutoScroll`, `useOpeningUnreadBoundary` and the
 * real redux store. Only Firestore leaves are replaced (`setup.js`): the comment listener (an
 * in-page thread with Firestore's limit/ordering/metadata, `thread.js`), the chat document, the
 * parent task, the authors and the read-clear.
 *
 * The unread state is seeded the way the chat notification listener delivers it, including the
 * `projectChatLastNotification` pointer that makes the card the red "unread" card.
 *
 * `?unread=<n>`, `?total=<n>`, `?delay=<ms>`, `?readMs=<ms>` (thread.js), `?late=1` (after opening,
 * the read message above the unread ones grows at 2.2s and a new message arrives at 2.6s and is read
 * at once; `&noarrive=1` without it), `?mode=dark|light`, `?line=project|all`. Synthetic data only;
 * run.js aborts every request that leaves the local server.
 */
import 'setimmediate'
import React from 'react'
import { View, Text } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { toggleMiddleScreen, toggleSmallScreen, toggleSmallScreenNavigation } from '../../redux/actions'
import { getResponsiveLayoutState } from '../../utils/responsiveLayout'
import { initFirebase } from '../../utils/backends/firestore'
import { setColorModePreference } from '../../Themes/colorMode'
import { appendToThread, getLastReadId, getNewest, getUnreadIds, growMessage } from './thread'
import LastCommentArea from '../../components/MyDayView/AssistantLine/LastCommentArea'
import { colors } from '../../components/styles/global'
import { setLanguage } from '../../i18n/TranslationService'
import AllDoneFont from '../../assets/fonts/alldone.ttf'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'

const params = new URLSearchParams(window.location.search)
setColorModePreference(params.get('mode') === 'light' ? 'light' : 'dark')
setLanguage('de')
const ALL_PROJECTS_LINE = params.get('line') === 'all'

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
const newest = getNewest()
const lastAssistantComment = {
    projectId: PROJECT_ID,
    objectId: TASK_ID,
    objectType: 'tasks',
    creatorId: 'cto',
    creatorType: 'assistant',
    date: newest.created,
}
const user = {
    uid: UID,
    workflow: {},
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
    noticeAboutTheBotBehavior: true,
    // The pointer the card shows when nothing is unread (the assistant's last comment).
    lastAssistantCommentData: { [PROJECT_ID]: lastAssistantComment, allProjects: lastAssistantComment },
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
if (!ALL_PROJECTS_LINE) store.dispatch({ type: 'Switch project', index: 0 })

// The screen-size flags AppNavigator seeds from the window: a phone gets the phone popup (sheet).
const responsive = getResponsiveLayoutState({ width: window.innerWidth, sidebarExpanded: false, route: 'Root' })
store.dispatch(toggleMiddleScreen(responsive.isMiddleScreen))
store.dispatch(toggleSmallScreen(responsive.smallScreen))
store.dispatch(toggleSmallScreenNavigation(responsive.smallScreenNavigation))

window.__harnessStore = store

const notification = (commentId, creatorId = 'cto') => ({
    chatId: TASK_ID,
    commentId,
    followed: true,
    date: Date.now(),
    chatType: 'tasks',
    creatorId,
    creatorType: 'assistant',
    projectId: PROJECT_ID,
})
store.dispatch({
    type: 'Set chat notifications in projects',
    projectId: PROJECT_ID,
    notifications: getUnreadIds().map(id => notification(id)),
})

// The late events start with the click on the card.
let lateStarted = false
const startLateEvents = () => {
    if (lateStarted || !params.has('late')) return
    lateStarted = true
    setTimeout(() => {
        growMessage(
            getLastReadId() || 'c1',
            'Nachgeladenes Bild über den ungelesenen Nachrichten. '.repeat(6) + '(Inhalt wächst nachträglich)'
        )
        window.__grown = true
    }, 2200)
    if (params.has('noarrive')) return
    setTimeout(() => {
        const added = appendToThread({
            creatorId: 'cto',
            fromAssistant: true,
            commentText: 'Neue Nachricht, während der Chat offen ist (darf die Position nicht verschieben).',
        })
        store.dispatch({
            type: 'Set chat notifications in projects',
            projectId: PROJECT_ID,
            notifications: [notification(added.id)],
        })
        window.__arrived = true
    }, 2600)
}
window.__startLateEvents = startLateEvents
document.addEventListener(
    'click',
    event => {
        if (event.target.closest?.('[data-testid="last-comment-card"]')) startLateEvents()
    },
    true
)

function Page() {
    return (
        <View style={{ padding: 24, backgroundColor: colors.Surface, minHeight: '100vh' }}>
            <Text style={{ color: colors.Text01, fontSize: 16, marginBottom: 8 }}>
                {ALL_PROJECTS_LINE ? 'Alle Projekte' : 'Demo Product'}
            </Text>
            {/* AssistantLine's own card around the area (its `container` style). */}
            <View
                testID="assistant-line"
                style={{ width: '100%', maxWidth: 720, backgroundColor: colors.Grey200, borderRadius: 4, padding: 12 }}
            >
                <LastCommentArea
                    withTopMargin={true}
                    useAssistantProjectContext={!ALL_PROJECTS_LINE}
                    useGlobalLatestComment={false}
                    projectOverride={ALL_PROJECTS_LINE ? undefined : store.getState().loggedUserProjects[0]}
                    assistantIdOverride={'cto'}
                    preferAssistantIdOverride={false}
                    scopeToAssistant={false}
                />
            </View>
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
            <Provider store={store}>
                <Page />
            </Provider>
        )
        window.harnessReady = true
    })
