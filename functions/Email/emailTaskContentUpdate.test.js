'use strict'

const { buildEmailTaskUpdate, getEmailOwnerTodayEnd } = require('./emailTaskContentUpdate')

// Decided 2026-11-09 (UNIFIED_INBOX_PLAN.md): a later email reopens a done email task only when it
// asks something of the user. A plain "thanks" becomes a comment and the task stays done.
describe('buildEmailTaskUpdate reopening', () => {
    const now = 1_700_000_000_000
    const doneTask = {
        done: true,
        inDone: true,
        userId: 'user-1',
        gmailData: { messageId: 'm1', lastEmailReceivedAt: 100, taskContent: {} },
    }
    const gmailData = { messageId: 'm2', receivedAt: 200 }

    test('keeps a done task done when the email asks nothing', () => {
        const update = buildEmailTaskUpdate(doneTask, { reopen: false }, gmailData, 'assistant-1', now)
        expect(update.done).toBeUndefined()
        expect(update.inDone).toBeUndefined()
        expect(update.gmailData.lastEmailReceivedAt).toBe(200)
    })

    test('reopens when the email needs the user', () => {
        const update = buildEmailTaskUpdate(doneTask, { reopen: true }, gmailData, 'assistant-1', now)
        expect(update.done).toBe(false)
        expect(update.inDone).toBe(false)
        expect(update.currentReviewerId).toBe('user-1')
    })

    test('reopens as before when the caller sends no flag', () => {
        const update = buildEmailTaskUpdate(doneTask, {}, gmailData, 'assistant-1', now)
        expect(update.done).toBe(false)
    })
})

describe('buildEmailTaskUpdate on a reply task', () => {
    const now = 1_700_000_000_000
    const replyTask = {
        done: false,
        inDone: false,
        userId: 'user-1',
        gmailData: { messageId: 'm1', lastEmailReceivedAt: 100, taskContent: {} },
        messageData: { provider: 'gmail', needsReply: false, lastMessageAt: 100, senderName: 'Lena' },
    }

    test('moves lastMessageAt and turns needsReply back on', () => {
        const update = buildEmailTaskUpdate(
            replyTask,
            { reopen: true, needsReply: true },
            { messageId: 'm2', receivedAt: 300 },
            'assistant-1',
            now
        )
        expect(update.messageData).toEqual({ ...replyTask.messageData, lastMessageAt: 300, needsReply: true })
    })

    test('leaves needsReply alone for a message that asks nothing', () => {
        const update = buildEmailTaskUpdate(
            replyTask,
            { reopen: false, needsReply: false },
            { messageId: 'm2', receivedAt: 300 },
            'assistant-1',
            now
        )
        expect(update.messageData.needsReply).toBe(false)
        expect(update.messageData.lastMessageAt).toBe(300)
    })

    test('ignores an older email', () => {
        const update = buildEmailTaskUpdate(
            { ...replyTask, gmailData: { ...replyTask.gmailData, lastEmailReceivedAt: 500 } },
            { reopen: true, needsReply: true },
            { messageId: 'm0', receivedAt: 50 },
            'assistant-1',
            now
        )
        expect(update.messageData).toBeUndefined()
    })
})

