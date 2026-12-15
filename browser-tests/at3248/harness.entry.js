/**
 * AT-3248 browser harness: the comment popup reads like every chat. Comments run oldest first, the
 * newest sits right above the composer, the composer and the footer links stay at the bottom, and
 * only the thread scrolls.
 *
 * The popup is the REAL `TaskChatPopup` (the popup Assistant Mode opens, AT-3244) → `RichCommentModal`
 * → `CommentsList` → `EditForm` with the real Quill composer, inside the real `AppPopover` (the
 * bottom sheet on a phone). `?mode=dark|light`, `?comments=<n>` (how many synthetic comments the
 * thread has). Synthetic data only; run.js aborts every request that leaves the local server.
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

function Page() {
    const [open, setOpen] = useState(false)
    return (
        <View style={{ padding: 24, backgroundColor: colors.Surface, minHeight: '100vh' }}>
            <TouchableOpacity testID="open-popup" onPress={() => setOpen(true)}>
                <Text style={{ color: colors.Text01, fontSize: 16 }}>
                    💬 Assistant-Taskkarten: Aktionen kompakter gestalten
                </Text>
            </TouchableOpacity>
            {open && (
                <TaskChatPopup
                    projectId={PROJECT_ID}
                    taskId={TASK_ID}
                    objectType={params.has('topic') ? 'topics' : 'tasks'}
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
