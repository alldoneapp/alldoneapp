/**
 * AT-3355 browser harness: the real `RootView` (sidebar, top bar, `MainViewsContainer` with its scroll
 * container) on the Chats tab, filled with synthetic unread emails of three projects.
 * `?project=<index>` selects one project, `?filter=all` leaves the Unread filter off, `?mode=dark`,
 * `?expanded` expands the sidebar. run.js aborts every request that leaves the local server.
 */
import 'setimmediate'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import {
    hideWebSideBar,
    setChatNotificationsInProject,
    setChatsUnreadOnly,
    setSelectedSidebarTab,
    switchProject,
    toggleMiddleScreen,
    toggleReallySmallScreenNavigation,
    toggleSmallScreen,
    toggleSmallScreenNavigation,
} from '../../redux/actions'
import { getResponsiveLayoutState } from '../../utils/responsiveLayout'
import { DV_TAB_ROOT_CHATS } from '../../utils/TabNavigationConstants'
import { initFirebase } from '../../utils/backends/firestore'
import { setColorModePreference } from '../../Themes/colorMode'
import { setLanguage } from '../../i18n/TranslationService'
import RootView from '../../components/RootView/RootView'
import { PROJECTS, messagesByProject } from './fixtures'
import { toNotifications } from './readStateLeaf'

const params = new URLSearchParams(window.location.search)
const MODE = params.get('mode') === 'dark' ? 'dark' : 'light'
const EXPANDED = params.has('expanded')
const UID = 'user-1'
const ids = PROJECTS.map(project => project.id)

setColorModePreference(MODE)
setLanguage('de')

const user = {
    uid: UID,
    displayName: 'Karsten Demo',
    email: 'demo@example.test',
    photoURL: '',
    photoURL50: '',
    photoURL300: '',
    language: 'de',
    colorMode: MODE,
    sidebarExpanded: EXPANDED,
    defaultProjectId: ids[0],
    projectIds: ids,
    realProjectIds: ids,
    activeProjects: ids,
    inactiveProjects: [],
    templateProjectIds: [],
    realTemplateProjectIds: [],
    archivedProjectIds: [],
    realArchivedProjectIds: [],
    guideProjectIds: [],
    realGuideProjectIds: [],
    unlockedKeysByGuides: [],
    isAnonymous: false,
    premium: { status: 'premium' },
    gold: 28597,
    xp: 0,
    level: 1,
    workflow: {},
    workstreams: {},
    statisticsData: {},
    noticeAboutTheBotBehavior: true,
}

try {
    initFirebase(() => {})
} catch (error) {
    console.warn('initFirebase skipped in harness:', error?.message)
}

store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
PROJECTS.forEach(({ id, name, color }, index) => {
    store.dispatch({
        type: 'Set project initial data',
        project: {
            id,
            name,
            color,
            isShared: false,
            isTemplate: false,
            parentTemplateId: null,
            userIds: [UID],
            globalAssistantIds: [],
            assistantId: '',
            workstreamIds: [],
            lastChatActionDate: 1000 - index,
            sortIndexByUser: { [UID]: 1000 - index },
        },
        users: [user],
        workstreams: [],
        contacts: [],
        assistants: [],
    })
    store.dispatch(
        setChatNotificationsInProject(
            id,
            toNotifications(
                id,
                messagesByProject[id].map(message => message.id)
            )
        )
    )
})

const flags = getResponsiveLayoutState({ width: window.innerWidth, sidebarExpanded: EXPANDED, route: 'Root' })
store.dispatch([
    toggleReallySmallScreenNavigation(flags.reallySmallScreenNavigation),
    toggleSmallScreenNavigation(flags.smallScreenNavigation),
    toggleMiddleScreen(flags.isMiddleScreen),
    toggleSmallScreen(flags.smallScreen),
    setSelectedSidebarTab(DV_TAB_ROOT_CHATS),
    switchProject(params.has('project') ? Number(params.get('project')) : -1),
])
if (flags.smallScreenNavigation) store.dispatch(hideWebSideBar())
store.dispatch(setChatsUnreadOnly(params.get('filter') !== 'all'))

window.__store = store
createRoot(document.getElementById('root')).render(
    <Provider store={store}>
        <RootView navigation={{ navigate: () => {} }} />
    </Provider>
)
window.harnessReady = true
