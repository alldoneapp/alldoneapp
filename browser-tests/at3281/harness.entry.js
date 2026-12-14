/**
 * AT-3281 harness — "Anna on top" is the only navigation.
 *
 * Mounts the REAL logged-in sidebar (`LoggedUserSidebarBody`) and the REAL Settings → Customizations
 * screen with the real redux store, for a logged user whose `users/{uid}.sidebarNavigationMode` holds
 * whatever `run.js` asks for (nothing, a retired 'simple' / 'advanced' pick, 'sectionsTop', garbage),
 * plus the anonymous shared-link viewer, who keeps the simple sidebar. Nothing talks to Firebase: the
 * harness env has no project, and run.js aborts every request that is not to its own server.
 */
import 'setimmediate'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { View } from 'react-native'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import { setColorModePreference } from '../../Themes/colorMode'
import { setLanguage } from '../../i18n/TranslationService'
import { colors } from '../../components/styles/global'
import LoggedUserSidebarBody from '../../components/SidebarMenu/LoggedUserSidebar/LoggedUserSidebarBody'
import Customizations from '../../components/SettingsView/Customizations/Customizations'
import { ANONYMOUS_USER_DATA } from '../../utils/SharedHelper'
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
    userIds: ['user-1'],
    globalAssistantIds: [],
    isTemplate: false,
    isGuide: false,
}

let root = null
const ANNA = { name: 'Anna', photo: '', chatShown: false, onOpenChat: () => {}, onLeaveChat: () => {} }

const Harness = ({ withSettings }) => (
    <View nativeID="frame" style={{ flexDirection: 'row', backgroundColor: colors.Surface }}>
        <View nativeID="sidebar" style={{ width: 263, height: 760, backgroundColor: '#091E42' }}>
            {/* What AnnaShell provides on desktop; the button draws only inside it. */}
            <AnnaSidebarModeContext.Provider value={ANNA}>
                <LoggedUserSidebarBody navigation={{}} expanded scrollView={{ current: null }} />
            </AnnaSidebarModeContext.Provider>
        </View>
        {withSettings && (
            <View nativeID="settings" style={{ width: 1000, paddingHorizontal: 24 }}>
                <Customizations />
            </View>
        )}
    </View>
)

window.__render = async ({ stored, anonymous = false, language = 'de', mode = 'light', withSettings = true }) => {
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
        sidebarExpanded: true,
        ...(stored === undefined ? {} : { sidebarNavigationMode: stored }),
        ...(anonymous ? ANONYMOUS_USER_DATA : {}),
    }
    store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
    store.dispatch({
        type: 'Set anonymous sesion data',
        project: { ...project },
        users: [user],
        workstreams: [],
        contacts: [],
        assistants: [],
        globalAssistants: [],
        administratorUser: { uid: 'admin' },
    })
    if (root) root.unmount()
    root = createRoot(document.getElementById('root'))
    root.render(
        <Provider store={store}>
            <Harness withSettings={withSettings} />
        </Provider>
    )
    await new Promise(resolve => setTimeout(resolve, 400))
    return window.__measure()
}

window.__measure = () => {
    const sidebar = document.getElementById('sidebar')
    if (!sidebar) return { storedMode: null, annaButton: false, sidebarText: '', settingsText: '', crashed: true }
    const settings = document.getElementById('settings')
    const text = node => (node ? node.innerText : '')
    return {
        storedMode: store.getState().loggedUser.sidebarNavigationMode ?? null,
        annaButton: !!sidebar.querySelector('[data-testid="sidebar-anna-button"]'),
        sidebarText: text(sidebar),
        settingsText: text(settings),
    }
}

window.__ready = true
