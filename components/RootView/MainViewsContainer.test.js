import React from 'react'
import renderer from 'react-test-renderer'
import { View } from 'react-native'
import { useSelector } from 'react-redux'

import MainViewsContainer from './MainViewsContainer'
import AnnaTopStripContext from '../Anna/AnnaTopStripContext'
import { DV_TAB_ROOT_CHATS, DV_TAB_ROOT_CONTACTS, DV_TAB_ROOT_TASKS } from '../../utils/TabNavigationConstants'

jest.mock('react-redux', () => ({
    useSelector: jest.fn(),
}))
jest.mock('../TaskListView/MainTasksView', () => 'MainTasksView')
jest.mock('../ContactsView/ContactsView', () => 'ContactsView')
jest.mock('../GoalsView/GoalsView', () => 'GoalsView')
jest.mock('../Feeds/RootViewFeedsGlobalProject', () => 'RootViewFeedsGlobalProject')
jest.mock('../NotesView/NotesView', () => 'NotesView')
jest.mock('../ChatsView/ChatsView', () => 'ChatsView')
jest.mock('../WikiView/WikiView', () => 'WikiView')
jest.mock('../ArtifactsView/ArtifactsView', () => 'ArtifactsView')
jest.mock('../UIControls/CustomScrollView', () => 'CustomScrollView')
jest.mock('./RootSectionNavigation', () => 'RootSectionNavigation')
jest.mock('../TopBar/ConnectionStatusChip', () => 'ConnectionStatusChip')
const mockInsets = { right: 0 }
jest.mock('../../utils/safeAreaInsets', () => ({
    ...jest.requireActual('../../utils/safeAreaInsets'),
    getSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, ...mockInsets }),
}))
jest.mock('../TaskListView/FloatingAddTaskButton', () => 'FloatingAddTaskButton')
jest.mock('../ChatsView/ChatsEmailConnectionStatus', () => 'ChatsEmailConnectionStatus')
jest.mock('../SidebarMenu/Collapsible/UseCollapsibleSidebar', () => () => ({ overlay: false }))
jest.mock('../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    checkIfSelectedAllProjects: index => index === -1,
}))

const renderWithState = (responsiveState, underStrip = false) => {
    const state = {
        selectedSidebarTab: DV_TAB_ROOT_TASKS,
        selectedProjectIndex: 0,
        showFloatPopup: 1,
        ...responsiveState,
    }
    useSelector.mockImplementation(selector => selector(state))

    const tree = renderer.create(
        <AnnaTopStripContext.Provider value={underStrip}>
            <MainViewsContainer />
        </AnnaTopStripContext.Provider>
    )
    return tree.root.findByType('CustomScrollView')
}

// CustomScrollView is mocked away, so its pinned children are rendered on their own.
const findPinned = (scrollView, type) =>
    scrollView.props.fixedChildren
        ? renderer.create(<View>{scrollView.props.fixedChildren}</View>).root.findAllByType(type)
        : []

