const mockRunCallable = jest.fn()

jest.mock('../backends/firestore', () => ({
    runHttpsCallableFunction: (...args) => mockRunCallable(...args),
    getDb: jest.fn(),
}))

import {
    canExpectReplyOnTask,
    expectEmailReply,
    getFollowUpDelay,
    getOwnFollowUpId,
    parseFollowUpDelay,
    stopWaitingForEmailReply,
    updateEmailFollowUpDelay,
} from './emailFollowUp'

describe('AT-3193 email follow-up client helpers', () => {
    beforeEach(() => mockRunCallable.mockReset())

    test('the delay input accepts whole numbers from 1 to 20', () => {
        expect(parseFollowUpDelay('3')).toBe(3)
        expect(parseFollowUpDelay(20)).toBe(20)
        ;['0', '21', '2.5', 'abc', '', null, undefined].forEach(value => expect(parseFollowUpDelay(value)).toBeNull())
    })

    test('the stored delay defaults to 3', () => {
        expect(getFollowUpDelay(undefined)).toBe(3)
        expect(getFollowUpDelay({})).toBe(3)
        expect(getFollowUpDelay({ delayBusinessDays: 7 })).toBe(7)
        expect(getFollowUpDelay({ delayBusinessDays: 70 })).toBe(3)
    })

    test('only the mailbox owner of a Gmail thread task can expect a reply', () => {
        const task = { gmailData: { provider: 'google', threadId: 't1', accountUserId: 'u1' } }
        expect(canExpectReplyOnTask(task, 'u1')).toBe(true)
        expect(canExpectReplyOnTask(task, 'u2')).toBe(false)
        expect(canExpectReplyOnTask({ gmailData: { provider: 'microsoft', threadId: 't1' } }, 'u1')).toBe(false)
        expect(canExpectReplyOnTask({ gmailData: { messageId: 'm1' } }, 'u1')).toBe(false)
        expect(canExpectReplyOnTask({}, 'u1')).toBe(false)
    })

    test('the follow-up marker is only read for its owner', () => {
        const task = { emailFollowUp: { id: 'f1', ownerId: 'u1' } }
        expect(getOwnFollowUpId(task, 'u1')).toBe('f1')
        expect(getOwnFollowUpId(task, 'u2')).toBe('')
    })

    test('actions go through the emailFollowUpSecondGen callable', async () => {
        mockRunCallable.mockResolvedValue({ ok: true })
        await updateEmailFollowUpDelay(5)
        await expectEmailReply('p1', 't1')
        await stopWaitingForEmailReply({ followUpId: 'f1' })
        expect(mockRunCallable.mock.calls.map(call => [call[0], call[1]])).toEqual([
            ['emailFollowUpSecondGen', { action: 'update_settings', delayBusinessDays: 5 }],
            ['emailFollowUpSecondGen', { action: 'expect_reply', projectId: 'p1', taskId: 't1' }],
            [
                'emailFollowUpSecondGen',
                { action: 'stop_waiting', followUpId: 'f1', projectId: undefined, taskId: undefined },
            ],
        ])
    })
})
