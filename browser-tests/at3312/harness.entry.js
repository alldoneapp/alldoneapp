/**
 * AT-3312 harness — the outline of the "Anna on top" navigation card.
 *
 * Renders the REAL `MainSectionTabsHeader` (sidebar mode 'sectionsTop') with its real SectionInlineGroup
 * and a stand-in for the Followed / All toggle on its right (fixed size, not part of this change). The
 * store holds All Projects and three projects; `__project(index)` switches the selected project on the
 * same mount, the way the sidebar does, so the outline has to follow a project switch without a remount.
 */
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Text, View } from 'react-native'
import { Provider } from 'react-redux'
import { legacy_createStore as createStore } from 'redux'
import { reduxBatch } from '@manaflair/redux-batch'

import MainSectionTabsHeader from '../../components/TaskListView/Header/MainSectionTabsHeader'
import { colors } from '../../components/styles/global'
import { setLanguage } from '../../i18n/TranslationService'
import { setColorModePreference } from '../../Themes/colorMode'
import { PROJECT_COLOR_DEFAULT, PROJECT_COLOR_RED, PROJECT_COLOR_YELLOW } from '../../Themes/Modern/ProjectColors'

const PROJECTS = [
    { id: 'p-yellow', name: 'DCDS', color: PROJECT_COLOR_YELLOW },
    { id: 'p-red', name: 'Red', color: PROJECT_COLOR_RED },
    { id: 'p-default', name: 'Default', color: PROJECT_COLOR_DEFAULT },
]

const reducer = (state, action) => {
    if (action.type === 'SET') return { ...state, ...action.payload }
    if (action.type === 'Set selected sidebar tab') return { ...state, selectedSidebarTab: action.tab }
    return state
}

// Looks like the "Followed | Alle" pill of the task screenshot; fixed content, so a fixed width.
const ToggleStandIn = () => (
    <View
        nativeID="toggle-stand-in"
        style={{
            flexDirection: 'row',
            borderRadius: 18,
            padding: 3,
            alignItems: 'center',
            backgroundColor: colors.Grey300,
        }}
    >
        <View
            style={{
                height: 32,
                paddingHorizontal: 12,
                borderRadius: 16,
                justifyContent: 'center',
                backgroundColor: colors.Surface,
            }}
        >
            <Text style={{ color: colors.Primary100, fontFamily: 'Roboto-Medium', fontSize: 16 }}>Followed</Text>
        </View>
        <View style={{ height: 32, paddingHorizontal: 12, justifyContent: 'center' }}>
            <Text style={{ color: colors.Text02, fontFamily: 'Roboto-Regular', fontSize: 16 }}>Alle</Text>
        </View>
    </View>
)

let root = null
let store = null
let current = null

const Harness = ({ containerWidth }) => (
    <View style={{ backgroundColor: colors.Surface, padding: 16, width: containerWidth + 32 }} nativeID="frame">
        <View style={{ width: containerWidth }} nativeID="host">
            <MainSectionTabsHeader showSectionToggle={true} renderSectionToggle={() => <ToggleStandIn />} />
        </View>
    </View>
)

const draw = () => root.render(<Provider store={store}>{<Harness containerWidth={current.containerWidth} />}</Provider>)

const settle = () =>
    new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 80))))

// A fresh mount. projectIndex -1 is All Projects.
window.__render = async ({
    language = 'de',
    mode,
    viewportWidth,
    containerWidth,
    section = 'ROOT_NOTES',
    projectIndex,
}) => {
    setLanguage(language)
    setColorModePreference(mode)
    current = { language, mode, viewportWidth, containerWidth }
    if (root) root.unmount()
    root = createRoot(document.getElementById('root'))
    store = createStore(
        reducer,
        {
            selectedSidebarTab: section,
            selectedProjectIndex: projectIndex,
            loggedUserProjects: PROJECTS,
            loggedUser: {
                uid: 'u1',
                realProjectIds: PROJECTS.map(project => project.id),
                archivedProjectIds: [],
                templateProjectIds: [],
                isAnonymous: false,
                sidebarNavigationMode: 'sectionsTop',
            },
            currentUser: { uid: 'u1' },
            sidebarNumbers: { 'p-yellow': { u1: 1 }, 'p-red': { u1: 3 }, 'p-default': { u1: 2 } },
            screenDimensions: { width: viewportWidth },
            smallScreenNavigation: viewportWidth < 768,
        },
        reduxBatch
    )
    draw()
    await settle()
    return window.__measure()
}

// Same mount, another project (or All Projects with -1): only the store changes.
window.__project = async projectIndex => {
    store.dispatch({ type: 'SET', payload: { selectedProjectIndex: projectIndex } })
    await settle()
    return window.__measure()
}

// Same mount, another section.
window.__section = async section => {
    store.dispatch({ type: 'SET', payload: { selectedSidebarTab: section } })
    await settle()
    return window.__measure()
}

window.__measure = () => {
    const rect = node => {
        const r = node.getBoundingClientRect()
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }
    const host = document.getElementById('host')
    const card = host.querySelector('[data-testid="section-nav-card"]') || host.firstElementChild.firstElementChild
    const cardStyle = getComputedStyle(card)
    const selected = host.querySelector('[data-testid="section-inline-options"] [aria-current="page"]')
    const face = selected ? selected.firstElementChild : null
    const group = host.querySelector('[data-testid="section-inline-group"]')
    const items = Array.from(
        host.querySelectorAll(
            '[data-testid="section-inline-options"] [data-testid^="section-option-"], [data-testid="section-more"]'
        )
    ).map(node => ({ testID: node.getAttribute('data-testid'), box: rect(node) }))
    const toggle = document.getElementById('toggle-stand-in')
    return {
        projectIndex: store.getState().selectedProjectIndex,
        selected: store.getState().selectedSidebarTab,
        selectedTestID: selected ? selected.getAttribute('data-testid') : null,
        border: {
            top: cardStyle.borderTopColor,
            right: cardStyle.borderRightColor,
            bottom: cardStyle.borderBottomColor,
            left: cardStyle.borderLeftColor,
            widths: [
                cardStyle.borderTopWidth,
                cardStyle.borderRightWidth,
                cardStyle.borderBottomWidth,
                cardStyle.borderLeftWidth,
            ],
            style: cardStyle.borderTopStyle,
        },
        // The source value as written into the DOM (a `var(--ad-…)` token or a hex), beside the resolved one.
        borderColorSource: card.style.borderTopColor || card.style.borderColor || null,
        selectedFill: face ? getComputedStyle(face).backgroundColor : null,
        selectedFillSource: face ? face.style.backgroundColor || null : null,
        card: rect(card),
        group: group ? rect(group) : null,
        items,
        toggle: toggle ? rect(toggle) : null,
        frameHeight: document.getElementById('frame').getBoundingClientRect().height,
    }
}

Promise.all([
    document.fonts.load('16px Roboto-Medium'),
    document.fonts.load('16px Roboto-Regular'),
    document.fonts.load('20px alldone'),
]).then(() => {
    window.__ready = true
})
