'use strict'

jest.mock('firebase-admin', () => ({ firestore: jest.fn() }))

const followUps = require('./sentEmailFollowUps')
const { executeEmailFollowUpAction } = require('./emailFollowUpService')
const {
    CONNECTION,
    DUE_AT,
    MAILBOX,
    OTHER,
    PROJECT,
    SENT_AT,
    THREAD,
    USER,
    berlin,
    createHarness,
    sentMessage,
    userData,
} = require('../../Tests/sentEmailFollowUpHarness')

function serviceHarness(options = {}) {
    const h = createHarness(options)
    let storedUser = { ...userData }
    h.deps.loadUserData = async () => ({ ...storedUser, ...(h.db.docs.get(`users/${USER}`) || {}) })
    const serviceDeps = {
        ...h.deps,
        processFollowUp: args => followUps.processFollowUp({ deps: h.deps, ...args }),
        registerFollowUp: args => followUps.registerSentEmailFollowUp({ db: h.db, ...args }),
        listEmailConnections: () => [
            { connectionId: CONNECTION, provider: 'google', emailAddress: MAILBOX, defaultProjectId: PROJECT },
        ],
        isProjectMember: async (projectId, userId) => projectId === PROJECT && userId === USER,
    }
    const call = data => executeEmailFollowUpAction({ actorUserId: USER, data, deps: serviceDeps })
    return {
        ...h,
        serviceDeps,
        call,
        setStoredUser: value => {
            storedUser = value
        },
    }
}

beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

describe('AT-3193 follow-up delay setting', () => {
    test('defaults to 3 business days', async () => {
        const h = serviceHarness()
        await expect(h.call({ action: 'get_settings' })).resolves.toEqual({
            delayBusinessDays: 3,
            default: 3,
            min: 1,
            max: 20,
        })
    })

    test.each([0, 21, -1, 2.5, '2.5', 'abc', '', null, undefined, { days: 3 }])(
        'rejects %p without writing anything',
        async value => {
            const h = serviceHarness()
            await expect(h.call({ action: 'update_settings', delayBusinessDays: value })).rejects.toMatchObject({
                code: 'invalid-argument',
            })
            expect(h.db.docs.has(`users/${USER}`)).toBe(false)
        }
    )

    test('persists a valid delay on the user', async () => {
        const h = serviceHarness()
        const result = await h.call({ action: 'update_settings', delayBusinessDays: '5' })
        expect(result).toEqual(expect.objectContaining({ delayBusinessDays: 5, recomputed: 0 }))
        expect(h.db.docs.get(`users/${USER}`).emailFollowUpSettings.delayBusinessDays).toBe(5)
        await expect(h.call({ action: 'get_settings' })).resolves.toEqual(
            expect.objectContaining({ delayBusinessDays: 5 })
        )
    })

    test('already pending follow-ups: waiting ones are re-planned from their send date, the rest is kept', async () => {
        const h = serviceHarness()
        // 1. Waiting, with its reminder task (created on the first tick).
        await h.register()
        await h.process()
        expect(h.taskOf().dueDate).toBe(DUE_AT)
        // 2. Waiting with a date the user set for that thread.
        await h.db.doc(`users/${USER}/emailFollowUps/manual`).set({
            status: 'waiting',
            gmailEmail: MAILBOX,
            sentAt: SENT_AT,
            dueAt: DUE_AT,
            manualDueAt: berlin('2026-12-15 00:00'),
            nextCheckAt: berlin('2026-12-15 00:00'),
        })
        // 3. Already in Today.
        await h.db.doc(`users/${USER}/emailFollowUps/surfaced`).set({
            status: 'surfaced',
            gmailEmail: MAILBOX,
            sentAt: SENT_AT,
            dueAt: DUE_AT,
            nextCheckAt: DUE_AT + 1,
        })

        const result = await h.call({ action: 'update_settings', delayBusinessDays: 5 })

        expect(result).toEqual(expect.objectContaining({ delayBusinessDays: 5, recomputed: 1, keptManual: 1 }))
        const newDue = berlin('2026-12-07 00:00') // Mon 30.11. + 5 business days
        expect(h.read()).toEqual(expect.objectContaining({ dueAt: newDue, delayBusinessDays: 5, appliedDueAt: newDue }))
        // The reminder task moved with it, right away.
        expect(h.taskOf().dueDate).toBe(newDue)
        expect(h.db.docs.get(`users/${USER}/emailFollowUps/manual`).manualDueAt).toBe(berlin('2026-12-15 00:00'))
        expect(h.db.docs.get(`users/${USER}/emailFollowUps/surfaced`)).toEqual(
            expect.objectContaining({ status: 'surfaced', dueAt: DUE_AT })
        )
    })

    test('a shorter delay that is already past checks the thread right away instead of waiting', async () => {
        const h = serviceHarness()
        await h.register()
        await h.process()
        h.setNow(berlin('2026-12-02 12:00')) // Wednesday: 1 business day after Monday is already over
        await h.call({ action: 'update_settings', delayBusinessDays: 1 })
        expect(h.read().dueAt).toBe(berlin('2026-12-01 00:00'))
        expect(h.deps.fetchThread).toHaveBeenCalledTimes(1)
        expect(h.read().status).toBe('surfaced')
    })

    test('a follow-up whose task date the user changed is not moved', async () => {
        const h = serviceHarness()
        await h.register()
        await h.process()
        const record = h.read().task
        const userDate = berlin('2026-12-11 00:00')
        await h.db.doc(h.taskPath(record.projectId, record.taskId)).update({ dueDate: userDate })
        await h.call({ action: 'update_settings', delayBusinessDays: 2 })
        expect(h.taskOf().dueDate).toBe(userDate)
        expect(h.read().manualDueAt).toBe(userDate)
    })
})

