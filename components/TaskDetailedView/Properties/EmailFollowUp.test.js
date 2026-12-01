import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Text } from 'react-native'

import EmailFollowUp from './EmailFollowUp'

const mockExpect = jest.fn()
const mockStop = jest.fn()
let mockFollowUp = null

jest.mock('../../Icon', () => 'Icon')
jest.mock('../../UIControls/Button', () => {
    const React = require('react')
    const { Text } = require('react-native')
    return ({ title, onPress, disabled }) => (
        <Text testID={`button-${title}`} onPress={onPress} disabled={disabled}>
            {title}
        </Text>
    )
})
jest.mock('../../UIComponents/FloatModals/DateFormatPickerModal', () => ({ getDateFormat: () => 'DD.MM.YYYY' }))
jest.mock('../../../i18n/TranslationService', () => ({
    translate: jest.fn((text, params) => (params ? `${text} ${params.date}` : text)),
}))
jest.mock('../../../utils/Gmail/emailFollowUp', () => {
    const actual = jest.requireActual('../../../utils/Gmail/emailFollowUp')
    return {
        ...actual,
        expectEmailReply: (...args) => mockExpect(...args),
        stopWaitingForEmailReply: (...args) => mockStop(...args),
        watchEmailFollowUp: (userId, id, callback) => {
            callback(id ? mockFollowUp : null)
            return () => {}
        },
    }
})

const emailTask = (extra = {}) => ({
    id: 'task-1',
    gmailData: { provider: 'google', threadId: 'thread-1', accountUserId: 'u1' },
    ...extra,
})
const create = element => {
    let tree
    act(() => {
        tree = renderer.create(element)
    })
    return tree
}
const texts = tree => tree.root.findAllByType(Text).map(node => [].concat(node.props.children).join(''))

describe('AT-3193 EmailFollowUp task property', () => {
    beforeEach(() => {
        mockFollowUp = null
        mockExpect.mockReset().mockResolvedValue({})
        mockStop.mockReset().mockResolvedValue({})
    })

    test('is hidden for tasks without an email thread and for other members', () => {
        expect(create(<EmailFollowUp projectId="p1" task={{ id: 't' }} loggedUserId="u1" />).toJSON()).toBeNull()
        expect(create(<EmailFollowUp projectId="p1" task={emailTask()} loggedUserId="u2" />).toJSON()).toBeNull()
    })

    test('offers Expect reply on the owner’s email task', async () => {
        const tree = create(<EmailFollowUp projectId="p1" task={emailTask()} loggedUserId="u1" />)
        await act(async () => tree.root.findByProps({ testID: 'button-Expect reply' }).props.onPress())
        expect(mockExpect).toHaveBeenCalledWith('p1', 'task-1')
    })

    test('shows the waiting state privately with the follow-up date and Stop waiting', async () => {
        mockFollowUp = {
            status: 'waiting',
            dueAt: new Date(2026, 11, 3).getTime(),
            recipients: [{ name: 'Anna Smith', email: 'anna@client.com' }],
        }
        const task = emailTask({ emailFollowUp: { id: 'f1', ownerId: 'u1', status: 'waiting' } })
        const tree = create(<EmailFollowUp projectId="p1" task={task} loggedUserId="u1" />)
        expect(texts(tree)).toContain('Waiting for reply until 03.12.2026 · Anna Smith')
        await act(async () => tree.root.findByProps({ testID: 'button-Stop waiting' }).props.onPress())
        expect(mockStop).toHaveBeenCalledWith({ followUpId: 'f1', projectId: 'p1', taskId: 'task-1' })
    })

    test('never reads another user’s follow-up record', () => {
        const task = emailTask({
            gmailData: { provider: 'google', threadId: 'thread-1', accountUserId: 'u2' },
            emailFollowUp: { id: 'f1', ownerId: 'u2', status: 'waiting' },
        })
        expect(create(<EmailFollowUp projectId="p1" task={task} loggedUserId="u1" />).toJSON()).toBeNull()
    })
})
