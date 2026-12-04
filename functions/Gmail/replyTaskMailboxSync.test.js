'use strict'

// UNIFIED_INBOX_PLAN.md §7: archiving a reply task's email in Gmail completes the task; reading it
// does not.
const mockDelete = Symbol('delete')
jest.mock('firebase-admin', () => ({ firestore: jest.fn() }))
jest.mock('firebase-admin/firestore', () => ({
    Timestamp: { now: () => 'now' },
    FieldValue: { delete: () => mockDelete },
}))
const mockAudit = new Map()
jest.mock('./gmailLabelingConfig', () => ({
    getGmailLabelingStateRef: () => ({
        collection: () => {
            const query = { filters: [], max: Infinity }
            const api = {
                where: (field, op, value) => {
                    query.filters.push([field, value])
                    return api
                },
                orderBy: () => api,
                limit: count => {
                    query.max = count
                    return api
                },
                get: async () => {
                    const docs = [...mockAudit.entries()]
                        .filter(([, data]) => query.filters.every(([field, value]) => data[field] <= value))
                        .sort(([, a], [, b]) => a.replyTaskNextCheckAt - b.replyTaskNextCheckAt)
                        .slice(0, query.max)
                        .map(([id, data]) => ({
                            id,
                            data: () => data,
                            ref: {
                                set: async patch => {
                                    const next = { ...mockAudit.get(id), ...patch }
                                    Object.keys(next).forEach(key => next[key] === mockDelete && delete next[key])
                                    mockAudit.set(id, next)
                                },
                            },
                        }))
                    return { empty: docs.length === 0, docs }
                },
            }
            return api
        },
    }),
}))

const replyTaskCompletion = require('../Email/replyTaskCompletion')
const { createEmailDatabase } = require('../Email/__fixtures__/emailDatabase')
const {
    RECHECK_MS,
    RETRY_MS,
    buildReplyTaskAuditPatch,
    reconcileReplyTasksWithMailbox,
} = require('./replyTaskMailboxSync')

const NOW = Date.UTC(2026, 11, 4, 9, 0, 0)
const DAY = 24 * 60 * 60 * 1000
const TASK = 'items/p/tasks/t1'

const replyTask = (overrides = {}) => ({
    userId: 'u',
    userIds: ['u'],
    done: false,
    inDone: false,
    dueDate: NOW - 1000,
    gmailData: { accountUserId: 'u', messageId: 'm1', threadId: 'thread' },
    messageData: { kind: 'email', lastMessageAt: 500, needsReply: true },
    ...overrides,
})

let database
let mailbox
let gmail
let complete

const states = { inbox: ['INBOX', 'UNREAD'], read: ['INBOX'], archived: [], archivedUnread: ['UNREAD'] }
const run = () => reconcileReplyTasksWithMailbox({ gmail, userId: 'u', connectionKey: 'c', database, now: NOW })
const stamp = (id, data = {}) =>
    mockAudit.set(id, {
        gmailMessageId: id,
        replyTasks: [{ projectId: 'p', taskId: 't1' }],
        replyTaskNextCheckAt: NOW - 1,
        processedAt: NOW - DAY,
        ...data,
    })

beforeEach(() => {
    mockAudit.clear()
    database = createEmailDatabase({ [TASK]: replyTask(), 'users/u': { timezone: 'Europe/Berlin' } })
    mailbox = { m1: states.inbox }
    gmail = {
        users: {
            messages: {
                get: jest.fn(async ({ id }) => {
                    if (mailbox[id] === 'gone') {
                        const error = new Error('Requested entity was not found.')
                        error.code = 404
                        throw error
                    }
                    if (mailbox[id] === 'error') throw new Error('backend error')
                    return { data: { labelIds: mailbox[id] } }
                }),
            },
        },
    }
    complete = jest.spyOn(replyTaskCompletion, 'completeTaskAsOwner').mockImplementation(async () => {
        database.docs.set(TASK, { ...database.docs.get(TASK), done: true, inDone: true })
    })
    jest.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
    complete.mockRestore()
    console.warn.mockRestore()
})

describe('buildReplyTaskAuditPatch', () => {
    test('maps the continued or created tasks of an email that needs a reply', () => {
        expect(
            buildReplyTaskAuditPatch(
                [
                    { continuedTask: { taskId: 't1', projectId: 'p' } },
                    {
                        createdTaskResults: [
                            { taskId: 't2', projectId: 'p' },
                            { taskId: 't1', projectId: 'p' },
                        ],
                    },
                ],
                { needsReply: true, now: NOW }
            )
        ).toEqual({
            replyTasks: [
                { projectId: 'p', taskId: 't1' },
                { projectId: 'p', taskId: 't2' },
            ],
            replyTaskNextCheckAt: NOW + RECHECK_MS,
        })
    })

    test('stamps nothing for an email that needs no reply, sent mail, an ambiguous thread or no task', () => {
        const continued = { continuedTask: { taskId: 't1', projectId: 'p' } }
        expect(buildReplyTaskAuditPatch([continued], { needsReply: false })).toEqual({})
        expect(
            buildReplyTaskAuditPatch([{ continuedTask: { taskId: 't1', projectId: 'p', sentByOwner: true } }], {
                needsReply: true,
            })
        ).toEqual({})
        expect(buildReplyTaskAuditPatch([{ continuedTask: { ambiguous: true } }], { needsReply: true })).toEqual({})
        expect(
            buildReplyTaskAuditPatch([{ createdTaskResults: [{ taskId: 'a/b', projectId: 'p' }] }], {
                needsReply: true,
            })
        ).toEqual({})
    })
})

