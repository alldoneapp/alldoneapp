import React from 'react'
import renderer from 'react-test-renderer'
import { StyleSheet } from 'react-native'

import { colors } from '../styles/global'
import AnnaHomeContext from '../Anna/AnnaHomeContext'

const mockDispatch = jest.fn()
let mockState

jest.mock('react-redux', () => ({
    useDispatch: () => mockDispatch,
    useSelector: selector => selector(mockState),
}))
jest.mock('../Icon', () => 'Icon')
jest.mock('../Feeds/FollowSwitchableTag/AmountTag', () => 'AmountTag')
jest.mock('../../utils/HelperFunctions', () => ({ dismissAllPopups: jest.fn() }))
jest.mock('../../utils/NavigationService', () => ({ navigate: jest.fn() }))
jest.mock('../../redux/store', () => ({ getState: () => ({ expandedNavPicker: false }) }))
jest.mock('../../utils/TabNavigationConstants', () => ({ DV_TAB_ROOT_TASKS: 'tasks' }))
jest.mock('../SettingsView/ProjectsSettings/ProjectHelper', () => ({ ALL_PROJECTS_INDEX: -1 }))
jest.mock('../../redux/actions', () => ({
    navigateToAllProjectsTasks: options => ({ type: 'all project tasks', options }),
    setSelectedSidebarTab: tab => ({ type: 'sidebar tab', tab }),
    switchProject: projectIndex => ({ type: 'switch project', projectIndex }),
}))

const HomeButton = require('./HomeButton').default

describe('HomeButton open tasks badge', () => {
    beforeEach(() => {
        mockDispatch.mockClear()
        mockState = {
            loggedUser: {
                uid: 'user-1',
                archivedProjectIds: ['archived'],
                templateProjectIds: ['template'],
            },
            sidebarNumbers: {
                active: { 'user-1': 43 },
                archived: { 'user-1': 5 },
                template: { 'user-1': 8 },
            },
        }
    })

    it('shows the open task amount beside the home icon, from active projects', () => {
        const component = renderer.create(<HomeButton color="black" />)
        expect(component.root.findByType('Icon').props.name).toBe('home')
        const badge = component.root.findByProps({ testID: 'home-open-tasks-badge' })

        expect(badge.findByType('AmountTag').props).toEqual(
            expect.objectContaining({ feedAmount: 43, isFollowedButton: false, showFullAmount: true })
        )
        expect(StyleSheet.flatten(badge.findByType('AmountTag').props.style).backgroundColor).toBe(colors.Primary100)
    })

    it('does not show a badge while the count is zero or loading', () => {
        mockState.sidebarNumbers = { loading: true, active: {} }
        const component = renderer.create(<HomeButton color="black" />)

        expect(component.root.findAllByProps({ testID: 'home-open-tasks-badge' })).toHaveLength(0)
    })

    it('configures the badge to show the full amount for large counts', () => {
        mockState.sidebarNumbers.active['user-1'] = 123
        const component = renderer.create(<HomeButton color="black" />)
        const amountTag = component.root.findByType('AmountTag')

        expect(amountTag.props.feedAmount).toBe(123)
        expect(amountTag.props.showFullAmount).toBe(true)
    })
})

// AT-3356: inside AnnaShell the button follows the person's saved mode.
describe('HomeButton by the saved mode', () => {
    const renderIn = home => {
        let component
        renderer.act(() => {
            component = renderer.create(
                <AnnaHomeContext.Provider value={home}>
                    <HomeButton color="black" />
                </AnnaHomeContext.Provider>
            )
        })
        return component
    }
    const press = component => {
        const button = component.root.findAll(node => node.props.accessibilityLabel && node.props.onPress)[0]
        renderer.act(() => button.props.onPress())
    }
    beforeEach(() => {
        mockDispatch.mockClear()
        mockState = { loggedUser: { uid: 'user-1' }, sidebarNumbers: { active: { 'user-1': 43 } } }
    })

    it('goes where the shell says, with the open tasks counted only where it opens them', () => {
        const goHome = jest.fn()
        const app = renderIn({ opensAssistant: false, goHome })
        expect(app.root.findAllByType('AmountTag')).toHaveLength(1)
        press(app)
        expect(goHome).toHaveBeenCalledTimes(1)

        const assistant = renderIn({ opensAssistant: true, goHome })
        expect(assistant.root.findAllByType('AmountTag')).toHaveLength(0)
        press(assistant)
        expect(goHome).toHaveBeenCalledTimes(2)
        expect(mockDispatch).not.toHaveBeenCalled()
    })

    it('opens the open tasks of all projects outside the shell', () => {
        press(renderIn(null))
        expect(JSON.stringify(mockDispatch.mock.calls)).toContain('all project tasks')
    })
})
