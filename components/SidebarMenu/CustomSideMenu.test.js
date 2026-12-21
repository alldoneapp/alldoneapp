import React from 'react'
import renderer, { act } from 'react-test-renderer'

let mockState = {}
let mockCollapsible = { expanded: false, overlay: true }
let mockContainerStyle = null

jest.mock('react-redux', () => ({
    useDispatch: () => jest.fn(),
    useSelector: selector =>
        selector({
            smallScreenNavigation: false,
            sidebarDocked: false,
            loggedUser: { isAnonymous: false, themeName: 'modern' },
            ...mockState,
        }),
}))
jest.mock('./LoggedUserSidebar/LoggedUserSidebar', () => ({ containerStyle }) => {
    mockContainerStyle = containerStyle
    return 'logged user sidebar'
})
jest.mock('./AnonymousUserSidebar/AnonymousUserSidebar', () => () => 'anonymous sidebar')
jest.mock('./ProjectFolding/Common/CollapseButton', () => () => null)
jest.mock('./Backdrop', () => () => null)
jest.mock('./Collapsible/UseCollapsibleSidebar', () => () => mockCollapsible)
jest.mock('../../Themes/Themes', () => ({ getTheme: () => ({}) }))
jest.mock('./Themes/index', () => ({ Themes: {} }))
jest.mock('../../redux/actions', () => ({ setWebSideBarLayout: () => ({ type: 'layout' }) }))

import { StyleSheet } from 'react-native'

import CustomSideMenu from './CustomSideMenu'
import { AnnaShellSidebarContext } from '../Anna/AnnaShellSidebarContext'
import { SIDEBAR_ROW_HEIGHT } from '../styles/global'

const mount = shellDrawsSidebar => {
    let tree
    act(() => {
        tree = renderer.create(
            <AnnaShellSidebarContext.Provider value={shellDrawsSidebar}>
                <CustomSideMenu navigation={{}} />
            </AnnaShellSidebarContext.Provider>
        )
    })
    return JSON.stringify(tree.toJSON())
}

// AT-3121: with the "Sections on top" sidebar and the chat open, AnnaShell draws the one sidebar left
// of the chat; the screens in its workspace leave theirs out.
describe('CustomSideMenu inside the assistant shell', () => {
    it('draws the sidebar where the shell does not', () => {
        expect(mount(false)).toContain('logged user sidebar')
    })

    it('leaves it out while the shell draws it', () => {
        expect(mount(true)).toBe('null')
    })
})

// AT-3338: the sidebar body must end exactly where the "Collapse sidebar" row (SIDEBAR_ROW_HEIGHT high,
// absolute at the bottom) starts. A hard-coded 56px outlived the row's move to 48px and left an 8px
// strip where the floating row's upward shadow showed as a dark bar, read as a horizontal scrollbar.
// browser-tests/at3338 checks the real geometry in Chromium.
describe('CustomSideMenu body height', () => {
    afterEach(() => {
        mockState = {}
        mockCollapsible = { expanded: false, overlay: true }
        mockContainerStyle = null
    })

    const bodyHeight = () => StyleSheet.flatten(mockContainerStyle).height

    it.each([
        ['desktop, kept open', { expanded: true, overlay: false }, {}],
        ['desktop, collapsed rail', { expanded: false, overlay: true }, {}],
        ['desktop, opened over the content on hover', { expanded: true, overlay: true }, {}],
        ['phone drawer', { expanded: true, overlay: false }, { smallScreenNavigation: true }],
        [
            'docked beside the phone layout',
            { expanded: true, overlay: false },
            { smallScreenNavigation: true, sidebarDocked: true },
        ],
    ])('leaves exactly the collapse row free: %s', (_label, collapsible, state) => {
        mockCollapsible = collapsible
        mockState = state
        mount(false)
        expect(bodyHeight()).toBe(`calc(100% - ${SIDEBAR_ROW_HEIGHT}px)`)
    })
})