describe('MainViewsContainer popup scroll lock', () => {
    test.each([
        ['phone', { smallScreen: true, smallScreenNavigation: true, isMiddleScreen: true }],
        ['tablet', { smallScreen: true, smallScreenNavigation: false, isMiddleScreen: true }],
        ['desktop', { smallScreen: false, smallScreenNavigation: false, isMiddleScreen: false }],
    ])('%s pins the task action outside the scrolling content', (_mode, state) => {
        const scrollView = renderWithState({ ...state, showFloatPopup: 0 })

        expect(findPinned(scrollView, 'FloatingAddTaskButton')).toHaveLength(1)
    })

    it('does not render the floating task action outside the Tasks screen', () => {
        const scrollView = renderWithState({ selectedSidebarTab: DV_TAB_ROOT_CONTACTS, showFloatPopup: 0 })

        expect(findPinned(scrollView, 'FloatingAddTaskButton')).toHaveLength(0)
    })

    test.each([
        ['phone', { smallScreen: true, smallScreenNavigation: true, isMiddleScreen: true }],
        ['tablet', { smallScreen: true, smallScreenNavigation: false, isMiddleScreen: true }],
        ['desktop', { smallScreen: false, smallScreenNavigation: false, isMiddleScreen: false }],
    ])('%s pins the Chats email connection status overlay outside the scrolling content', (_mode, state) => {
        const scrollView = renderWithState({ ...state, selectedSidebarTab: DV_TAB_ROOT_CHATS, showFloatPopup: 0 })

        expect(findPinned(scrollView, 'ChatsEmailConnectionStatus')).toHaveLength(1)
        expect(scrollView.findAllByType('ChatsEmailConnectionStatus')).toHaveLength(0)
    })

    it('does not pin the Chats email connection status overlay outside the Chats screen', () => {
        const scrollView = renderWithState({ selectedSidebarTab: DV_TAB_ROOT_TASKS, showFloatPopup: 0 })

        expect(findPinned(scrollView, 'ChatsEmailConnectionStatus')).toHaveLength(0)
    })

    it('pins nothing over a desktop screen without the task action', () => {
        const scrollView = renderWithState({
            selectedSidebarTab: DV_TAB_ROOT_CONTACTS,
            smallScreen: false,
            smallScreenNavigation: false,
            showFloatPopup: 0,
        })

        expect(scrollView.props.fixedChildren).toBeNull()
    })

    test.each([
        ['phone', { smallScreen: true, smallScreenNavigation: true, isMiddleScreen: true }, false],
        ['tablet', { smallScreen: true, smallScreenNavigation: false, isMiddleScreen: true }, false],
        ['compact desktop', { smallScreen: true, smallScreenNavigation: false, isMiddleScreen: false }, false],
        ['wide desktop', { smallScreen: false, smallScreenNavigation: false, isMiddleScreen: false }, true],
    ])('%s layout applies the expected scroll lock while a popup is counted', (_mode, state, expected) => {
        expect(renderWithState(state).props.scrollEnabled).toBe(expected)
    })

    test.each([
        ['phone', { smallScreen: true, smallScreenNavigation: true, isMiddleScreen: true }],
        ['tablet', { smallScreen: true, smallScreenNavigation: false, isMiddleScreen: true }],
        ['compact desktop', { smallScreen: true, smallScreenNavigation: false, isMiddleScreen: false }],
        ['wide desktop', { smallScreen: false, smallScreenNavigation: false, isMiddleScreen: false }],
    ])('%s layout scrolls after the popup count is released', (_mode, state) => {
        expect(renderWithState({ ...state, showFloatPopup: 0 }).props.scrollEnabled).toBe(true)
    })

    // AT-2426: the stacked placement is no longer phone-only. The desktop header row
    // has no slack for a ~165px labelled chip, so every layout at or below the tablet
    // band renders it here instead of in the header.
    test.each([
        ['phone', { smallScreen: true, smallScreenNavigation: true, isMiddleScreen: true }],
        // Mid-resize: AppNavigator writes the nav flags and `smallScreen` in separate
        // dispatches, so there is a frame with only the first of them set.
        ['mid-resize', { smallScreen: false, smallScreenNavigation: true, isMiddleScreen: false }],
        ['tablet portrait', { smallScreen: true, smallScreenNavigation: false, isMiddleScreen: true }],
        // iPad Air / Pro 11 landscape: `smallScreen` but NOT `isMiddleScreen`. Measured
        // to overflow the header in German, which is why the band is `smallScreen`.
        ['tablet landscape', { smallScreen: true, smallScreenNavigation: false, isMiddleScreen: false }],
    ])('%s floats the connection chip over the viewport instead of giving it a row', (_mode, state) => {
        const scrollView = renderWithState({ ...state, showFloatPopup: 0 })

        // Pinned with the fixed children, outside the scrolling content, so it never
        // pushes the list down when it appears.
        const pinned = findPinned(scrollView, 'ConnectionStatusChip')
        expect(pinned).toHaveLength(1)
        expect(pinned[0].props.overlay).toBe(true)
        expect(scrollView.findAllByType('ConnectionStatusChip')).toHaveLength(0)
    })

    // AT-3449: a tablet showed the status twice, in the strip and as a pill below it.
    it("leaves the status to Anna's strip, except where that is only buttons in the status-bar column", () => {
        const tablet = { smallScreen: true, smallScreenNavigation: false, isMiddleScreen: true, showFloatPopup: 0 }
        expect(findPinned(renderWithState(tablet, true), 'ConnectionStatusChip')).toHaveLength(0)
        mockInsets.right = 84
        expect(findPinned(renderWithState(tablet, true), 'ConnectionStatusChip')).toHaveLength(1)
        mockInsets.right = 0
    })

    it('keeps the connection chip out of the page content on desktop', () => {
        const scrollView = renderWithState({
            smallScreen: false,
            smallScreenNavigation: false,
            isMiddleScreen: false,
            showFloatPopup: 0,
        })

        expect(scrollView.findAllByType('ConnectionStatusChip')).toHaveLength(0)
        expect(findPinned(scrollView, 'ConnectionStatusChip')).toHaveLength(0)
    })
})

// AT-3121: in the "Anna on top" sidebar the All projects line carries the section card below itself
// (AllProjectsLine), as a project's line does, so it is not drawn above the view. Since AT-3448 Artifacts
// and the wiki have that line too.
describe('the section card in All projects', () => {
    const hasCardOnTop = state =>
        renderWithState({ selectedProjectIndex: -1, showFloatPopup: 0, ...state }).findAllByType(
            'RootSectionNavigation'
        ).length > 0

    it.each([
        // Anonymous viewers of shared links keep the simple sidebar (AT-3281).
        [DV_TAB_ROOT_TASKS, 'sharedLinkSimple', true],
        // AT-3281: "Anna on top" for every account, whatever it has stored.
        [DV_TAB_ROOT_TASKS, 'simple', false],
        [DV_TAB_ROOT_TASKS, 'advanced', false],
        [DV_TAB_ROOT_TASKS, undefined, false],
        [DV_TAB_ROOT_TASKS, 'sectionsTop', false],
        [DV_TAB_ROOT_CONTACTS, 'sectionsTop', false],
        ['ROOT_ARTIFACTS', 'sectionsTop', false],
        ['ROOT_WIKI', 'sectionsTop', false],
    ])('on %s with the %s sidebar is above the view: %s', (tab, mode, onTop) => {
        expect(hasCardOnTop({ selectedSidebarTab: tab, loggedUser: { sidebarNavigationMode: mode } })).toBe(onTop)
    })

    it('keeps the 24px the card left above the line, as above a project line', () => {
        const scrollView = renderWithState({
            selectedProjectIndex: -1,
            showFloatPopup: 0,
            loggedUser: { sidebarNavigationMode: 'sectionsTop' },
        })
        const gaps = scrollView.findAll(node => node.props?.style?.height === 24)
        expect(gaps.length).toBeGreaterThan(0)
    })
})
