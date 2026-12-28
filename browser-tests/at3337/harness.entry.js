/**
 * AT-3337 browser harness: the contact (and user) detail header with a long name.
 *
 * Mounts the REAL `ContactDetailedView/Header` (and `UserDetailedView/Header`, which shares
 * `UserTitle`) inside the frame `ContactDetailedView` gives it: side paddings by layout (16 phone,
 * 56 tablet, 104 desktop), the sidebar's width beside it, the desktop back button in the gutter,
 * and the iPhone Duo's status-bar column (a right inset of 84, or the left inset after a 180° turn)
 * through the same `env()` stand-in the other Duo harnesses use. Only synthetic contacts.
 *
 * Query: contact=<key> view=contact|user sidebar=none|docked|expanded|collapsed right=<px>
 *        left=<px> top=<px> bottom=<px> dark=1
 */
import 'setimmediate'
import React from 'react'
import { Text, View } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import ContactHeader from '../../components/ContactDetailedView/Header/Header'
import UserHeader from '../../components/UserDetailedView/Header/Header'
import BackButton from '../../components/UserDetailedView/Header/BackButton'
import { getResponsiveLayoutState } from '../../utils/responsiveLayout'
import { setColorModePreference } from '../../Themes/colorMode'
import { setLanguage } from '../../i18n/TranslationService'
import AllDoneFont from '../../assets/fonts/alldone.ttf'
import RobotoRegular from '../../assets/fonts/Roboto-Regular.ttf'
import RobotoMedium from '../../assets/fonts/Roboto-Medium.ttf'
import {
    setScreenDimensions,
    setShowWebSideBar,
    toggleMiddleScreen,
    toggleReallySmallScreenNavigation,
    toggleSidebarDocked,
    toggleSmallScreen,
    toggleSmallScreenNavigation,
} from '../../redux/actions'
import { SIDEBAR_MENU_COLLAPSED_WIDTH, SIDEBAR_MENU_WIDTH } from '../../components/styles/global'

const params = new URLSearchParams(window.location.search)
const PROJECT_ID = 'synthetic-project'
const UID = 'synthetic-owner'
const LEFT = Number(params.get('left') || 0)
const RIGHT = Number(params.get('right') || 0)
const SIDEBAR = params.get('sidebar') || 'none'
const VIEW = params.get('view') || 'contact'

// Synthetic people only (AT-3337 evidence must not show real contact data).
export const CONTACTS = {
    // The report's shape: a two-part name next to a long "Lead | Director" title.
    report: {
        displayName: 'Maximilian Habermann-Schönfeld',
        role: 'Strategic Partnerships Lead | Executive Director',
        company: 'Example Industries DACH',
    },
    // One unbroken word wider than a phone.
    unbroken: {
        displayName: 'Wolfeschlegelsteinhausenbergerdorffvoralternwaren',
        role: 'Chief Exploration Officer',
        company: 'Synthetic GmbH',
    },
    // Many words: wraps over several lines.
    manyWords: {
        displayName: 'Dr. Anna-Katharina Maria von Hohenberg-Sternfeld de la Cruz',
        role: 'Head of Research',
        company: 'Placeholder Labs',
    },
    // Short name and title: both stay on one line wherever they fit.
    short: { displayName: 'Ana Li', role: 'CTO', company: 'Acme' },
}

const pick = CONTACTS[params.get('contact')] || CONTACTS.report
const contact = {
    uid: 'synthetic-contact',
    id: 'synthetic-contact',
    photoURL: '',
    recorderUserId: UID,
    isPublicFor: [0],
    assistantId: '',
    ...pick,
}

setLanguage(params.get('lang') || 'de')
if (params.get('dark') === '1') setColorModePreference('dark')

const user = {
    uid: UID,
    displayName: 'Synthetic Owner',
    email: 'owner@example.invalid',
    photoURL: '',
    defaultProjectId: PROJECT_ID,
    projectIds: [PROJECT_ID],
    activeProjects: [PROJECT_ID],
    inactiveProjects: [],
    archivedProjectIds: [],
    templateProjectIds: [],
    isAnonymous: false,
    sidebarExpanded: SIDEBAR === 'docked' || SIDEBAR === 'expanded',
    themeName: 'default',
    premium: { status: 0 },
    language: 'de',
    gold: 0,
}
store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
store.dispatch({
    type: 'Set project initial data',
    project: {
        id: PROJECT_ID,
        name: 'Beispielprojekt',
        color: '#EBCB2D',
        isShared: false,
        parentTemplateId: null,
        usersData: {},
        userIds: [UID],
    },
    users: [user],
    workstreams: [],
    contacts: [contact],
    assistants: [],
})

