/**
 * AT-3338 harness — no horizontal scrollbar in the sidebar navigation.
 *
 * Mounts the REAL `CustomSideMenu` (sidebar body, its CustomScrollView and the "Collapse sidebar"
 * button) beside a placeholder content pane, in a shell sized like the app's, with the real redux
 * store. The logged user has a dozen synthetic projects, some with very long names, and sits in All
 * projects, as in the report. Nothing talks to Firebase: the harness env has no project, and run.js
 * aborts every request that is not to its own server.
 */
import 'setimmediate'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { View } from 'react-native'
import { Provider } from 'react-redux'

import store, { theReducer } from '../../redux/store'
import { initFirebase } from '../../utils/backends/firestore'
import { setColorModePreference } from '../../Themes/colorMode'
import { setLanguage } from '../../i18n/TranslationService'
import { colors } from '../../components/styles/global'
import CustomSideMenu from '../../components/SidebarMenu/CustomSideMenu'

initFirebase(() => {})

// A plain state patch for the harness, on top of the app's own reducer.
store.replaceReducer((state, action) =>
    action.type === '__AT3338_PATCH' ? { ...state, ...action.patch } : theReducer(state, action)
)

const NAMES = [
    'DCDS',
    'JTL Software - Project Juno Platform and Merchant Enablement',
    'Alldone Consulting',
    'Alldone Team',
    'MediAgents',
    'Steercom',
    'Luca - AI Language Learning Companion for Families',
    'Alldone Growth',
    'Averyveryverylongprojectnamewithoutanyspacesatallthatcannotwrap',
    'Familie & Haushalt',
    'Investments',
    'Alldone Product',
]
const COLORS = ['#F5E37A', '#F7B998', '#9FE3F5', '#A8E1F7', '#C2B5F5', '#A9F0B5', '#C9B8F7', '#B5F0C0']

let root = null

const Shell = ({ width, height }) => (
    <View nativeID="shell" style={{ width, height, flexDirection: 'row', backgroundColor: colors.Surface }}>
        <CustomSideMenu navigation={{ navigate: () => {} }} />
        <View nativeID="content" style={{ flex: 1, padding: 24 }} />
    </View>
)

window.__render = async ({
    width = 1280,
    height = 760,
    expanded = true,
    hovered = false,
    mobile = false,
    docked = false,
    language = 'de',
    mode = 'light',
    projects = NAMES.length,
}) => {
    setLanguage(language)
    setColorModePreference(mode)
    const list = NAMES.slice(0, projects).map((name, index) => ({
        id: `proj-${index}`,
        index,
        name,
        color: COLORS[index % COLORS.length],
        userIds: ['user-1'],
        globalAssistantIds: [],
        isTemplate: false,
        isGuide: false,
        sortIndexByUser: { 'user-1': projects - index },
    }))
    const ids = list.map(project => project.id)
    const user = {
        uid: 'user-1',
        displayName: 'Test User',
        email: 'test@example.test',
        photoURL: '',
        photoURL50: '',
        photoURL300: '',
        defaultProjectId: ids[0],
        projectIds: ids,
        realProjectIds: ids,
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
        sidebarNavigationMode: 'sectionsTop',
    }
    const byProject = value => Object.fromEntries(ids.map(id => [id, value]))
    store.dispatch({
        type: '__AT3338_PATCH',
        patch: {
            loggedUser: user,
            currentUser: user,
            loggedUserProjects: list,
            loggedUserProjectsMap: Object.fromEntries(list.map(project => [project.id, project])),
            projectUsers: byProject([user]),
            projectWorkstreams: byProject([]),
            projectContacts: byProject([]),
            projectAssistants: byProject([]),
            projectInvitations: byProject([]),
            projectChatNotifications: byProject({ totalUnfollowed: 0, totalFollowed: 0 }),
            globalAssistants: [],
            administratorUser: { uid: 'admin' },
            selectedProjectIndex: -1,
            smallScreenNavigation: mobile,
            sidebarDocked: docked,
            sidebarCompact: false,
            sidebarHovered: hovered,
            showWebSideBar: { visible: true, layout: { x: 0, y: 0, width: 0, height: 0 } },
        },
    })
    if (root) root.unmount()
    root = createRoot(document.getElementById('root'))
    root.render(
        <Provider store={store}>
            <Shell width={width} height={height} />
        </Provider>
    )
    // The width animates for 100ms after mount.
    await new Promise(resolve => setTimeout(resolve, 600))
    return window.__measure()
}

