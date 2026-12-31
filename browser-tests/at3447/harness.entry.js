/**
 * AT-3447 harness — the phone's section tabs: icon tabs with a line of text below them as the filter.
 *
 * Renders the REAL `RootSectionNavigation` below a stand-in for the All projects line, so the section's
 * own toggles (Tasks, Goals, Notes, Contacts, Chats, Artifacts), SectionInlineGroup, AppPopover and the
 * section picker are the app's.
 */
import React from 'react'
import { createRoot } from 'react-dom/client'
import { View } from 'react-native'
import { Provider } from 'react-redux'

import RootSectionNavigation from '../../components/RootView/RootSectionNavigation'
import store from '../../redux/store'
import { colors } from '../../components/styles/global'
import { PROJECT_COLOR_BLUE, PROJECT_COLOR_RED, PROJECT_COLOR_YELLOW } from '../../Themes/Modern/ProjectColors'
import { setLanguage } from '../../i18n/TranslationService'
import { setColorModePreference } from '../../Themes/colorMode'

const PROJECTS = [
    { id: 'p-blue', index: 0, name: 'Blue', color: PROJECT_COLOR_BLUE },
    { id: 'p-red', index: 1, name: 'Red', color: PROJECT_COLOR_RED },
    { id: 'p-yellow', index: 2, name: 'Yellow', color: PROJECT_COLOR_YELLOW },
]
const HARNESS_STATE = 'AT-3447 harness state'
let root = null

const settle = () =>
    new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60))))

// The app's reducer has no "set anything" action, so the harness lays its state over the store's.
let overlay = {}
const realGetState = store.getState
let merged = null
let mergedFrom = null
store.getState = () => {
    const state = realGetState()
    if (mergedFrom !== state || !merged) {
        mergedFrom = state
        merged = { ...state, ...overlay }
    }
    return merged
}
const setOverlay = values => {
    overlay = { ...overlay, ...values }
    merged = null
    store.dispatch({ type: HARNESS_STATE })
}

window.__render = async ({ language, mode, viewportWidth, width, section, projectIndex = -1, belowLine = true }) => {
    setLanguage(language)
    setColorModePreference(mode)
    if (root) root.unmount()
    const user = {
        ...realGetState().loggedUser,
        uid: 'u1',
        realProjectIds: PROJECTS.map(project => project.id),
        archivedProjectIds: [],
        templateProjectIds: [],
        isAnonymous: false,
        sidebarNavigationMode: 'sectionsTop',
        workflow: Object.fromEntries(PROJECTS.map(project => [project.id, { step: {} }])),
    }
    overlay = {}
    setOverlay({
        selectedProjectIndex: projectIndex,
        loggedUserProjects: PROJECTS,
        loggedUserProjectsMap: Object.fromEntries(PROJECTS.map(project => [project.id, project])),
        loggedUser: user,
        currentUser: user,
        screenDimensions: { width: viewportWidth },
        smallScreenNavigation: viewportWidth < 768,
        isMiddleScreen: false,
        openTasksAmount: 23,
        doneTasksAmount: 10,
        earlierDoneTasksAmount: 0,
        workflowTasksAmount: { amount: 0 },
        sidebarNumbers: { 'p-blue': { u1: 23 } },
        projectChatNotifications: {
            'p-blue': { totalFollowed: 3, totalUnfollowed: 12 },
        },
    })
    store.dispatch({ type: 'Set selected sidebar tab', tab: section })
    root = createRoot(document.getElementById('root'))
    root.render(
        <Provider store={store}>
            <View nativeID="frame" style={{ width: width + 32, padding: 16, backgroundColor: colors.Surface }}>
                <View
                    nativeID="line"
                    style={{ height: 56, marginBottom: 8, borderRadius: 12, backgroundColor: colors.Grey200 }}
                />
                <View nativeID="host">
                    <RootSectionNavigation useOuterMargins={!belowLine} />
                </View>
                <View nativeID="below" style={{ height: 40, marginTop: 8, backgroundColor: colors.Grey300 }} />
            </View>
        </Provider>
    )
    await settle()
    return window.__measure()
}

window.__selected = () => store.getState().selectedSidebarTab
window.__toggleIndex = () => store.getState().notesActiveTab

window.__measure = () => {
    const rect = node => {
        const r = node.getBoundingClientRect()
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }
    const textNode = node =>
        Array.from(node.querySelectorAll('[dir="auto"]')).find(el => /[a-zA-Z]/.test(el.textContent))
    const host = document.getElementById('host')
    const row = host.querySelector('[data-testid="section-inline-options"]')
    const tabs = row
        ? Array.from(row.querySelectorAll('[data-testid^="section-option-"], [data-testid="section-more"]'))
        : []
    const filter = host.querySelector('[data-testid="section-text-filter"]')
    return {
        tabs: tabs.map(node => {
            const label = textNode(node)
            return {
                id: node.getAttribute('data-testid').replace('section-option-', ''),
                text: label ? label.textContent : '',
                ariaLabel: node.getAttribute('aria-label'),
                current: node.getAttribute('aria-current'),
                truncated: label ? label.scrollWidth > label.clientWidth + 0.5 : false,
                fill: getComputedStyle(node.firstElementChild).backgroundColor,
                box: rect(node),
            }
        }),
        filter: filter
            ? {
                  box: rect(filter),
                  options: Array.from(filter.querySelectorAll('[role="button"]')).map(node => ({
                      text: node.textContent,
                      pressed: node.getAttribute('aria-pressed'),
                      box: rect(node),
                  })),
              }
            : null,
        card: !!host.querySelector('[data-testid="section-nav-card"]'),
        host: rect(host),
        line: rect(document.getElementById('line')),
        below: rect(document.getElementById('below')),
        frameHeight: document.getElementById('frame').getBoundingClientRect().height,
    }
}

Promise.all(['16px Roboto-Medium', '16px Roboto-Regular', '20px alldone'].map(font => document.fonts.load(font))).then(
    () => {
        window.__ready = true
    }
)