// AppNavigator measures the View inside <body>, which pads the side insets away.
const width = window.innerWidth - LEFT - RIGHT
const flags = getResponsiveLayoutState({
    width,
    sidebarExpanded: user.sidebarExpanded,
    route: VIEW === 'user' ? 'UserDetailedView' : 'ContactDetailedView',
})
store.dispatch([
    toggleReallySmallScreenNavigation(flags.reallySmallScreenNavigation),
    toggleSmallScreenNavigation(flags.smallScreenNavigation),
    toggleSmallScreen(flags.smallScreen),
    toggleMiddleScreen(flags.isMiddleScreen),
    toggleSidebarDocked(flags.sidebarDocked),
    setScreenDimensions({ width, height: window.innerHeight }),
    ...(flags.sidebarDocked ? [setShowWebSideBar()] : []),
])
window.__flags = flags

try {
    initFirebase(() => {})
} catch (error) {
    console.warn('initFirebase skipped in harness:', error && error.message)
}
Promise.all(
    [
        ['alldone', AllDoneFont],
        ['Roboto-Regular', RobotoRegular],
        ['Roboto-Medium', RobotoMedium],
    ].map(([family, url]) =>
        new FontFace(family, `url(${url})`).load().then(font => {
            document.fonts.add(font)
        })
    )
).finally(() => (window.__fontsReady = true))

const sidebarWidth = () => {
    if (flags.smallScreenNavigation && !flags.sidebarDocked) return 0
    if (SIDEBAR === 'none') return 0
    return SIDEBAR === 'collapsed' ? SIDEBAR_MENU_COLLAPSED_WIDTH : SIDEBAR_MENU_WIDTH
}

// A stand-in for the sidebar (the real one needs the whole navigation tree); only its width matters.
function SidebarStandIn({ width }) {
    if (!width) return null
    return (
        <View
            dataSet={{ simSidebar: 'true' }}
            style={{ width, flexShrink: 0, backgroundColor: 'var(--ad-Grey200, #EEF0F3)', padding: 16 }}
        >
            <Text style={{ fontFamily: 'Roboto-Medium', fontSize: 13, color: 'var(--ad-Text03, #8A94A6)' }}>
                {width > 100 ? 'Seitenleiste (Platzhalter)' : '≡'}
            </Text>
        </View>
    )
}

function Tabs() {
    const labels = ['Eigenschaften', 'Backlinks', 'Notiz', 'Chat', 'Updates']
    return (
        <View
            style={{
                flexDirection: 'row',
                borderBottomWidth: 2,
                borderColor: 'var(--ad-Primary100, #0C66FF)',
                height: 48,
                alignItems: 'center',
                overflow: 'hidden',
            }}
        >
            {labels.map(label => (
                <Text
                    key={label}
                    style={{
                        fontFamily: 'Roboto-Regular',
                        fontSize: 16,
                        marginHorizontal: 16,
                        color: 'var(--ad-Text03, #8A94A6)',
                    }}
                >
                    {label}
                </Text>
            ))}
        </View>
    )
}

function Page() {
    const mobile = flags.smallScreenNavigation
    const tablet = flags.isMiddleScreen
    const sidebar = sidebarWidth()
    const padding = mobile ? 16 : tablet ? 56 : 104
    const project = store.getState().loggedUserProjectsMap[PROJECT_ID]
    return (
        <View style={{ flexDirection: 'row', flexGrow: 1, width: '100%', minHeight: '100%' }}>
            <SidebarStandIn width={sidebar} />
            <View style={{ width: 0, flexGrow: 1, backgroundColor: 'var(--ad-Surface, #fff)' }}>
                {!mobile && !tablet && (
                    <View style={{ position: 'absolute', top: 0, left: 32, zIndex: 100 }}>
                        <BackButton user={contact} projectIndex={project.index} />
                    </View>
                )}
                <View style={{ paddingHorizontal: padding }} dataSet={{ simScrollPanel: 'true' }}>
                    {VIEW === 'user' ? (
                        <UserHeader contact={contact} project={project} />
                    ) : (
                        <ContactHeader contact={contact} projectId={PROJECT_ID} disabled={false} />
                    )}
                    <View style={mobile ? { marginHorizontal: -16 } : undefined}>
                        <Tabs />
                    </View>
                    <View style={{ paddingTop: 24 }}>
                        <Text style={{ fontFamily: 'Roboto-Medium', fontSize: 24, color: 'var(--ad-Text01, #04142F)' }}>
                            Eigenschaften
                        </Text>
                    </View>
                </View>
            </View>
        </View>
    )
}

createRoot(document.getElementById('root')).render(
    <Provider store={store}>
        <Page />
    </Provider>
)
window.__ready = true
