/**
 * AT-3322 browser harness: the closed iPhone Duo (outer display) in all three orientations the iOS app
 * supports (Info.plist: portrait, landscape left, landscape right), plus the screens AT-3318 checks.
 * In landscape with the status-bar column on the right (678x466) the global navigation vanished: the
 * bar left its row for the column, but its capsules only fitted a clipped scroll box there.
 *
 * Mounts the REAL `TopBarContainer` → `TopBarMobile` → `StatusColumnBar` / `GoldArea` /
 * `HomeButton` / `MobileNotificationArea` / `StatusColumnMoreButton` and the REAL
 * `MainSectionTabsHeader` (the project tabs, which are not the global navigation), as Alldone has them
 * in AnnaShell's phone layout. The responsive flags come from the width inside <body>'s side padding,
 * as AppNavigator measures it (678 - 106 = 572: the phone navigation with its menu button). Task rows,
 * the iOS status glyphs and the "+" are stand-ins; the "+" sits where FloatingAddTaskButton puts it in
 * the column (floatingActionLayout.js). All data is synthetic; no network.
 *
 * Query: `top`, `right`, `left` (safe-area insets), `glyphs=0` (no clock/ring in the column: the
 * device in landscape), `rail=1`, `switch=0`, `dark=1`, `mode=anna` (Home leads to the
 * assistant: the saved mode of AT-3356).
 *
 * Follow-up (2026-12-18): turned 180° in landscape the inset is on the left; the navigation forms a rail
 * there and the "+" sits at its bottom (getFloatingActionPlacement with both side insets).
 */
import 'setimmediate'
import React from 'react'
import { View } from 'react-native'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'

import store from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import TopBarContainer from '../../components/TopBar/TopBarContainer'
import MainSectionTabsHeader from '../../components/TaskListView/Header/MainSectionTabsHeader'
import { AnnaPhoneLayoutContext } from '../../components/Anna/AnnaTopStripContext'
import AnnaHomeContext from '../../components/Anna/AnnaHomeContext'
import { getResponsiveLayoutState } from '../../utils/responsiveLayout'
import { setColorModePreference } from '../../Themes/colorMode'
import AllDoneFont from '../../assets/fonts/alldone.ttf'
import { setLanguage } from '../../i18n/TranslationService'
import '../../components/Anna/anna.css'
import {
    FLOATING_ACTION_SIZE,
    FLOATING_ACTION_VIEWPORT_GAP,
    getFloatingActionPlacement,
    getInsetColumnFloatingActionBottom,
} from '../../components/UIComponents/floatingActionLayout'
import { getSafeAreaInsets } from '../../utils/safeAreaInsets'
import useWindowSize from '../../utils/useWindowSize'
import {
    hideGlobalSearchPopup,
    setFollowedFeedsAmount,
    setScreenDimensions,
    toggleMiddleScreen,
    toggleReallySmallScreenNavigation,
    toggleSidebarDocked,
    toggleSmallScreen,
    toggleSmallScreenNavigation,
} from '../../redux/actions'

const PROJECT_ID = 'proj-1'
const UID = 'user-1'

const params = new URLSearchParams(window.location.search)
const TOP = Number(params.get('top') || 0)
const RIGHT = Number(params.get('right') || 0)
const LEFT = Number(params.get('left') || 0)
const GLYPHS = params.get('glyphs') !== '0'
const RAIL = params.get('rail') === '1'
const IN_SHELL = params.get('switch') !== '0'
const ANNA_MODE = params.get('mode') === 'anna'
setLanguage('de')
if (params.get('dark') === '1') setColorModePreference('dark')

const user = {
    uid: UID,
    displayName: 'Test User',
    email: 't@e.st',
    photoURL: '',
    photoURL300: '',
    defaultProjectId: PROJECT_ID,
    activeProjects: [PROJECT_ID],
    inactiveProjects: [],
    projectIds: [PROJECT_ID],
    realProjectIds: [PROJECT_ID],
    isAnonymous: false,
    sidebarExpanded: false,
    themeName: 'modern',
    archivedProjectIds: [],
    templateProjectIds: [],
    xp: 1234,
    level: 7,
    skillPoints: 0,
    showSkillPointsNotification: false,
    gold: 12345,
    monthlyXp: 300,
    monthlyTraffic: 0,
    premium: { status: 0 },
}

