/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Text } from 'react-native'
import { useSelector, useDispatch } from 'react-redux'

import WorkflowHeader from './WorkflowHeader'

jest.mock('react-redux', () => ({
    useSelector: jest.fn(),
    useDispatch: jest.fn(),
}))
jest.mock('../../Icon', () => 'Icon')
jest.mock('../../Line', () => 'Line')
jest.mock('../../Avatar', () => 'Avatar')
jest.mock('./WorkflowStepsAvatars', () => 'WorkflowStepsAvatars')
jest.mock('./FillLine', () => 'FillLine')
jest.mock('../../styles/global', () => ({
    __esModule: true,
    default: { caption1: {} },
    colors: { Text03: '#8C8C8C' },
}))
jest.mock('../../../utils/HelperFunctions', () => ({
    __esModule: true,
    default: { getFirstName: name => name.split(' ')[0] },
    dismissAllPopups: jest.fn(),
}))
jest.mock('../../../redux/actions', () => ({}))
jest.mock('../../../URLSystem/Tasks/URLsTasks', () => ({ __esModule: true, default: { push: jest.fn() } }))
jest.mock('../../../utils/NavigationService', () => ({ navigate: jest.fn() }))
jest.mock('../../../i18n/TranslationService', () => ({ translate: key => key }))

const owner = {
    uid: 'owner-1',
    displayName: 'Ada Owner',
    photoURL: '',
    workflow: { 'project-1': { 'step-1': { reviewerUid: 'user-1', description: 'Check copy', sortIndex: 0 } } },
}

const renderHeader = currentStepId => {
    useSelector.mockImplementation(selector => selector({ selectedSidebarTab: null }))
    useDispatch.mockReturnValue(jest.fn())
    let tree
    act(() => {
        tree = renderer.create(
            <WorkflowHeader
                projectId="project-1"
                currentStepId={currentStepId}
                assignee={owner}
                reviewer={{ uid: 'user-1' }}
                workflowDirectionText="from"
                task={{ id: 'task-1', userId: 'owner-1', stepHistory: ['Open', currentStepId] }}
            />
        )
    })
    return tree.root.findByType(Text).props.children
}

describe('WorkflowHeader', () => {
    it('shows the description of the current workflow step', () => {
        expect(renderHeader('step-1')).toBe('from Ada • Check copy')
    })

    it('renders without a description when the current step is no longer in the workflow', () => {
        expect(renderHeader('deleted-step')).toBe('from Ada')
    })
})