/**
 * Every element in or around the sidebar that would draw a horizontal scrollbar: its content is wider
 * than its box and its overflow-x lets it scroll. Also reports where the collapse button is.
 */
window.__measure = () => {
    const sidebar = document.getElementById('app-sidebar')
    if (!sidebar) return { crashed: true }
    const describe = node => {
        const testId = node.getAttribute('data-testid')
        const id = node.id
        const text = (node.innerText || '').trim().split('\n')[0].slice(0, 40)
        return `${node.tagName.toLowerCase()}${id ? `#${id}` : ''}${testId ? `[${testId}]` : ''} "${text}"`
    }
    const scrollers = []
    const scope = sidebar.parentElement // CustomSideMenu's outer Animated.View: sidebar + collapse button
    for (const node of [scope, ...scope.querySelectorAll('*')]) {
        const style = getComputedStyle(node)
        const scrolls = style.overflowX === 'auto' || style.overflowX === 'scroll'
        if (scrolls && node.scrollWidth > node.clientWidth) {
            scrollers.push({
                node: describe(node),
                clientWidth: node.clientWidth,
                scrollWidth: node.scrollWidth,
                // The descendants that stick out past the scroller's right edge.
                culprits: [...node.querySelectorAll('*')]
                    .filter(child => child.getBoundingClientRect().right > node.getBoundingClientRect().right + 0.5)
                    .slice(0, 6)
                    .map(child => `${describe(child)} right=${Math.round(child.getBoundingClientRect().right)}`),
            })
        }
    }
    const docOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth
    const sidebarRect = sidebar.getBoundingClientRect()
    const collapseText = [...scope.querySelectorAll('div')].find(
        node => node.children.length === 0 && /Navibar minimieren|Collapse sidebar/.test(node.innerText || '')
    )
    // The collapse row: CustomSideMenu's last child, absolutely placed at the bottom (the phone drawer's
    // backdrop comes first).
    const collapseRow = scope.lastElementChild !== sidebar ? scope.lastElementChild : null
    const collapseRowRect = collapseRow ? collapseRow.getBoundingClientRect() : null
    // What a user sees in the strip right above the collapse row: it must still be the sidebar. Where
    // it is not, the row's upward shadow (and the page behind) shows through as a dark bar (AT-3338).
    const stripOwners = []
    if (collapseRowRect) {
        for (let offset = 1; offset <= 8; offset++) {
            const node = document.elementFromPoint(
                sidebarRect.left + sidebarRect.width / 2,
                collapseRowRect.top - offset
            )
            stripOwners.push(!!node && sidebar.contains(node))
        }
    }
    const verticalScroller = [...sidebar.querySelectorAll('*')].find(node => {
        const style = getComputedStyle(node)
        return (style.overflowY === 'auto' || style.overflowY === 'scroll') && node.scrollHeight > node.clientHeight
    })
    return {
        crashed: false,
        sidebarWidth: Math.round(sidebarRect.width),
        sidebarText: sidebar.innerText,
        scrollers,
        docOverflow,
        collapseTextVisible: !!collapseText && collapseText.getBoundingClientRect().width > 0,
        collapseRowHeight: collapseRowRect ? Math.round(collapseRowRect.height) : null,
        collapseRowInView: !!collapseRowRect && collapseRowRect.bottom <= window.innerHeight + 0.5,
        // Space between the bottom of the scroll area and the top of the collapse row.
        gapAboveCollapseRow: collapseRowRect ? Math.round(collapseRowRect.top - sidebarRect.bottom) : null,
        stripAboveCollapseRowIsSidebar: stripOwners.length > 0 && stripOwners.every(Boolean),
        verticalScrollable: !!verticalScroller,
        verticalScrollRange: verticalScroller ? verticalScroller.scrollHeight - verticalScroller.clientHeight : 0,
    }
}

// Scroll the sidebar body to its end (what a user does to reach the last project).
window.__scrollSidebarToEnd = () => {
    const sidebar = document.getElementById('app-sidebar')
    const scroller = [...sidebar.querySelectorAll('*')].find(node => {
        const style = getComputedStyle(node)
        return (style.overflowY === 'auto' || style.overflowY === 'scroll') && node.scrollHeight > node.clientHeight
    })
    if (!scroller) return false
    scroller.scrollTop = scroller.scrollHeight
    return scroller.scrollTop > 0
}

window.__ready = true