store.dispatch({ type: 'Init anonymous sesion', loggedUser: user, currentUser: user })
store.dispatch({
    type: 'Set project initial data',
    project: { id: PROJECT_ID, name: 'Beispielprojekt', color: '#ffffff', isShared: false, parentTemplateId: null },
    users: [user],
    workstreams: [],
    contacts: [],
    assistants: [],
})

// AppNavigator measures the View inside <body>, which pads the side insets away: 678 - 106 = 572 on
// the outer display in landscape, so the phone navigation (menu button) applies there.
const width = window.innerWidth - LEFT - RIGHT
const flags = getResponsiveLayoutState({ width, sidebarExpanded: false, preferCompactNavigation: IN_SHELL })
store.dispatch([
    toggleReallySmallScreenNavigation(flags.reallySmallScreenNavigation),
    toggleSmallScreenNavigation(flags.smallScreenNavigation),
    toggleSmallScreen(flags.smallScreen),
    toggleMiddleScreen(flags.isMiddleScreen),
    toggleSidebarDocked(flags.sidebarDocked),
    setScreenDimensions({ width, height: window.innerHeight }),
    setFollowedFeedsAmount(4),
])

try {
    initFirebase(() => {})
} catch (error) {
    console.warn('initFirebase skipped in harness:', error && error.message)
}
new FontFace('alldone', 'url(' + AllDoneFont + ')').load().then(font => document.fonts.add(font))

window.__selected = []
// What AnnaShell hands down on a phone (AT-3356): its phone layout, and where Home leads.
const home = IN_SHELL ? { opensAssistant: ANNA_MODE, goHome: () => window.__selected.push('home') } : null

// The iOS status bar as the device draws it: the strip in the top inset, or the column in the right
// one, with the clock and signal ring centred 48px from that edge. A stand-in for the system, below
// everything Alldone puts there (the shell paints the top strip at z-index 1 too).
function SimulatedStatusBar() {
    if (!TOP && !RIGHT) return null
    if (!TOP && !GLYPHS) return null
    const glyph = { position: 'fixed', zIndex: 1, pointerEvents: 'none', fontFamily: 'system-ui', fontWeight: 600 }
    if (TOP) {
        return (
            <>
                <div
                    data-testid="sim-status-strip"
                    style={{ ...glyph, top: 0, left: 0, right: 0, height: TOP, background: 'var(--sim-strip)' }}
                />
                <div
                    data-testid="sim-status-glyphs"
                    style={{
                        ...glyph,
                        left: 549,
                        width: 93,
                        top: 28,
                        height: 38,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        color: 'var(--sim-ink)',
                        fontSize: 15,
                    }}
                >
                    <span>08:13</span>
                    <span style={ringStyle}>5G</span>
                </div>
            </>
        )
    }
    return (
        <div
            data-testid="sim-status-glyphs"
            style={{
                ...glyph,
                right: 48 - 19,
                top: 20,
                width: 38,
                height: 78,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 6,
                color: 'var(--sim-ink)',
                fontSize: 13,
            }}
        >
            <span>08:13</span>
            <span style={ringStyle}>5G</span>
        </div>
    )
}
const ringStyle = {
    display: 'grid',
    placeItems: 'center',
    width: 34,
    height: 34,
    borderRadius: '50%',
    border: '3px solid var(--sim-ink)',
    borderRightColor: 'transparent',
    fontSize: 10,
}

// The "+" where FloatingAddTaskButton puts it (the same placement helpers): in the right or the left
// column, or 24px off the content's corner.
function SimulatedPlus() {
    useWindowSize()
    const insets = getSafeAreaInsets()
    const placement = getFloatingActionPlacement(insets.right, insets.left)
    const side = placement.left != null ? 'left' : 'right'
    const style =
        placement.position === 'fixed'
            ? {
                  ...(side === 'left' ? { left: placement.left } : { right: placement.right }),
                  bottom: getInsetColumnFloatingActionBottom(window.innerWidth, window.innerHeight, side),
              }
            : { right: insets.right + FLOATING_ACTION_VIEWPORT_GAP, bottom: 24 + insets.bottom }
    return (
        <div
            data-testid="sim-plus"
            data-side={placement.position === 'fixed' ? side : 'content'}
            style={{
                position: 'fixed',
                zIndex: 2,
                width: FLOATING_ACTION_SIZE,
                height: FLOATING_ACTION_SIZE,
                borderRadius: '50%',
                background: '#0a84ff',
                color: '#fff',
                display: 'grid',
                placeItems: 'center',
                font: '300 34px system-ui',
                boxShadow: '0 6px 18px rgba(4,20,47,.25)',
                ...style,
            }}
        >
            +
        </div>
    )
}