// AT-3131: FE-2149 and FE-2150 were ordinary email tasks visible to the whole family project. A
// later email in their thread that asks the owner for an answer now makes them reply tasks (into
// Messages), and they keep the visibility they had: the upgrade never makes a task private.
describe('buildEmailTaskUpdate upgrading an ordinary email task to a reply task', () => {
    const now = 1_700_000_000_000
    const ordinaryTask = {
        done: false,
        inDone: false,
        userId: 'user-1',
        userIds: ['user-1'],
        isPrivate: false,
        isPublicFor: [0, 'user-1'],
        gmailData: {
            provider: 'google',
            gmailEmail: 'owner@example.com',
            messageId: 'm1',
            threadId: 'thread-1',
            webUrl: 'https://mail.google.com/mail/u/0/#all/m1',
            lastEmailReceivedAt: 100,
            taskContent: {},
        },
    }
    const laterEmail = {
        provider: 'google',
        accountUserId: 'user-1',
        gmailEmail: 'owner@example.com',
        messageId: 'm2',
        threadId: 'thread-1',
        webUrl: 'https://mail.google.com/mail/u/0/#all/m2',
        receivedAt: 300,
    }
    const replyPlan = {
        reopen: true,
        needsReply: true,
        replySender: { name: 'Lesya über Kleinanzeigen', email: 'NoReply@mail.kleinanzeigen.de' },
    }

    test('adds messageData so the task enters Messages', () => {
        const update = buildEmailTaskUpdate(ordinaryTask, replyPlan, laterEmail, 'assistant-1', now)
        expect(update.messageData).toEqual({
            provider: 'gmail',
            kind: 'email',
            connectionKey: 'owner@example.com',
            conversationKey: 'thread-1',
            senderName: 'Lesya über Kleinanzeigen',
            senderEmail: 'noreply@mail.kleinanzeigen.de',
            lastMessageAt: 300,
            needsReply: true,
            webUrl: 'https://mail.google.com/mail/u/0/#all/m2',
        })
    })

    test.each([
        ['visible to the project', { isPrivate: false, isPublicFor: [0, 'user-1'] }],
        ['private', { isPrivate: true, isPublicFor: ['user-1'] }],
        ['without visibility fields', {}],
    ])('keeps the visibility of a task that is %s', (_, visibility) => {
        const { isPrivate, isPublicFor, ...withoutVisibility } = ordinaryTask
        const task = { ...withoutVisibility, ...visibility }
        const update = buildEmailTaskUpdate(task, replyPlan, laterEmail, 'assistant-1', now)
        expect(update.messageData?.needsReply).toBe(true)
        expect(update).not.toHaveProperty('isPrivate')
        expect(update).not.toHaveProperty('isPublicFor')
        expect({ ...task, ...update }).toMatchObject(visibility)
    })

    test('adds nothing when the later email asks nothing', () => {
        const update = buildEmailTaskUpdate(
            ordinaryTask,
            { reopen: false, needsReply: false },
            laterEmail,
            'assistant-1',
            now
        )
        expect(update).not.toHaveProperty('messageData')
    })

    test('adds nothing for an email older than the task’s last one', () => {
        const update = buildEmailTaskUpdate(
            ordinaryTask,
            replyPlan,
            { ...laterEmail, messageId: 'm0', receivedAt: 50 },
            'assistant-1',
            now
        )
        expect(update).not.toHaveProperty('messageData')
    })

    test('adds nothing to a task that belongs to someone other than the mailbox owner', () => {
        const update = buildEmailTaskUpdate(
            { ...ordinaryTask, userId: 'colleague', userIds: ['colleague'] },
            replyPlan,
            laterEmail,
            'assistant-1',
            now
        )
        expect(update).not.toHaveProperty('messageData')
    })

    test('adds nothing when the caller names no mailbox owner', () => {
        const { accountUserId, ...withoutOwner } = laterEmail
        const update = buildEmailTaskUpdate(ordinaryTask, replyPlan, withoutOwner, 'assistant-1', now)
        expect(update).not.toHaveProperty('messageData')
    })
})

