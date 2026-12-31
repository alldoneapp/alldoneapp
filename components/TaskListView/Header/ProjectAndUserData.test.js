/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer from 'react-test-renderer'
import { useSelector } from 'react-redux'

import ProjectAndUserData from './ProjectAndUserData'
import { useFlatList } from '../flatList'
import useShowNewCommentsBubbleInBoard from '../../../hooks/Chats/useShowNewCommentsBubbleInBoard'
import useEmailLabelGroups from '../EmailLine/useEmailLabelGroups'

jest.mock('react-redux', () => ({
    useSelector: jest.fn(),
}))
jest.mock('../../Icon', () => 'Icon')
jest.mock('../flatList', () => ({ useFlatList: jest.fn(() => false) }))
jest.mock('../../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    checkIfSelectedAllProjects: index => index === -1,
}))
jest.mock('../../styles/global', () => ({
    colors: { Text02: '#666666' },
}))
jest.mock('./ProjectLine', () => 'ProjectLine')
jest.mock('./UserLine', () => 'UserLine')
jest.mock('./NotificationBubble', () => 'NotificationBubble')
jest.mock('../EmailLine/EmailLabelChip', () => 'EmailLabelChip')
jest.mock('../EmailLine/useEmailLabelGroups', () => jest.fn())
jest.mock('../../../hooks/Chats/useShowNewCommentsBubbleInBoard', () => jest.fn())

const projectId = 'project-1'

const renderProjectData = notificationData => {
    useSelector.mockImplementation(selector =>
        selector({ smallScreenNavigation: false, selectedProjectIndex: -1, loggedUser: { uid: 'user-1' } })
    )
    useShowNewCommentsBubbleInBoard.mockReturnValue({
        showFollowedBubble: false,
        showUnfollowedBubble: false,
        totalFollowed: 0,
        totalUnfollowed: 0,
        ...notificationData,
    })

    return renderer.create(
        <ProjectAndUserData projectId={projectId} projectIndex={0} userInHeader={{ uid: 'user-1' }} />
    )
}

describe('ProjectAndUserData comment badges', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    it('keeps the red badge on a project line that is rendered for another reason', () => {
        const tree = renderProjectData({ showFollowedBubble: true, totalFollowed: 2 })
        const badge = tree.root.findByType('NotificationBubble')

        expect(badge.props).toEqual(expect.objectContaining({ amount: 2, isFollowedNotification: true, projectId }))
    })

    it('keeps the grey badge on a project line that is rendered for another reason', () => {
        const tree = renderProjectData({ showUnfollowedBubble: true, totalUnfollowed: 3 })
        const badge = tree.root.findByType('NotificationBubble')

        expect(badge.props).toEqual(expect.objectContaining({ amount: 3, projectId }))
        expect(badge.props.isFollowedNotification).toBeUndefined()
    })
})

describe('ProjectAndUserData email pill (AT-3110)', () => {
    it('does not show the email pill on a project header; messages are reached through Chats', () => {
        const tree = renderProjectData({})

        expect(tree.root.findAllByType('EmailLabelChip')).toHaveLength(0)
        expect(useEmailLabelGroups).not.toHaveBeenCalled()
        expect(tree.root.findAllByType('ProjectLine')).toHaveLength(1)
        expect(tree.root.findAllByType('UserLine')).toHaveLength(1)
    })
})

describe('ProjectAndUserData title room (AT-3436)', () => {
    it.each([true, false])('is left aligned and spends no width on a placeholder (mobile: %s)', mobile => {
        useSelector.mockImplementation(selector =>
            selector({ smallScreenNavigation: mobile, selectedProjectIndex: -1, loggedUser: { uid: 'user-1' } })
        )
        useShowNewCommentsBubbleInBoard.mockReturnValue({
            showFollowedBubble: false,
            showUnfollowedBubble: false,
            totalFollowed: 0,
            totalUnfollowed: 0,
        })
        const tree = renderer.create(
            <ProjectAndUserData
                projectId={projectId}
                projectIndex={0}
                userInHeader={{ uid: 'user-1', displayName: 'Karsten' }}
            />
        )
        const container = tree.root.findAll(node => node.props.testID === 'project-and-user-data' && node.props.style, {
            deep: false,
        })[0]

        expect(container.props.style).toEqual(expect.objectContaining({ justifyContent: 'flex-start', minWidth: 0 }))
        // The invisible "compass" icon after the names took 19px from a truncated project name.
        expect(tree.root.findAllByType('Icon')).toHaveLength(0)
        expect(tree.root.findAllByType('ProjectLine')).toHaveLength(1)
        expect(tree.root.findAllByType('UserLine')).toHaveLength(1)
    })
})

describe('ProjectAndUserData in the flat list (AT-3448)', () => {
    const renderFlat = ({ selectedProjectIndex, uid }) => {
        useFlatList.mockReturnValue(true)
        useSelector.mockImplementation(selector =>
            selector({ smallScreenNavigation: false, selectedProjectIndex, loggedUser: { uid: 'user-1' } })
        )
        useShowNewCommentsBubbleInBoard.mockReturnValue({ totalFollowed: 0, totalUnfollowed: 0 })
        return renderer.create(
            <ProjectAndUserData projectId={projectId} projectIndex={0} userInHeader={{ uid, displayName: 'Name' }} />
        )
    }
    afterEach(() => useFlatList.mockReturnValue(false))

    it.each([
        ['own board in All projects', -1, 'user-1', 0],
        ["someone else's board in All projects", -1, 'user-2', 1],
        ['own board in a selected project, where the name opens the picker', 0, 'user-1', 1],
    ])('names the user only where that says something: %s', (_, selectedProjectIndex, uid, names) => {
        const tree = renderFlat({ selectedProjectIndex, uid })
        expect(tree.root.findAllByType('UserLine')).toHaveLength(names)
        expect(tree.root.findAllByType('ProjectLine')).toHaveLength(1)
    })
})
