/**
 * People variant of the "Anna on top" sidebar.
 *
 * Mounts the REAL logged-in sidebar (`LoggedUserSidebarBody`) and the REAL Settings → Customizations
 * screen with the real redux store, for a project with members, assistants, a contact with open tasks
 * and a workstream. Nothing talks to Firebase: the harness env has no project, and run.js aborts every
 * request that is not to its own server.
 */
import 'setimmediate'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { View } from 'react-native'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { navigateToAllProjectsTasks, setNavigationRoute, setSelectedSidebarTab } from '../../redux/actions'
import { initFirebase } from '../../utils/backends/firestore'
import { setColorModePreference } from '../../Themes/colorMode'
import { setLanguage } from '../../i18n/TranslationService'
import { colors } from '../../components/styles/global'
import LoggedUserSidebarBody from '../../components/SidebarMenu/LoggedUserSidebar/LoggedUserSidebarBody'
import Customizations from '../../components/SettingsView/Customizations/Customizations'
import { AnnaSidebarModeContext } from '../../components/Anna/AnnaShellSidebarContext'

// Placeholder config only (browser-tests/env.harness): there is no project to reach, and run.js aborts
// every request that leaves the harness server.
initFirebase()

const PROJECT_ID = 'proj-product'
const project = {
    id: PROJECT_ID,
    index: 0,
    name: 'Alldone Product',
    color: '#E969A8',
    userIds: ['user-1', 'user-2', 'user-3'],
    globalAssistantIds: ['anna'],
    usersData: { 'user-1': {}, 'user-2': {}, 'user-3': {} },
    isTemplate: false,
    isGuide: false,
}

let root = null
const ANNA = { chatShown: false, onLeaveChat: () => {} }

const Harness = ({ withSettings, expanded }) => (
    <View nativeID="frame" style={{ flexDirection: 'row', backgroundColor: colors.Surface }}>
        <View nativeID="sidebar" style={{ width: expanded ? 263 : 56, height: 760 }}>
            {/* What AnnaShell provides on desktop. */}
            <AnnaSidebarModeContext.Provider value={ANNA}>
                <LoggedUserSidebarBody navigation={{}} expanded={expanded} scrollView={{ current: null }} />
            </AnnaSidebarModeContext.Provider>
        </View>
        {withSettings && (
            <View nativeID="settings" style={{ width: 1000, paddingHorizontal: 24 }}>
                <Customizations />
            </View>
        )}
    </View>
)

const person = (uid, displayName, role) => ({ uid, displayName, role, photoURL: '', lastVisitBoard: {} })
const assistant = (uid, displayName) => ({
    uid,
    displayName,
    photoURL50: '',
    temperature: 'TEMPERATURE_NORMAL',
    lastVisitBoard: {},
})

window.__render = async ({
    stored,
    tab = 'ROOT_TASKS',
    route = tab,
    allProjects = false,
    expanded = true,
    maxPeople = 0,
    language = 'de',
    mode = 'light',
    withSettings = false,
}) => {
    setLanguage(language)
    setColorModePreference(mode)
    const user = {
        uid: 'user-1',
        displayName: 'Test User',
        email: 'test@example.test',
        photoURL: '',
        photoURL50: '',
        photoURL300: '',
        defaultProjectId: PROJECT_ID,
        projectIds: [PROJECT_ID],
        realProjectIds: [PROJECT_ID],
        realTemplateProjectIds: [],
        realGuideProjectIds: [],
        realArchivedProjectIds: [],
        realSharedProjectIds: [],
        archivedProjectIds: [],
        templateProjectIds: [],
        guideProjectIds: [],
        isAnonymous: false,
        themeName: 'modern',
        language,
        premium: { status: 'free' },
        sidebarExpanded: expanded,
        numberUsersSidebar: maxPeople,
        ...(stored === undefined ? {} : { sidebarNavigationMode: stored }),
    }
    store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
    store.dispatch({
        type: 'Set anonymous sesion data',
        project: { ...project },
        users: [user, person('user-2', 'Alex Test', 'Developer'), person('user-3', 'Kim Test', 'Designer')],
        workstreams: [{ uid: 'ws@default', displayName: 'Workstream Test', lastVisitBoard: {} }],
        contacts: [
            { uid: 'c1', displayName: 'Contact Test', recorderUserId: 'user-1', openTasksAmount: 3, photoURL: '' },
        ],
        assistants: [assistant('cto', 'Alldone CTO')],
        globalAssistants: [assistant('anna', 'Anna'), assistant('other', 'Elsewhere Assistant')],
        administratorUser: { uid: 'admin' },
    })
    store.dispatch([setSelectedSidebarTab(tab), setNavigationRoute(route)])
    if (allProjects) store.dispatch(navigateToAllProjectsTasks())
    if (root) root.unmount()
    root = createRoot(document.getElementById('root'))
    root.render(
        <Provider store={store}>
            <Harness withSettings={withSettings} expanded={expanded} />
        </Provider>
    )
    await new Promise(resolve => setTimeout(resolve, 400))
    return window.__measure()
}

window.__measure = () => {
    const text = id => document.getElementById(id)?.innerText || ''
    const state = store.getState()
    return {
        people: [...document.querySelectorAll('[aria-label="sidebar-user-item"]')].map(node => ({
            id: node.id.split('@').slice(1).join('@'),
            background: getComputedStyle(node.firstElementChild).backgroundColor,
        })),
        sidebarText: text('sidebar'),
        settingsText: text('settings'),
        currentUserId: state.currentUser.uid,
        tab: state.selectedSidebarTab,
    }
}

window.__ready = true