describe('AT-3193 manual overrides', () => {
    const ownTask = (extra = {}) => ({
        [`items/${PROJECT}/tasks/email-task`]: {
            name: 'Contract with Anna',
            userId: USER,
            isPublicFor: [USER],
            done: false,
            dueDate: berlin('2026-12-20 00:00'),
            gmailData: {
                provider: 'google',
                gmailEmail: MAILBOX,
                accountUserId: USER,
                threadId: THREAD,
                messageId: 'in-0',
            },
            ...extra,
        },
    })

    test('Expect reply makes the email task wait for a reply to the newest sent email', async () => {
        const later = sentMessage('sent-2', SENT_AT + 3600 * 1000)
        const h = serviceHarness({ initialDocs: ownTask(), thread: [sentMessage(), later] })
        const result = await h.call({ action: 'expect_reply', projectId: PROJECT, taskId: 'email-task' })
        expect(result).toEqual(expect.objectContaining({ status: 'waiting', taskId: 'email-task', dueAt: DUE_AT }))
        expect(h.read()).toEqual(expect.objectContaining({ messageId: 'sent-2', source: 'manual', outstandingAsk: '' }))
        expect(h.taskOf()).toEqual(
            expect.objectContaining({ dueDate: DUE_AT, emailFollowUp: expect.objectContaining({ ownerId: USER }) })
        )
        // Pressing it again does not create anything new.
        await h.call({ action: 'expect_reply', projectId: PROJECT, taskId: 'email-task' })
        expect(h.deps.createTask).not.toHaveBeenCalled()
    })

    test('Expect reply after Stop waiting starts again', async () => {
        const h = serviceHarness({ initialDocs: ownTask() })
        await h.call({ action: 'expect_reply', projectId: PROJECT, taskId: 'email-task' })
        await h.call({ action: 'stop_waiting', projectId: PROJECT, taskId: 'email-task' })
        expect(h.read().status).toBe('stopped')
        await h.call({ action: 'expect_reply', projectId: PROJECT, taskId: 'email-task' })
        expect(h.read().status).toBe('waiting')
    })

    test('Stop waiting on a reused task keeps the task open and restores its date', async () => {
        const h = serviceHarness({ initialDocs: ownTask() })
        await h.call({ action: 'expect_reply', projectId: PROJECT, taskId: 'email-task' })
        const result = await h.call({ action: 'stop_waiting', followUpId: h.followUpId })
        expect(result).toEqual(expect.objectContaining({ status: 'stopped', taskAction: 'restored_due_date' }))
        expect(h.taskOf()).toEqual(expect.objectContaining({ done: false, dueDate: berlin('2026-12-20 00:00') }))
        expect(h.taskOf().emailFollowUp).toBeUndefined()
    })

    test('Stop waiting on a task created only for the follow-up completes it', async () => {
        const h = serviceHarness()
        await h.register()
        await h.process()
        const result = await h.call({ action: 'stop_waiting', followUpId: h.followUpId })
        expect(result.taskAction).toBe('completed')
        expect(h.taskOf().done).toBe(true)
        expect(h.read().nextCheckAt).toBeNull()
    })

    test('an email task from another mailbox or project is refused', async () => {
        const foreign = serviceHarness({
            initialDocs: ownTask({
                gmailData: { provider: 'google', gmailEmail: 'x@y.com', accountUserId: OTHER, threadId: THREAD },
            }),
        })
        await expect(
            foreign.call({ action: 'expect_reply', projectId: PROJECT, taskId: 'email-task' })
        ).rejects.toMatchObject({ code: 'permission-denied' })

        const unconnected = serviceHarness({
            initialDocs: ownTask({
                gmailData: { provider: 'google', gmailEmail: 'old@y.com', accountUserId: USER, threadId: THREAD },
            }),
        })
        await expect(
            unconnected.call({ action: 'expect_reply', projectId: PROJECT, taskId: 'email-task' })
        ).rejects.toMatchObject({ code: 'permission-denied' })

        const notMember = serviceHarness({ initialDocs: ownTask() })
        await expect(
            notMember.call({ action: 'expect_reply', projectId: 'project-b', taskId: 'email-task' })
        ).rejects.toMatchObject({ code: 'permission-denied' })

        const privateToOther = serviceHarness({ initialDocs: ownTask({ isPublicFor: [OTHER] }) })
        await expect(
            privateToOther.call({ action: 'expect_reply', projectId: PROJECT, taskId: 'email-task' })
        ).rejects.toMatchObject({ code: 'permission-denied' })
    })

    test('a thread without a sent email cannot wait for a reply; Gmail errors are reported, not guessed', async () => {
        const h = serviceHarness({ initialDocs: ownTask(), thread: [] })
        await expect(
            h.call({ action: 'expect_reply', projectId: PROJECT, taskId: 'email-task' })
        ).rejects.toMatchObject({
            code: 'failed-precondition',
        })
        h.state.fetchError = new Error('Backend Error')
        await expect(
            h.call({ action: 'expect_reply', projectId: PROJECT, taskId: 'email-task' })
        ).rejects.toMatchObject({
            code: 'unavailable',
        })
        expect(h.read()).toBeUndefined()
    })

    test('stop_waiting only touches the caller’s own follow-ups', async () => {
        const h = serviceHarness()
        await expect(h.call({ action: 'stop_waiting', followUpId: '../other/doc' })).rejects.toMatchObject({
            code: 'not-found',
        })
        await expect(h.call({ action: 'stop_waiting', followUpId: 'unknown' })).rejects.toMatchObject({
            code: 'not-found',
        })
        await expect(
            executeEmailFollowUpAction({ actorUserId: '', data: { action: 'get_settings' } })
        ).rejects.toMatchObject({
            code: 'permission-denied',
        })
        await expect(h.call({ action: 'delete_everything' })).rejects.toMatchObject({ code: 'invalid-argument' })
    })
})