describe('reconcileReplyTasksWithMailbox', () => {
    test('archiving the email completes the reply task and retires the check', async () => {
        stamp('m1')
        mailbox.m1 = states.archivedUnread
        const summary = await run()
        expect(summary).toMatchObject({ candidates: 1, completed: 1, retired: 1 })
        expect(database.docs.get(TASK)).toMatchObject({
            done: true,
            messageData: { needsReply: false, closedBy: 'archived' },
        })
        expect(mockAudit.get('m1')).toMatchObject({ replyTaskResolution: 'mailbox_archived' })
        expect(mockAudit.get('m1').replyTaskNextCheckAt).toBeUndefined()
    })

    test('deleting the email completes it too', async () => {
        stamp('m1')
        mailbox.m1 = 'gone'
        await run()
        expect(database.docs.get(TASK).done).toBe(true)
    })

    test('reading it alone does not, and the email is checked again later', async () => {
        stamp('m1')
        mailbox.m1 = states.read
        const summary = await run()
        expect(summary).toMatchObject({ stillInInbox: 1, completed: 0 })
        expect(database.docs.get(TASK).done).toBe(false)
        expect(mockAudit.get('m1').replyTaskNextCheckAt).toBe(NOW + RECHECK_MS)
        expect(complete).not.toHaveBeenCalled()
    })

    test('a newer email back in the inbox keeps the task open', async () => {
        database.docs.set(TASK, replyTask({ gmailData: { accountUserId: 'u', latestMessage: { messageId: 'm2' } } }))
        stamp('m1')
        mailbox = { m1: states.archived, m2: states.inbox }
        await run()
        expect(database.docs.get(TASK).done).toBe(false)
        mailbox.m2 = states.archived
        mockAudit.get('m1').replyTaskNextCheckAt = NOW - 1
        await run()
        expect(database.docs.get(TASK).done).toBe(true)
    })

    test('an email the labeling sync archived itself never completes anything', async () => {
        stamp('m1', { archived: true })
        mailbox.m1 = states.archived
        await run()
        expect(database.docs.get(TASK).done).toBe(false)
        expect(mockAudit.get('m1')).toMatchObject({ replyTaskResolution: 'archived_by_labeling' })
        expect(gmail.users.messages.get).not.toHaveBeenCalled()
    })

    test('a task planned for a later day stays planned (AT-3164 archives on postpone)', async () => {
        const planned = replyTask({ dueDate: NOW + 3 * DAY })
        database.docs.set(TASK, planned)
        stamp('m1')
        mailbox.m1 = states.archived
        await run()
        expect(database.docs.get(TASK)).toEqual(planned)
        expect(mockAudit.get('m1')).toMatchObject({ replyTaskResolution: 'postponed' })
    })

    test('a task that is done or owes no answer is retired without asking Gmail', async () => {
        database.docs.set(TASK, replyTask({ messageData: { needsReply: false } }))
        stamp('m1')
        await run()
        expect(mockAudit.get('m1')).toMatchObject({ replyTaskResolution: 'task_closed' })
        expect(gmail.users.messages.get).not.toHaveBeenCalled()
    })

    test('an unreadable state is retried soon and completes nothing', async () => {
        stamp('m1')
        mailbox.m1 = 'error'
        const summary = await run()
        expect(summary.unknown).toBe(1)
        expect(mockAudit.get('m1').replyTaskNextCheckAt).toBe(NOW + RETRY_MS)
        expect(database.docs.get(TASK).done).toBe(false)
    })

    test('a check not yet due and an old one are left alone or retired', async () => {
        stamp('m1', { replyTaskNextCheckAt: NOW + 1000 })
        stamp('old', { processedAt: NOW - 40 * DAY })
        await run()
        expect(mockAudit.get('m1').replyTaskNextCheckAt).toBe(NOW + 1000)
        expect(mockAudit.get('old')).toMatchObject({ replyTaskResolution: 'expired' })
        expect(gmail.users.messages.get).not.toHaveBeenCalled()
    })

    test('builds no Gmail client when nothing is due', async () => {
        const getGmail = jest.fn()
        await reconcileReplyTasksWithMailbox({ getGmail, userId: 'u', connectionKey: 'c', database, now: NOW })
        expect(getGmail).not.toHaveBeenCalled()
    })
})
