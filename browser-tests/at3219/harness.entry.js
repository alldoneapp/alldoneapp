/**
 * AT-3219 harness — the sections of the "Anna on top" card inline, with a "More" menu for the rest.
 *
 * Renders the REAL `MainSectionTabsHeader` (sidebar mode 'sectionsTop'), its real SectionInlineGroup,
 * AppPopover and section picker, in a host of the requested width, with a stand-in for the
 * Open / Done toggle on its right (the toggle itself is not part of this change; the stand-in has a
 * fixed size so the harness can check that the group never pushes it). The store applies the app's
 * own section switch action, so picking an option really changes the selection.
 */
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Text, View } from 'react-native'
import { Provider } from 'react-redux'
import { legacy_createStore as createStore } from 'redux'
import { reduxBatch } from '@manaflair/redux-batch'

import MainSectionTabsHeader from '../../components/TaskListView/Header/MainSectionTabsHeader'
import { colors } from '../../components/styles/global'
import { setLanguage, translate } from '../../i18n/TranslationService'
import { setColorModePreference } from '../../Themes/colorMode'

const reducer = (state, action) => {
    if (action.type === 'SET') return { ...state, ...action.payload }
    if (action.type === 'Set selected sidebar tab') return { ...state, selectedSidebarTab: action.tab }
    return state
}

// Looks like the "Offen 4 | Erledigt 6" pill of the screenshot; fixed content, so a fixed width.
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
            <Text style={{ color: colors.Primary100, fontFamily: 'Roboto-Medium', fontSize: 16 }}>
                {translate('Open')} 4
            </Text>
        </View>
        <View style={{ height: 32, paddingHorizontal: 12, justifyContent: 'center' }}>
            <Text style={{ color: colors.Text02, fontFamily: 'Roboto-Regular', fontSize: 16 }}>
                {translate('Done')} 6
            </Text>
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
    new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60))))

// A fresh mount.
window.__render = async ({ language, mode, viewportWidth, containerWidth, section = 'ROOT_TASKS' }) => {
    setLanguage(language)
    setColorModePreference(mode)
    current = { language, mode, viewportWidth, containerWidth }
    if (root) root.unmount()
    root = createRoot(document.getElementById('root'))
    store = createStore(
        reducer,
        {
            selectedSidebarTab: section,
            selectedProjectIndex: -1,
            loggedUserProjects: [],
            loggedUser: { realProjectIds: [], isAnonymous: false, sidebarNavigationMode: 'sectionsTop' },
            screenDimensions: { width: viewportWidth },
            smallScreenNavigation: viewportWidth < 768,
        },
        reduxBatch
    )
    draw()
    await settle()
    return window.__measure()
}

// Same mount, new host width: only the row's onLayout can tell the group (no window resize).
window.__resize = async containerWidth => {
    current = { ...current, containerWidth }
    draw()
    await settle()
    return window.__measure()
}

// Same mount, new language: only the labels change width.
window.__language = async language => {
    setLanguage(language)
    current = { ...current, language }
    draw()
    await settle()
    return window.__measure()
}

window.__selected = () => store.getState().selectedSidebarTab

window.__measure = () => {
    const rect = node => {
        const r = node.getBoundingClientRect()
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }
    const host = document.getElementById('host')
    const groupRow = host.querySelector('[data-testid="section-inline-options"]')
    const group = host.querySelector('[data-testid="section-inline-group"]')
    const visible = groupRow
        ? Array.from(groupRow.querySelectorAll('[data-testid^="section-option-"], [data-testid="section-more"]'))
        : []
    const items = visible.map(node => {
        const label = Array.from(node.querySelectorAll('[dir="auto"]')).find(el => el.textContent.trim().length > 1)
        return {
            testID: node.getAttribute('data-testid'),
            text: label ? label.textContent : '',
            current: node.getAttribute('aria-current'),
            ariaLabel: node.getAttribute('aria-label'),
            expanded: node.getAttribute('aria-expanded'),
            truncated: label ? label.scrollWidth > label.clientWidth + 0.5 : false,
            box: rect(node),
        }
    })
    const measures = Array.from(host.querySelectorAll('[data-testid^="section-measure-"]')).map(node => ({
        testID: node.getAttribute('data-testid'),
        width: node.getBoundingClientRect().width,
    }))
    const toggle = document.getElementById('toggle-stand-in')
    return {
        selected: store.getState().selectedSidebarTab,
        items,
        measures,
        group: group ? rect(group) : null,
        card: rect(host.firstElementChild.firstElementChild),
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
