import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { StyleSheet } from 'react-native'
import { useSelector } from 'react-redux'

import FlatStripMilestone from './FlatStripMilestone'

let mockStatus = null
jest.mock('react-redux', () => ({ useSelector: jest.fn(), useDispatch: () => jest.fn() }))
jest.mock('../../Icon', () => 'Icon')
jest.mock('../../../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('../../TopBar/useConnectionChipStatus', () => () => mockStatus)
jest.mock('../../GoalsView/useMilestoneTaskStatistics', () => () => ({ tasksAmount: 0 }))
jest.mock('../../GoalsView/flatMilestoneText', () => ({
    getFlatMilestoneText: () => ({ text: 'Milestone 05.01.2027', overdue: false }),
    getShortFlatMilestoneText: () => ({ text: '05.01.2027', overdue: false }),
}))
jest.mock('../../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    checkIfSelectedProject: index => index > -1,
}))
jest.mock('../../../redux/actions', () => ({ setSelectedSidebarTab: jest.fn(), switchProject: jest.fn() }))

const render = (status, state) => {
    mockStatus = status
    useSelector.mockImplementation(selector =>
        selector({
            openMilestonesByProjectInTasks: { p1: [{ date: 1 }] },
            loggedUserProjectsMap: { p1: { index: 0 } },
            smallScreenNavigation: true,
            isMiddleScreen: true,
            selectedProjectIndex: 0,
            ...state,
        })
    )
    let tree
    act(() => {
        tree = renderer.create(<FlatStripMilestone projectId="p1" />)
    })
    return tree.root.findAll(node => node.props.testID === 'flat-strip-milestone')[0]
}
const isHidden = (status, state) => {
    const button = render(status, state)
    return StyleSheet.flatten(button.props.style).visibility === 'hidden'
}

describe('FlatStripMilestone', () => {
    it("makes room for the connection pill on a phone, in an open project's strip only", () => {
        expect(isHidden('reconnecting')).toBe(true)
        expect(isHidden(null)).toBe(false)
        expect(isHidden('reconnecting', { selectedProjectIndex: -1 })).toBe(false)
        expect(isHidden('reconnecting', { smallScreenNavigation: false })).toBe(false)
    })

    it("has the milestones' flag on every width", () => {
        for (const smallScreenNavigation of [true, false])
            expect(render(null, { smallScreenNavigation }).findByType('Icon').props.name).toBe('flag')
    })
})