// AT-3194, decided with Karsten 2026-12-01. The Kita task was open but postponed by hand to Saturday 5.12.;
// the Kita's new proposal on Tuesday became a comment and the task stayed on Saturday.
describe('buildEmailTaskUpdate brings a task planned for later back to today', () => {
    // Tue 1 Dec 2026, 19:00 in Berlin; the day ends at 23:59:59.999 Berlin time.
    const now = Date.UTC(2026, 11, 1, 18, 0)
    const todayEndsAt = Date.UTC(2026, 11, 1, 22, 59, 59, 999)
    const saturday = Date.UTC(2026, 11, 5, 7, 22, 49, 800)
    const automaticDate = Date.UTC(2026, 9, 21, 16, 15)
    const postponedTask = {
        done: false,
        inDone: false,
        userId: 'user-1',
        dueDate: saturday,
        sortIndex: 5,
        priority: 'none',
        gmailData: {
            messageId: 'm1',
            lastEmailReceivedAt: 100,
            taskContent: { name: 'Kita', dueDate: automaticDate, priority: 'none' },
        },
    }
    const laterEmail = { messageId: 'm2', receivedAt: 200, accountUserId: 'user-1' }
    const plan = { reopen: true, todayEndsAt, expected: { dueDate: saturday } }

    test('an open task the owner postponed to a later day comes back to today', () => {
        const update = buildEmailTaskUpdate(postponedTask, plan, laterEmail, 'assistant-1', now)
        expect(update).toMatchObject({ dueDate: now, sortIndex: now })
        expect(update).not.toHaveProperty('done')
        // The owner's own date was never the automation's, so the baseline stays as it was.
        expect(update.gmailData.taskContent.dueDate).toBe(automaticDate)
    })

    test('a task on Someday comes back too', () => {
        const task = { ...postponedTask, dueDate: Number.MAX_SAFE_INTEGER }
        const update = buildEmailTaskUpdate(task, plan, laterEmail, 'assistant-1', now)
        expect(update.dueDate).toBe(now)
    })

    test.each([
        ['due later today', todayEndsAt - 60 * 60 * 1000],
        ['due at the very end of today', todayEndsAt],
        ['overdue', Date.UTC(2026, 10, 28, 8, 0)],
    ])('a task %s keeps its date and time', (_, dueDate) => {
        const update = buildEmailTaskUpdate({ ...postponedTask, dueDate }, plan, laterEmail, 'assistant-1', now)
        expect(update).not.toHaveProperty('dueDate')
        expect(update).not.toHaveProperty('sortIndex')
    })

    test('an email that asks nothing leaves it on the day the owner chose', () => {
        const update = buildEmailTaskUpdate(postponedTask, { ...plan, reopen: false }, laterEmail, 'assistant-1', now)
        expect(update).not.toHaveProperty('dueDate')
    })

    test('an email older than the task’s last one moves nothing', () => {
        const update = buildEmailTaskUpdate(
            postponedTask,
            plan,
            { ...laterEmail, messageId: 'm0', receivedAt: 50 },
            'assistant-1',
            now
        )
        expect(update).not.toHaveProperty('dueDate')
    })

    test('a task that belongs to someone other than the mailbox owner stays where it is', () => {
        const update = buildEmailTaskUpdate(
            { ...postponedTask, userId: 'colleague' },
            plan,
            laterEmail,
            'assistant-1',
            now
        )
        expect(update).not.toHaveProperty('dueDate')
    })

    test('a caller that sends no day end moves nothing', () => {
        const { todayEndsAt: omitted, ...withoutDayEnd } = plan
        const update = buildEmailTaskUpdate(postponedTask, withoutDayEnd, laterEmail, 'assistant-1', now)
        expect(update).not.toHaveProperty('dueDate')
    })

    test('a day end computed before midnight never moves a task to a later time', () => {
        // The summary ran at 23:59, the transaction after midnight: the task is due at 00:30,
        // after the stale day end, but before "now". Moving it to now would postpone it.
        const afterMidnight = todayEndsAt + 60 * 60 * 1000
        const update = buildEmailTaskUpdate(
            { ...postponedTask, dueDate: todayEndsAt + 30 * 60 * 1000 },
            plan,
            laterEmail,
            'assistant-1',
            afterMidnight
        )
        expect(update).not.toHaveProperty('dueDate')
    })

    test('a deadline the email itself names wins over today', () => {
        const nextWeek = Date.UTC(2026, 11, 10, 9, 0)
        const task = {
            ...postponedTask,
            gmailData: { ...postponedTask.gmailData, taskContent: { dueDate: saturday } },
        }
        const update = buildEmailTaskUpdate(task, { ...plan, dueDate: nextWeek }, laterEmail, 'assistant-1', now)
        expect(update.dueDate).toBe(nextWeek)
        expect(update).not.toHaveProperty('sortIndex')
    })

    test('a date the automation set stays the automation’s, so a later email may still name a deadline', () => {
        const task = {
            ...postponedTask,
            gmailData: { ...postponedTask.gmailData, taskContent: { dueDate: saturday } },
        }
        const update = buildEmailTaskUpdate(task, plan, laterEmail, 'assistant-1', now)
        expect(update.dueDate).toBe(now)
        expect(update.gmailData.taskContent.dueDate).toBe(now)
    })

    test('a done task planned for later is reopened and put on today', () => {
        const task = { ...postponedTask, done: true, inDone: true, completed: 123 }
        const update = buildEmailTaskUpdate(task, plan, laterEmail, 'assistant-1', now)
        expect(update).toMatchObject({ done: false, inDone: false, dueDate: now })
    })
})

describe('getEmailOwnerTodayEnd', () => {
    const now = Date.UTC(2026, 11, 1, 17, 47)

    test('ends the day in the owner’s timezone', () => {
        expect(getEmailOwnerTodayEnd({ timezone: 'Europe/Berlin' }, now)).toBe(Date.UTC(2026, 11, 1, 22, 59, 59, 999))
    })

    test('uses UTC when the owner has no timezone', () => {
        expect(getEmailOwnerTodayEnd({}, now)).toBe(Date.UTC(2026, 11, 1, 23, 59, 59, 999))
        expect(getEmailOwnerTodayEnd(null, now)).toBe(Date.UTC(2026, 11, 1, 23, 59, 59, 999))
    })
})