function Rail() {
    if (!RAIL) return null
    return (
        <div data-testid="sim-rail" className="sim-rail">
            {Array.from({ length: 9 }, (_, index) => (
                <div key={index} className="sim-rail-icon" />
            ))}
        </div>
    )
}

function TaskRows() {
    return (
        <div className="sim-tasks" data-testid="sim-tasks">
            {['Beispielaufgabe eins', 'Beispielaufgabe zwei', 'Beispielaufgabe drei', 'Beispielaufgabe vier'].map(
                title => (
                    <div key={title} className="sim-task">
                        <span className="sim-check" />
                        {title}
                    </div>
                )
            )}
        </div>
    )
}

function Harness() {
    const bar = <TopBarContainer containerStyle={{ zIndex: 10 }} />
    return (
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: 'var(--ad-Surface)' }}>
            <SimulatedStatusBar />
            <SimulatedPlus />
            <Rail />
            <View style={{ width: 0, flexGrow: 1, paddingHorizontal: RAIL ? 16 : 0 }} nativeID="content">
                <AnnaPhoneLayoutContext.Provider value={!!home}>
                    <AnnaHomeContext.Provider value={home}>{bar}</AnnaHomeContext.Provider>
                </AnnaPhoneLayoutContext.Provider>
                <View nativeID="section-card" style={{ marginTop: 14 }}>
                    <MainSectionTabsHeader />
                </View>
                <TaskRows />
            </View>
        </View>
    )
}

createRoot(document.getElementById('root')).render(
    <Provider store={store}>
        <Harness />
    </Provider>
)

const rectOf = element => {
    if (!element) return null
    const { width, height, top, left, right, bottom } = element.getBoundingClientRect()
    if (!width && !height) return null
    return { width, height, top, left, right, bottom }
}
const byTestId = id => document.querySelector(`[data-testid="${id}"]`)

window.__flags = flags
window.__closeGlobalSearch = () => store.dispatch(hideGlobalSearchPopup())
window.__measure = () => {
    const rowBar = byTestId('status-row-bar')
    const columnBar = byTestId('status-column-bar')
    const host = rowBar || columnBar
    const buttons = host
        ? Array.from(
              host.querySelectorAll('button, [role="button"], [data-testid^="top-bar-"], [data-testid="gold-area"]')
          )
              .filter(node => !node.parentElement.closest('button, [role="button"]'))
              .map(node => ({
                  id:
                      node.getAttribute('data-testid') ||
                      (node.hasAttribute('data-home-button') && 'home') ||
                      node.tagName,
                  label: node.getAttribute('aria-label'),
                  rect: rectOf(node),
              }))
        : []
    const capsules = host ? Array.from(host.querySelectorAll('.status-column-capsule')).map(rectOf) : []
    return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        documentScrollWidth: document.documentElement.scrollWidth,
        rowBar: rectOf(rowBar),
        columnBar: rectOf(columnBar),
        capsules,
        buttons,
        topBarRow: rectOf(byTestId('top-bar-mobile')),
        sectionCard: rectOf(document.getElementById('section-card')),
        sectionTabs: Array.from(document.querySelectorAll('#section-card [dir="auto"]'))
            .map(node => node.textContent.trim())
            .filter(Boolean),
        glyphs: rectOf(byTestId('sim-status-glyphs')),
        globalSearchOpen: !!store.getState().showGlobalSearchPopup,
        selected: window.__selected.slice(),
        morePanel: rectOf(byTestId('status-column-more-panel')),
        morePanelHasGold: !!byTestId('status-column-more-panel')?.querySelector('[data-testid="gold-area"]'),
        plus: rectOf(byTestId('sim-plus')),
        plusSide: byTestId('sim-plus')?.getAttribute('data-side'),
        columnScroll: columnBar ? { scroll: columnBar.scrollHeight, client: columnBar.clientHeight } : null,
        drawerOpen: !!store.getState().showWebSideBar?.visible,
        insets: getSafeAreaInsets(),
    }
}
setTimeout(() => (window.__ready = true), 600)
