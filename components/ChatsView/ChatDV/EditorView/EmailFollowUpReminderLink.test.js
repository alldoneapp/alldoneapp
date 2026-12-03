/**
 * @jest-environment jsdom
 */

import React from 'react'
import { Text, TouchableOpacity } from 'react-native'
import renderer, { act } from 'react-test-renderer'

import EmailFollowUpReminderLink from './EmailFollowUpReminderLink'
import { getTaskData } from '../../../../utils/backends/firestore'
import URLTrigger from '../../../../URLSystem/URLTrigger'
import { getDvMainTabLink } from '../../../../utils/LinkingHelper'

let mockState
jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState) }))
jest.mock('../../../../i18n/TranslationService', () => ({ translate: jest.fn(key => key) }))
jest.mock('../../../Icon', () => 'Icon')
jest.mock('../../../../utils/backends/firestore', () => ({ getTaskData: jest.fn() }))
jest.mock('../../../../URLSystem/URLTrigger', () => ({ __esModule: true, default: { processUrl: jest.fn() } }))
jest.mock('../../../../utils/NavigationService', () => ({ __esModule: true, default: { name: 'nav' } }))
jest.mock('../../../../utils/LinkingHelper', () => ({
    getDvMainTabLink: jest.fn((projectId, objectId) => `/projects/${projectId}/tasks/${objectId}/properties`),
}))

const OWNER = 'owner-1'
const REFERENCE = { projectId: 'project-1', taskId: 'task-1' }
const CLEARED_TEXT = 'Carsten Leminsky hat geantwortet. Die Nachfass-Erinnerung für diese E-Mail ist erledigt.'

const render = async (comment, props = {}) => {
    let tree
    await act(async () => {
        tree = renderer.create(<EmailFollowUpReminderLink comment={comment} {...props} />)
    })
    await act(async () => {
        await Promise.resolve()
    })
    return tree
}
const links = tree => tree.root.findAll(node => node.type === TouchableOpacity)

describe('AT-3212 EmailFollowUpReminderLink', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockState = { loggedUser: { uid: OWNER, isAnonymous: false, projectIds: ['project-1'] } }
    })

    test('a done reminder task: shows the link, which opens its Properties tab', async () => {
        getTaskData.mockResolvedValue({ id: 'task-1', userId: OWNER, isPublicFor: [OWNER], done: true, inDone: true })
        const onNavigate = jest.fn()
        const tree = await render({ commentText: CLEARED_TEXT, emailFollowUpReminder: REFERENCE }, { onNavigate })

        expect(getTaskData).toHaveBeenCalledWith('project-1', 'task-1')
        const [link] = links(tree)
        expect(link.props.accessibilityLabel).toBe('Open follow-up reminder')
        expect(link.props.accessibilityRole).toBe('link')
        // A fixed label: nothing of the target (its name) is shown.
        expect(tree.root.findAllByType(Text).map(node => node.props.children)).toEqual(['Open follow-up reminder'])

        act(() => link.props.onPress())
        expect(onNavigate).toHaveBeenCalledTimes(1)
        expect(getDvMainTabLink).toHaveBeenCalledWith('project-1', 'task-1', 'tasks')
        expect(URLTrigger.processUrl).toHaveBeenCalledWith(
            { name: 'nav' },
            '/projects/project-1/tasks/task-1/properties'
        )
    })

    test('an older comment without a reference renders nothing and reads nothing', async () => {
        const tree = await render({ commentText: CLEARED_TEXT })
        expect(tree.toJSON()).toBeNull()
        expect(getTaskData).not.toHaveBeenCalled()
    })

    test('an ambiguous reference (several tasks) renders nothing', async () => {
        const tree = await render({
            commentText: CLEARED_TEXT,
            emailFollowUpReminder: [REFERENCE, { projectId: 'project-1', taskId: 'task-2' }],
        })
        expect(tree.toJSON()).toBeNull()
        expect(getTaskData).not.toHaveBeenCalled()
    })

    test('a reminder task that no longer resolves renders nothing', async () => {
        getTaskData.mockResolvedValue(null)
        const tree = await render({ commentText: CLEARED_TEXT, emailFollowUpReminder: REFERENCE })
        expect(getTaskData).toHaveBeenCalled()
        expect(tree.toJSON()).toBeNull()
    })

    test('a denied read renders nothing', async () => {
        getTaskData.mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' }))
        const tree = await render({ commentText: CLEARED_TEXT, emailFollowUpReminder: REFERENCE })
        expect(tree.toJSON()).toBeNull()
    })

    test('a member who may not see the private reminder renders nothing', async () => {
        mockState = { loggedUser: { uid: 'teammate', isAnonymous: false, projectIds: ['project-1'] } }
        getTaskData.mockResolvedValue({ id: 'task-1', userId: OWNER, isPublicFor: [OWNER] })
        const tree = await render({ commentText: CLEARED_TEXT, emailFollowUpReminder: REFERENCE })
        expect(tree.toJSON()).toBeNull()
    })

    test('a viewer outside the project, or anonymous, renders nothing without reading the task', async () => {
        mockState = { loggedUser: { uid: 'outsider', isAnonymous: false, projectIds: ['other'] } }
        expect((await render({ emailFollowUpReminder: REFERENCE })).toJSON()).toBeNull()
        mockState = { loggedUser: { uid: 'anon', isAnonymous: true, projectIds: ['project-1'] } }
        expect((await render({ emailFollowUpReminder: REFERENCE })).toJSON()).toBeNull()
        expect(getTaskData).not.toHaveBeenCalled()
    })
})
