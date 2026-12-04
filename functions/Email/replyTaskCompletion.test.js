'use strict'

// UNIFIED_INBOX_PLAN.md §7: a reply task ends when the owner answers or archives the email.
const replyTaskCompletion = require('./replyTaskCompletion')
const { createEmailDatabase } = require('./__fixtures__/emailDatabase')

const { closeReplyTask, CLOSED_BY_SENT, CLOSED_BY_ARCHIVE } = replyTaskCompletion
const PATH = 'items/p/tasks/t1'
const DAY = 24 * 60 * 60 * 1000
const NOW = 1_800_000_000_000

const replyTask = (overrides = {}) => ({
    name: 'Reply to Lesya: Termin',
    userId: 'u',
    userIds: ['u'],
    done: false,
    inDone: false,
    dueDate: NOW - 1000,
    isPrivate: true,
    isPublicFor: ['u'],
    gmailData: { accountUserId: 'u', messageId: 'm1', threadId: 'thread' },
    messageData: { provider: 'gmail', kind: 'email', lastMessageAt: 500, needsReply: true },
    ...overrides,
})

let database
let completeSpy
const run = (args = {}) =>
    closeReplyTask({
        database,
        userId: 'u',
        userData: { displayName: 'Owner' },
        projectId: 'p',
        taskId: 't1',
        now: NOW,
        ...args,
    })

beforeEach(() => {
    database = createEmailDatabase({ [PATH]: replyTask() })
    completeSpy = jest.spyOn(replyTaskCompletion, 'completeTaskAsOwner').mockImplementation(async ({ task }) => {
        database.docs.set(PATH, { ...database.docs.get(PATH), done: true, inDone: true, completed: NOW })
        return task
    })
})

afterEach(() => completeSpy.mockRestore())

describe('the owner sent a reply', () => {
    test('the answer is no longer owed and the task is completed as the owner', async () => {
        await expect(run({ reason: CLOSED_BY_SENT, answeredAt: 600 })).resolves.toEqual({ action: 'completed' })
        const task = database.docs.get(PATH)
        expect(task.messageData).toMatchObject({
            needsReply: false,
            answeredAt: NOW,
            closedBy: 'sent',
            lastMessageAt: 500,
        })
        expect(task.done).toBe(true)
        expect(completeSpy).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'u', projectId: 'p', taskId: 't1', userData: { displayName: 'Owner' } })
        )
    })

    test('a replay changes nothing', async () => {
        await run({ reason: CLOSED_BY_SENT, answeredAt: 600 })
        await expect(run({ reason: CLOSED_BY_SENT, answeredAt: 600 })).resolves.toEqual({ action: 'no_reply_owed' })
        expect(completeSpy).toHaveBeenCalledTimes(1)
    })

    test('mail sent before the newest message of the conversation does not answer it', async () => {
        await expect(run({ reason: CLOSED_BY_SENT, answeredAt: 400 })).resolves.toEqual({ action: 'newer_message' })
        expect(database.docs.get(PATH).messageData.needsReply).toBe(true)
        expect(completeSpy).not.toHaveBeenCalled()
    })

    test.each([
        ['handed to someone else', { userId: 'other' }],
        ['in a workflow', { userIds: ['u', 'reviewer'] }],
        ['recurring', { recurrence: 'daily' }],
        [
            'delegated for review',
            { executionMode: 'workflow', taskMetadata: { delegation: { ownerId: 'u', requiresReview: true } } },
        ],
    ])('a task %s only stops owing the answer', async (_, overrides) => {
        database = createEmailDatabase({ [PATH]: replyTask(overrides) })
        await expect(run({ reason: CLOSED_BY_SENT, answeredAt: 600 })).resolves.toEqual({ action: 'reply_cleared' })
        expect(database.docs.get(PATH)).toMatchObject({ done: false, messageData: { needsReply: false } })
        expect(completeSpy).not.toHaveBeenCalled()
    })

    test.each([
        ['owes no answer', { messageData: { needsReply: false } }, 'no_reply_owed'],
        ['is done', { done: true, inDone: true }, 'already_done'],
        ['belongs to another mailbox', { gmailData: { accountUserId: 'someone' } }, 'not_mailbox_owner'],
    ])('a task that %s is left alone', async (_, overrides, action) => {
        const task = replyTask(overrides)
        database = createEmailDatabase({ [PATH]: task })
        await expect(run({ reason: CLOSED_BY_SENT, answeredAt: 600 })).resolves.toEqual({ action })
        expect(database.docs.get(PATH)).toEqual(task)
    })

    test('a missing task is reported, not created', async () => {
        database = createEmailDatabase({})
        await expect(run({ reason: CLOSED_BY_SENT })).resolves.toEqual({ action: 'task_missing' })
        expect(database.docs.has(PATH)).toBe(false)
    })

    test('a failed completion leaves an open task that no longer owes the answer', async () => {
        completeSpy.mockRejectedValueOnce(new Error('feed write failed'))
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        await expect(run({ reason: CLOSED_BY_SENT, answeredAt: 600 })).resolves.toEqual({ action: 'complete_failed' })
        expect(database.docs.get(PATH)).toMatchObject({ done: false, messageData: { needsReply: false } })
        console.warn.mockRestore()
    })
})

describe('the owner archived the email', () => {
    const todayEndsAt = NOW + 2 * 60 * 60 * 1000

    test('a task due today is completed', async () => {
        await expect(run({ reason: CLOSED_BY_ARCHIVE, todayEndsAt })).resolves.toEqual({ action: 'completed' })
        expect(database.docs.get(PATH).messageData).toMatchObject({ needsReply: false, closedBy: 'archived' })
    })

    test.each([
        ['a later day', NOW + 3 * DAY],
        ['Someday', Number.MAX_SAFE_INTEGER],
    ])('a task planned for %s stays as it is (AT-3164 archives on postpone)', async (_, dueDate) => {
        const task = replyTask({ dueDate })
        database = createEmailDatabase({ [PATH]: task })
        await expect(run({ reason: CLOSED_BY_ARCHIVE, todayEndsAt })).resolves.toEqual({ action: 'postponed' })
        expect(database.docs.get(PATH)).toEqual(task)
        expect(completeSpy).not.toHaveBeenCalled()
    })
})
