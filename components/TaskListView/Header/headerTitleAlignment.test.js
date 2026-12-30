/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer from 'react-test-renderer'
import { StyleSheet } from 'react-native'
import { useSelector } from 'react-redux'

import AllProjectsLine from './AllProjectsLine/AllProjectsLine'
import ProjectHeader from './ProjectHeader'

jest.mock('react-redux', () => ({ useDispatch: () => jest.fn(), useSelector: jest.fn() }))
jest.mock('../../../redux/store', () => ({ getState: () => ({ loggedUserProjectsMap: {} }) }))
jest.mock('../../../redux/actions', () => ({ setSelectedNavItem: jest.fn(() => ({ type: 'noop' })) }))
jest.mock('../../../utils/NavigationService', () => ({ navigate: jest.fn() }))
jest.mock('./ProjectAndUserData', () => 'ProjectAndUserData')
jest.mock('./TagsArea', () => 'TagsArea')
jest.mock('./ProjectPostponeSwipe', () => props => props.children)
jest.mock('../../RootView/RootSectionNavigation', () => 'RootSectionNavigation')
jest.mock('./AllProjectsLine/AllProjectData', () => 'AllProjectData')
jest.mock('../../Avatar', () => 'Avatar')
jest.mock('../../UIComponents/FloatModals/MorePopupsOfMainViews/Tasks/TaskHeaderMoreButton', () => 'More')
jest.mock('../ToggleByTime', () => 'ToggleByTime')

/**
 * AT-3436: the top header line starts with its title at the left padding on every screen size and in every
 * view. AT-3132 centred it on mobile with an invisible spacer as wide as the actions on the right.
 */

// The host node carrying the style.
const byTestID = (tree, testID) =>
    tree.root.findAll(node => node.props.testID === testID && node.props.style !== undefined, { deep: false })
const style = node => StyleSheet.flatten(node.props.style)

const mockState = state => useSelector.mockImplementation(selector => selector(state))

describe('ProjectHeader is left aligned on every screen size (AT-3436)', () => {
    const state = (selectedProjectIndex, mobile) => ({
        currentUser: { uid: 'u1' },
        loggedUser: { uid: 'u1' },
        selectedSidebarTab: 'tasks',
        smallScreenNavigation: mobile,
        smallScreenNavSidebarCollapsed: mobile,
        loggedUserProjectsMap: {},
        selectedProjectIndex,
    })

    it.each([
        ['the selected project on mobile', 3, true],
        ['the selected project on desktop', 3, false],
        ['a per-project line of All projects on mobile', -1, true],
    ])('starts the line with the title, then the actions: %s', (_, selectedProjectIndex, mobile) => {
        mockState(state(selectedProjectIndex, mobile))
        const customRight = React.createElement('CustomRight')
        const tree = renderer.create(
            <ProjectHeader projectIndex={3} projectId="p3" showTaskMore customRight={customRight} />
        )

        // Nothing sits before the title (AT-3132 had a spacer there), and the actions follow it in order.
        const title = tree.root.findByType('ProjectAndUserData')
        const row = title.parent
        expect(row.children.map(child => child.type)).toEqual(['ProjectAndUserData', 'TagsArea', 'CustomRight'])
        expect(tree.root.findByType('TagsArea').props.showTaskMore).toBe(true)
    })
})

describe('AllProjectsLine is left aligned on every screen size (AT-3436)', () => {
    const customRight = React.createElement('CustomRight')
    const cases = [
        ['Notes, Goals, Contacts', { showActions: false }, []],
        ['Chats', { showActions: false, customRight }, ['CustomRight']],
        ['a line with its own menu', {}, ['More']],
    ]

    describe.each([
        ['mobile', true],
        ['desktop', false],
    ])('%s', (_, mobile) => {
        beforeEach(() => {
            mockState({
                loggedUser: { uid: 'user-1', photoURL: '', sidebarNavigationMode: 'sharedLinkSimple' },
                taskViewToggleSection: 'Open',
                smallScreenNavigation: mobile,
            })
        })

        it.each(cases)('starts the line with the title, then the actions: %s', (_, props, actionTypes) => {
            const tree = renderer.create(<AllProjectsLine {...props} />)
            const title = byTestID(tree, 'all-projects-line-title')[0]
            const actions = byTestID(tree, 'all-projects-line-actions')[0]

            // Nothing sits before the title, and it takes the whole room up to the actions.
            const row = title.parent
            expect(row.children).toHaveLength(2)
            expect(row.children[0]).toBe(title)
            expect(row.children[1]).toBe(actions)
            expect(style(title)).toEqual(expect.objectContaining({ flex: 1, minWidth: 0 }))
            expect(style(title).justifyContent).toBeUndefined()
            expect(title.findAllByType('Avatar')).toHaveLength(1)

            // The actions keep their room: the title gives way to them (AT-2263).
            expect(style(actions).flexShrink).toBe(0)
            const shown = ['CustomRight', 'More'].filter(type => actions.findAllByType(type).length)
            expect(shown).toEqual(actionTypes)
        })

        it(`puts the grouping toggle ${mobile ? 'under' : 'beside'} the title`, () => {
            const tree = renderer.create(<AllProjectsLine showActions={false} />)
            // The nearest styled ancestor of the title that lays out more than the title itself.
            let block = tree.root.findByType('AllProjectData').parent
            while (!block.findAllByType('ToggleByTime').length) block = block.parent
            while (!block.props.style) block = block.parent
            expect(style(block).flexDirection).toBe(mobile ? 'column' : 'row')
            expect(style(block).alignItems).toBe(mobile ? 'flex-start' : 'center')
        })
    })
})
