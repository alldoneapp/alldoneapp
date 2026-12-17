/**
 * AT-3309 browser harness: a chat popup opened with unread messages opens at the first of them.
 *
 * The popup is the REAL `TaskChatPopup` → `RichCommentModal` → `CommentsList` (with the
 * "Unread messages" divider) inside the real `AppPopover` / bottom sheet, with the real
 * `useChatAutoScroll` and `useOpeningUnreadBoundary`. The unread state is the real redux
 * `projectChatNotifications`, seeded the way the chat notification listener does.
 *
 * `?unread=<n>` newest n messages unread, `?total=<n>` thread length, `?delay=<ms>` the thread loads
 * late (see messages.js), `?late=1` after opening the read message right above the unread ones grows
 * (an image settling) and a new message arrives unread and is read at once (`&noarrive=1`: no new
 * message). `?mode=dark|light`. Synthetic data only; run.js
 * aborts every request that leaves the local server.
 */
import 'setimmediate'
import React, { useState } from 'react'
import { View, Text, TouchableOpacity } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { toggleMiddleScreen, toggleSmallScreen, toggleSmallScreenNavigation } from '../../redux/actions'
import { getResponsiveLayoutState } from '../../utils/responsiveLayout'
import { initFirebase } from '../../utils/backends/firestore'
import { setColorModePreference } from '../../Themes/colorMode'
import { appendToThread, getLastReadId, getUnreadIds, growMessage } from './thread'
import TaskChatPopup from '../../components/UIComponents/FloatModals/RichCommentModal/TaskChatPopup'
import { colors } from '../../components/styles/global'
import { setLanguage } from '../../i18n/TranslationService'
import AllDoneFont from '../../assets/fonts/alldone.ttf'
import regular from '../../assets/fonts/Roboto-Regular.ttf'
import medium from '../../assets/fonts/Roboto-Medium.ttf'

const params = new URLSearchParams(window.location.search)
setColorModePreference(params.get('mode') === 'light' ? 'light' : 'dark')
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
const user = {
    uid: UID,
    workflow: params.has('workflow')
        ? { [PROJECT_ID]: { review: { description: 'Review', sortIndex: 1, reviewerUid: UID } } }
        : {},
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

// The screen-size flags AppNavigator seeds from the window: a phone gets the phone popup width.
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
    creatorType: 'user',
})
store.dispatch({
    type: 'Set chat notifications in projects',
    projectId: PROJECT_ID,
    notifications: getUnreadIds().map(id => notification(id)),
})

const startLateEvents = () => {
    if (!params.has('late')) return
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

function Page() {
    const [open, setOpen] = useState(false)
    return (
        <View style={{ padding: 24, backgroundColor: colors.Surface, minHeight: '100vh' }}>
            <TouchableOpacity
                testID="open-popup"
                onPress={() => {
                    setOpen(true)
                    startLateEvents()
                }}
            >
                <Text style={{ color: colors.Text01, fontSize: 16 }}>
                    🔴 Pop-up: ungelesene Nachrichten im Task-Chat
                </Text>
            </TouchableOpacity>
            {open && (
                <TaskChatPopup
                    projectId={PROJECT_ID}
                    taskId={TASK_ID}
                    objectType="tasks"
                    onClose={() => setOpen(false)}
                    onOpenChat={path => {
                        window.__navigated = [...(window.__navigated || []), path]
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
            <Provider store={store}>
                <Page />
            </Provider>
        )
        window.harnessReady = true
    })
