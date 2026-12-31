import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Text } from 'react-native'

import GoalsUserGroupHeader from './GoalsUserGroupHeader'
import { ensureProjectDataLoaded } from '../../utils/InitialLoad/projectDataLoader'

let mockState
jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState) }))
jest.mock('../Avatar', () => 'Avatar')
jest.mock('../../i18n/TranslationService', () => ({ translate: key => key }))
jest.mock('../../utils/InitialLoad/projectDataLoader', () => ({ ensureProjectDataLoaded: jest.fn() }))
jest.mock('../TaskListView/Utils/TasksHelper', () => ({ getPeopleById: () => undefined }))
jest.mock('../TaskListView/flatList', () => ({
    flatListStyles: {},
    useFlatHeadingText: () => null,
    useFlatList: () => true,
}))
jest.mock('../Workstreams/WorkstreamHelper', () => ({
    DEFAULT_WORKSTREAM_ID: 'ws@default',
    getWorkstreamInProject: (projectId, id) =>
        (mockState.projectWorkstreams[projectId] || []).find(({ uid }) => uid === id) || null,
}))

it('waits for a workstream that is loaded after the goals (AT-3452)', () => {
    mockState = { projectUsers: {}, projectContacts: {}, projectWorkstreams: {} }
    const header = () => <GoalsUserGroupHeader projectId="p1" userId="ws@1" navigateToSection={() => {}} />
    let tree
    act(() => {
        tree = renderer.create(header())
    })
    expect(tree.root.findAllByType(Text)).toHaveLength(0)
    expect(ensureProjectDataLoaded).toHaveBeenCalledWith('p1')

    mockState = { ...mockState, projectWorkstreams: { p1: [{ uid: 'ws@1', displayName: 'Marketing' }] } }
    act(() => tree.update(header()))
    expect(tree.root.findByType(Text).props.children).toBe('Goals assigned to Marketing')
})
