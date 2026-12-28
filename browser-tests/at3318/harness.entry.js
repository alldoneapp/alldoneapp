/**
 * AT-3318 browser harness: the iPhone Duo's inner display in portrait (669x951) has the status bar
 * as an 84px strip across the top. The top bar's buttons belong in that strip, left of the clock,
 * and the separate top bar row goes; the section card and everything below stay.
 *
 * Mounts the REAL `TopBarContainer` → `TopBarMobile` → `StatusColumnBar` / `GoldArea` /
 * `HomeButton` / `MobileNotificationArea` / `StatusColumnMoreButton` and the REAL
 * `MainSectionTabsHeader`, as Alldone has them in AnnaShell's phone layout (with
 * AT-3356's Home button). The 56px sidebar rail and the task rows are plain placeholders, and the iOS status bar
 * (gray strip, clock, signal ring) is drawn where the device draws it (measured on the device's
 * screenshot: clock and ring at x 549-642, y 28-66). All data is synthetic; no network.
 *
 * Query: `top`, `right` (safe-area insets to emulate), `rail=1` (the collapsed sidebar rail),
 * `switch=0` (outside AnnaShell), `dark=1`, `gold` (the balance).
 *
 * `window.__setLiveActivity(clockLeft, reported)` (AT-3377) draws a Live Activity in the strip: the pill
 * at the right edge and the clock and ring pushed left to `clockLeft` (474 on the device's screenshot
 * IMG_0835), and publishes `reported` the way the iOS shell does (null: a shell that cannot measure it).
 */
import 'setimmediate'
import React, { useEffect, useState } from 'react'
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
const RAIL = params.get('rail') === '1'
const IN_SHELL = params.get('switch') !== '0'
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
    gold: Number(params.get('gold') || 12345),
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

const width = window.innerWidth
const flags = getResponsiveLayoutState({ width, sidebarExpanded: false })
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
const home = IN_SHELL ? { opensAssistant: false, goHome: () => window.__selected.push('home') } : null

// The iOS status bar as the device draws it: the strip in the top inset, or the column in the right
// one, with the clock and signal ring centred 48px from that edge. A stand-in for the system, below
// everything Alldone puts there (the shell paints the top strip at z-index 1 too).
const SCREEN_CLOCK_LEFT = 549
function SimulatedStatusBar() {
    const [clockLeft, setClockLeft] = useState(null)
    useEffect(() => {
        window.__setLiveActivity = (nextClockLeft, reported = null) => {
            setClockLeft(nextClockLeft)
            // The script StatusColumnInsetObserver.pushToWebView evaluates.
            window.__alldoneStatusColumnTop = null
            window.__alldoneStatusRowSystemWidth = reported
            window.dispatchEvent(new Event('alldone:status-column-top-change'))
        }
    }, [])
    if (!TOP && !RIGHT) return null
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
                        left: clockLeft ?? SCREEN_CLOCK_LEFT,
                        width: clockLeft == null ? 93 : 646 - clockLeft,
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
                    {clockLeft != null && <span style={pillStyle}>Lieferung</span>}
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
const pillStyle = {
    height: 38,
    lineHeight: '38px',
    padding: '0 8px',
    borderRadius: 19,
    fontSize: 11,
    color: '#fff',
    background: '#000',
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
    }
}
setTimeout(() => (window.__ready = true), 600)
