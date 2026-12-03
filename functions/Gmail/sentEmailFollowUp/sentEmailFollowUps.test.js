'use strict'

jest.mock('firebase-admin', () => ({ firestore: jest.fn() }))

const followUps = require('./sentEmailFollowUps')
const {
    DUE_AT,
    MAILBOX,
    OTHER,
    PROJECT,
    SENT,
    SENT_AT,
    THREAD,
    USER,
    berlin,
    createHarness,
    gmailMessage,
    sentMessage,
    userData,
} = require('../../Tests/sentEmailFollowUpHarness')

beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

describe('AT-3193 registration', () => {
    test('a sent email that asks for a reply waits privately until 3 business days later', async () => {
        const h = createHarness()
        const result = await h.register()
        expect(result).toEqual(expect.objectContaining({ status: 'created', dueAt: DUE_AT }))
        expect(h.read()).toEqual(
            expect.objectContaining({
                status: 'waiting',
                dueAt: DUE_AT,
                delayBusinessDays: 3,
                sentAt: SENT_AT,
                outstandingAsk: 'Confirm the start date',
                recipients: [{ name: 'Anna Smith', email: 'anna@client.com' }],
                task: null,
            })
        )
        expect(h.read().webUrl).toContain(SENT)
    })

    test('uses the custom delay of the user', async () => {
        const h = createHarness()
        await h.register({ userData: { ...userData, emailFollowUpSettings: { delayBusinessDays: 5 } } })
        expect(h.read().dueAt).toBe(berlin('2026-12-07 00:00'))
        expect(h.read().delayBusinessDays).toBe(5)
    })

    test('a retried registration of the same email changes nothing', async () => {
        const h = createHarness()
        await h.register()
        const before = JSON.stringify(h.read())
        expect((await h.register()).status).toBe('duplicate')
        expect(JSON.stringify(h.read())).toBe(before)
    })

    test('an older sent email processed late never replaces the newer one', async () => {
        const h = createHarness()
        await h.register()
        const result = await h.register({
            normalizedMessage: {
                messageId: 'sent-0',
                threadId: THREAD,
                internalDate: SENT_AT - 1000,
                subject: 'x',
                to: '',
            },
        })
        expect(result.status).toBe('older_message')
        expect(h.read().messageId).toBe(SENT)
    })

    test('an email without a thread is not tracked', async () => {
        const h = createHarness()
        const result = await h.register({ normalizedMessage: { messageId: SENT, threadId: '', internalDate: SENT_AT } })
        expect(result.status).toBe('skipped')
    })
})

describe('AT-3193 the email task is the reminder', () => {
    test('creates one private task in the project with recipient, ask and email link; not in Today yet', async () => {
        const h = createHarness()
        await h.register()
        await h.process()
        const task = h.taskOf()
        expect(task.name).toBe('Follow up with Anna Smith: Confirm the start date')
        expect(task.description).toContain('Email: https://mail.google.com/')
        expect(task.isPublicFor).toEqual([USER])
        expect(task.dueDate).toBe(DUE_AT)
        expect(task.gmailData).toEqual(
            expect.objectContaining({
                sentEmailFollowUp: true,
                threadId: THREAD,
                messageId: SENT,
                archiveOnComplete: false,
            })
        )
        expect(task.emailFollowUp).toEqual({ id: h.followUpId, ownerId: USER, status: 'waiting' })
        expect(h.read()).toEqual(
            expect.objectContaining({
                status: 'waiting',
                task: expect.objectContaining({ projectId: PROJECT, mode: 'created' }),
                nextCheckAt: DUE_AT,
            })
        )
        // Nothing asked Gmail before the due date.
        expect(h.deps.fetchThread).not.toHaveBeenCalled()
    })

    test('reuses the open thread task of the user and moves a later reminder to the follow-up date', async () => {
        const later = berlin('2026-12-20 00:00')
        const h = createHarness({
            initialDocs: {
                [`items/${PROJECT}/tasks/thread-task`]: {
                    name: 'Contract with Anna',
                    userId: USER,
                    isPublicFor: [USER],
                    done: false,
                    dueDate: later,
                    gmailData: { threadId: THREAD, messageId: 'in-0' },
                },
            },
        })
        await h.register()
        await h.process()
        expect(h.deps.createTask).not.toHaveBeenCalled()
        expect(h.read().task).toEqual({
            projectId: PROJECT,
            taskId: 'thread-task',
            mode: 'reused',
            previousDueDate: later,
        })
        expect(h.taskOf().dueDate).toBe(DUE_AT)
        expect(h.taskOf().name).toBe('Contract with Anna')
    })

    test('never postpones a thread task that is already due earlier', async () => {
        const earlier = berlin('2026-11-30 00:00')
        const h = createHarness({
            initialDocs: {
                [`items/${PROJECT}/tasks/thread-task`]: {
                    userId: USER,
                    isPublicFor: [USER],
                    done: false,
                    dueDate: earlier,
                    gmailData: { threadId: THREAD },
                },
            },
        })
        await h.register()
        await h.process()
        expect(h.taskOf().dueDate).toBe(earlier)
        expect(h.read().appliedDueAt).toBeNull()
    })

    test('reopens a done thread task as the reminder', async () => {
        const h = createHarness({
            initialDocs: {
                [`items/${PROJECT}/tasks/thread-task`]: {
                    userId: USER,
                    isPublicFor: [USER],
                    done: true,
                    inDone: true,
                    dueDate: berlin('2026-11-01 00:00'),
                    gmailData: { threadId: THREAD },
                },
            },
        })
        await h.register()
        await h.process()
        expect(h.deps.reopenTask).toHaveBeenCalledTimes(1)
        expect(h.read().task.mode).toBe('reopened')
        expect(h.taskOf()).toEqual(expect.objectContaining({ done: false, dueDate: DUE_AT }))
    })

    test('a thread task assigned to someone else is left alone: a separate private task without the thread', async () => {
        const h = createHarness({
            initialDocs: {
                [`items/${PROJECT}/tasks/their-task`]: {
                    userId: OTHER,
                    isPublicFor: [0],
                    done: false,
                    dueDate: berlin('2026-12-20 00:00'),
                    gmailData: { threadId: THREAD },
                },
            },
        })
        await h.register()
        await h.process()
        expect(h.db.docs.get(`items/${PROJECT}/tasks/their-task`).dueDate).toBe(berlin('2026-12-20 00:00'))
        const task = h.taskOf()
        expect(h.read().task.taskId).toBe(followUps.getFollowUpTaskId(h.followUpId))
        expect(task.gmailData.threadId).toBeUndefined()
        expect(task.isPublicFor).toEqual([USER])
    })
})

describe('AT-3193 when due: recheck Gmail', () => {
    async function dueHarness(options) {
        const h = createHarness(options)
        await h.register()
        await h.process()
        h.setNow(DUE_AT + 2 * 60 * 1000)
        return h
    }
    const reply = (id, { from = 'Anna Smith <anna@client.com>', at = berlin('2026-12-01 09:00'), ...rest } = {}) =>
        gmailMessage({ id, from, at, body: 'Hello', ...rest })

    test('no reply: surfaces exactly one follow-up comment with recipient, ask and link', async () => {
        const h = await dueHarness()
        await h.process()
        expect(h.read().status).toBe('surfaced')
        expect(h.comments()).toHaveLength(1)
        const text = h.db.docs.get(h.comments()[0]).text
        expect(text).toContain('Anna Smith')
        expect(text).toContain('Confirm the start date')
        expect(text).toContain('https://mail.google.com/')
        expect(h.taskOf().done).toBe(false)
        expect(h.taskOf().emailFollowUp.status).toBe('surfaced')
        // Keeps watching for a late reply.
        expect(h.read().nextCheckAt).toBe(DUE_AT + 2 * 60 * 1000 + followUps.LATE_REPLY_CHECK_INTERVAL_MS)
        // Later checks never add a second comment or a second task.
        h.setNow(h.read().nextCheckAt)
        await h.process()
        expect(h.comments()).toHaveLength(1)
        expect(h.deps.createTask).toHaveBeenCalledTimes(1)
    })

    test.each([
        ['out-of-office', reply('r1', { subject: 'Automatic reply: Contract' }), {}],
        ['automated', reply('r1', { headers: { 'Auto-Submitted': 'auto-replied' } }), {}],
        ['acknowledgment', reply('r1'), { r1: 'acknowledgment' }],
        ['unrelated', reply('r1'), { r1: 'unrelated' }],
    ])('a %s reply does not clear the waiting', async (_kind, message, verdicts) => {
        const h = await dueHarness({ thread: [sentMessage(), message], verdicts })
        await h.process()
        expect(h.read().status).toBe('surfaced')
        expect(h.read().assessedReplies.r1.verdict).toBeTruthy()
        expect(h.taskOf().done).toBe(false)
    })

    test('rule-based replies cost nothing; a person needs one model call, charged once', async () => {
        const h = await dueHarness({
            thread: [sentMessage(), reply('ooo', { subject: 'Out of office' }), reply('r2')],
            verdicts: { r2: 'acknowledgment' },
        })
        await h.process()
        expect(h.deps.assessReply).toHaveBeenCalledTimes(1)
        expect(h.deps.chargeGold).toHaveBeenCalledWith(
            USER,
            1,
            expect.objectContaining({ source: 'email_follow_up_check', objectId: 'r2' })
        )
        // The verdict is remembered: a later check does not ask (or charge) again.
        h.setNow(h.read().nextCheckAt)
        await h.process()
        expect(h.deps.assessReply).toHaveBeenCalledTimes(1)
    })

    test.each(['answer', 'next_step'])(
        'a substantive reply (%s) clears it and completes the created task',
        async verdict => {
            const h = await dueHarness({ thread: [sentMessage(), reply('r1')], verdicts: { r1: verdict } })
            await h.process()
            expect(h.read()).toEqual(
                expect.objectContaining({
                    status: 'cleared',
                    nextCheckAt: null,
                    clearedBy: expect.objectContaining({
                        messageId: 'r1',
                        verdict,
                        late: false,
                        taskAction: 'completed',
                    }),
                })
            )
            expect(h.taskOf().done).toBe(true)
            expect(h.taskOf().emailFollowUp).toBeUndefined()
        }
    )

    test('only messages after the relevant sent email from someone else count', async () => {
        const h = await dueHarness({
            thread: [
                reply('before', { at: SENT_AT - 60 * 1000 }),
                sentMessage(),
                gmailMessage({ id: 'own', from: `Karsten <${MAILBOX}>`, at: SENT_AT + 1000, labelIds: ['INBOX'] }),
            ],
            verdicts: { before: 'answer', own: 'answer' },
        })
        await h.process()
        expect(h.deps.assessReply).not.toHaveBeenCalled()
        expect(h.read().status).toBe('surfaced')
    })

    test('a Gmail lookup failure is retried with backoff and never read as silence', async () => {
        const h = await dueHarness()
        h.state.fetchError = Object.assign(new Error('Backend Error'), { code: 503 })
        await h.process()
        expect(h.read()).toEqual(
            expect.objectContaining({
                status: 'waiting',
                checkAttempts: 1,
                nextCheckAt: DUE_AT + 2 * 60 * 1000 + 5 * 60 * 1000,
            })
        )
        expect(h.comments()).toHaveLength(0)
        h.setNow(h.read().nextCheckAt)
        await h.process()
        expect(h.read().checkAttempts).toBe(2)
        expect(h.read().nextCheckAt).toBe(h.deps.now() + 15 * 60 * 1000)
        expect(h.comments()).toHaveLength(0)
        // Gmail is back: now it may surface.
        h.state.fetchError = null
        h.setNow(h.read().nextCheckAt)
        await h.process()
        expect(h.read()).toEqual(
            expect.objectContaining({ status: 'surfaced', checkAttempts: 0, lastCheckError: null })
        )
    })

    test('a model failure or an unusable answer is unknown: retried, not surfaced', async () => {
        const h = await dueHarness({ thread: [sentMessage(), reply('r1')], verdicts: { r1: new Error('timeout') } })
        await h.process()
        expect(h.read().status).toBe('waiting')
        expect(h.comments()).toHaveLength(0)
        h.state.verdicts.r1 = null
        h.setNow(h.read().nextCheckAt)
        await h.process()
        expect(h.read().status).toBe('waiting')
        expect(h.read().checkAttempts).toBe(2)
        h.state.verdicts.r1 = 'answer'
        h.setNow(h.read().nextCheckAt)
        await h.process()
        expect(h.read().status).toBe('cleared')
    })

    test('a deleted thread stops the follow-up without surfacing', async () => {
        const h = await dueHarness()
        h.state.fetchError = Object.assign(new Error('Not Found'), { code: 404 })
        await h.process()
        expect(h.read()).toEqual(expect.objectContaining({ status: 'stopped', stoppedReason: 'thread_missing' }))
        expect(h.comments()).toHaveLength(0)
    })
})

describe('AT-3193 late replies clear only the automated follow-up', () => {
    test('a late answer after surfacing completes the follow-up task it created', async () => {
        const h = createHarness()
        await h.register()
        await h.process()
        h.setNow(DUE_AT + 60 * 1000)
        await h.process()
        expect(h.read().status).toBe('surfaced')
        h.state.thread = [
            sentMessage(),
            gmailMessage({ id: 'late', from: 'anna@client.com', at: DUE_AT + 3600 * 1000 }),
        ]
        h.state.verdicts.late = 'answer'
        h.setNow(h.read().nextCheckAt)
        await h.process()
        expect(h.read().status).toBe('cleared')
        expect(h.read().clearedBy.late).toBe(true)
        expect(h.taskOf().done).toBe(true)
    })

    test('a reused thread task is never completed: it gets its old reminder date back', async () => {
        const later = berlin('2026-12-20 00:00')
        const h = createHarness({
            initialDocs: {
                [`items/${PROJECT}/tasks/thread-task`]: {
                    userId: USER,
                    isPublicFor: [USER],
                    done: false,
                    dueDate: later,
                    gmailData: { threadId: THREAD },
                },
            },
        })
        await h.register()
        await h.process()
        h.setNow(DUE_AT + 60 * 1000)
        await h.process()
        h.state.thread = [
            sentMessage(),
            gmailMessage({ id: 'late', from: 'anna@client.com', at: DUE_AT + 3600 * 1000 }),
        ]
        h.state.verdicts.late = 'answer'
        h.setNow(h.read().nextCheckAt)
        await h.process()
        expect(h.read().clearedBy.taskAction).toBe('restored_due_date')
        expect(h.deps.completeTask).not.toHaveBeenCalled()
        expect(h.taskOf()).toEqual(expect.objectContaining({ done: false, dueDate: later }))
        expect(h.taskOf().emailFollowUp).toBeUndefined()
    })

    test('a created task the user changed, or one that now owes an answer, stays open', async () => {
        const h = createHarness({
            thread: [
                sentMessage(),
                gmailMessage({ id: 'r1', from: 'anna@client.com', at: berlin('2026-12-01 09:00') }),
            ],
            verdicts: { r1: 'next_step' },
        })
        await h.register()
        await h.process()
        const record = h.read().task
        await h.db.doc(h.taskPath(record.projectId, record.taskId)).update({ messageData: { needsReply: true } })
        h.setNow(DUE_AT + 60 * 1000)
        await h.process()
        expect(h.read().status).toBe('cleared')
        expect(h.deps.completeTask).not.toHaveBeenCalled()
        expect(h.taskOf().done).toBe(false)
    })
})

describe('AT-3193 duplicates and concurrency', () => {
    test('two concurrent runs for the same follow-up: one does the work, one task, one comment', async () => {
        const h = createHarness()
        await h.register()
        const results = await Promise.all([h.process(), h.process(), h.process()])
        expect(results.filter(result => result.status !== 'skipped')).toHaveLength(1)
        expect(h.deps.createTask).toHaveBeenCalledTimes(1)
        h.setNow(DUE_AT + 60 * 1000)
        await Promise.all([h.process(), h.process()])
        expect(h.comments()).toHaveLength(1)
        expect(h.deps.fetchThread).toHaveBeenCalledTimes(1)
    })

    test('a run that crashed after creating the task finds it again instead of creating another', async () => {
        const h = createHarness()
        await h.register()
        // First attempt: task written, then the follow-up update is lost (process died).
        h.deps.setTaskMarker.mockRejectedValueOnce(new Error('crash'))
        await h.process()
        expect(h.read().task).toBeNull()
        const createdTaskId = followUps.getFollowUpTaskId(h.followUpId)
        expect(h.db.docs.has(h.taskPath(PROJECT, createdTaskId))).toBe(true)
        h.setNow(h.read().nextCheckAt)
        await h.process()
        expect(h.read().task).toEqual(expect.objectContaining({ taskId: createdTaskId, mode: 'created' }))
        expect([...h.db.docs.keys()].filter(path => path.startsWith('items/'))).toHaveLength(1)
    })

    test('the poll tick processes only due follow-ups of its own mailbox', async () => {
        const h = createHarness()
        await h.register()
        await h.db.doc(`users/${USER}/emailFollowUps/other-mailbox`).set({
            status: 'waiting',
            gmailEmail: 'other@example.com',
            nextCheckAt: 1,
        })
        await h.db
            .doc(`users/${USER}/emailFollowUps/finished`)
            .set({ status: 'cleared', gmailEmail: MAILBOX, nextCheckAt: null })
        const summary = await followUps.runSentEmailFollowUps({ deps: h.deps, userId: USER, gmailEmail: MAILBOX })
        expect(summary).toEqual(expect.objectContaining({ due: 1, processed: 1 }))
        expect(h.db.docs.get(`users/${USER}/emailFollowUps/other-mailbox`).leaseId).toBeUndefined()
    })
})

describe('AT-3193 the user decides: reminder date and done', () => {
    test('changing the task reminder date is the per-thread follow-up date', async () => {
        const h = createHarness()
        await h.register()
        await h.process()
        const record = h.read().task
        const before = JSON.parse(JSON.stringify(h.db.docs.get(h.taskPath(record.projectId, record.taskId))))
        const manual = berlin('2026-12-10 00:00')
        await h.db.doc(h.taskPath(record.projectId, record.taskId)).update({ dueDate: manual })
        const outcome = await followUps.syncFollowUpOnTaskUpdate({
            db: h.db,
            projectId: record.projectId,
            taskId: record.taskId,
            before,
            after: { ...before, dueDate: manual },
            now: h.deps.now(),
        })
        expect(outcome).toBe('manual_due')
        await h.process()
        expect(h.read()).toEqual(expect.objectContaining({ manualDueAt: manual, nextCheckAt: manual }))
        // On the original due date nothing happens.
        h.setNow(DUE_AT + 60 * 1000)
        await h.process()
        expect(h.deps.fetchThread).not.toHaveBeenCalled()
        h.setNow(manual + 60 * 1000)
        await h.process()
        expect(h.read().status).toBe('surfaced')
    })

    test('the runner notices a changed reminder date even without the trigger', async () => {
        const h = createHarness()
        await h.register()
        await h.process()
        const record = h.read().task
        const manual = berlin('2026-12-10 00:00')
        await h.db.doc(h.taskPath(record.projectId, record.taskId)).update({ dueDate: manual })
        h.setNow(DUE_AT + 60 * 1000)
        await h.process()
        expect(h.read().manualDueAt).toBe(manual)
        expect(h.read().status).toBe('waiting')
        expect(h.deps.fetchThread).not.toHaveBeenCalled()
    })

    test('completing the reminder task stops the waiting', async () => {
        const h = createHarness()
        await h.register()
        await h.process()
        const record = h.read().task
        const before = JSON.parse(JSON.stringify(h.db.docs.get(h.taskPath(record.projectId, record.taskId))))
        await h.db.doc(h.taskPath(record.projectId, record.taskId)).update({ done: true, inDone: true })
        const outcome = await followUps.syncFollowUpOnTaskUpdate({
            db: h.db,
            projectId: record.projectId,
            taskId: record.taskId,
            before,
            after: { ...before, done: true, inDone: true },
            now: h.deps.now(),
        })
        expect(outcome).toBe('stopped')
        expect(h.read()).toEqual(expect.objectContaining({ status: 'stopped', stoppedReason: 'task_done' }))
    })

    test('a forged marker on another task cannot touch the follow-up', async () => {
        const h = createHarness()
        await h.register()
        await h.process()
        const outcome = await followUps.syncFollowUpOnTaskUpdate({
            db: h.db,
            projectId: PROJECT,
            taskId: 'some-other-task',
            before: { emailFollowUp: { id: h.followUpId, ownerId: USER }, dueDate: 1 },
            after: { emailFollowUp: { id: h.followUpId, ownerId: USER }, dueDate: 2, done: true },
            now: h.deps.now(),
        })
        expect(outcome).toBeNull()
        expect(h.read().status).toBe('waiting')
    })

    test('an incoming email in the thread is checked before the due date', async () => {
        const h = createHarness({
            thread: [
                sentMessage(),
                gmailMessage({ id: 'r1', from: 'anna@client.com', at: berlin('2026-12-01 09:00') }),
            ],
            verdicts: { r1: 'answer' },
        })
        await h.register()
        await h.process()
        h.setNow(berlin('2026-12-01 09:05'))
        const hinted = await followUps.noteIncomingThreadMessage({
            db: h.db,
            userId: USER,
            gmailEmail: MAILBOX,
            threadId: THREAD,
            messageId: 'r1',
            now: h.deps.now(),
        })
        expect(hinted).toBe(true)
        await h.process()
        expect(h.read().status).toBe('cleared')
        expect(h.taskOf().done).toBe(true)
    })

    test('a hint without a real answer keeps the reminder on its date', async () => {
        const h = createHarness({
            thread: [
                sentMessage(),
                gmailMessage({ id: 'r1', from: 'anna@client.com', at: berlin('2026-12-01 09:00') }),
            ],
            verdicts: { r1: 'acknowledgment' },
        })
        await h.register()
        await h.process()
        h.setNow(berlin('2026-12-01 09:05'))
        await followUps.noteIncomingThreadMessage({
            db: h.db,
            userId: USER,
            gmailEmail: MAILBOX,
            threadId: THREAD,
            messageId: 'r1',
            now: h.deps.now(),
        })
        await h.process()
        expect(h.read()).toEqual(expect.objectContaining({ status: 'waiting', nextCheckAt: DUE_AT, replyHintAt: null }))
        expect(h.comments()).toHaveLength(0)
    })
})

describe('AT-3193 robustness', () => {
    test('a late trigger event for the runner’s own reopen is not read as a user date change', async () => {
        const h = createHarness({
            initialDocs: {
                [`items/${PROJECT}/tasks/thread-task`]: {
                    userId: USER,
                    isPublicFor: [USER],
                    done: true,
                    inDone: true,
                    dueDate: berlin('2026-11-01 00:00'),
                    gmailData: { threadId: THREAD },
                },
            },
        })
        await h.register()
        await h.process()
        // The reopen event arrives after the run finished, with the reopen-time date in its snapshot.
        const outcome = await followUps.syncFollowUpOnTaskUpdate({
            db: h.db,
            projectId: PROJECT,
            taskId: 'thread-task',
            before: { emailFollowUp: { id: h.followUpId, ownerId: USER }, done: true, dueDate: 1 },
            after: { emailFollowUp: { id: h.followUpId, ownerId: USER }, done: false, dueDate: 2 },
            now: h.deps.now(),
        })
        expect(outcome).toBeNull()
        expect(h.read().manualDueAt).toBeNull()
    })

    test('a follow-up task that cannot be completed stays open and the waiting still ends', async () => {
        const h = createHarness({
            thread: [
                sentMessage(),
                gmailMessage({ id: 'r1', from: 'anna@client.com', at: berlin('2026-12-01 09:00') }),
            ],
            verdicts: { r1: 'answer' },
        })
        await h.register()
        await h.process()
        h.deps.completeTask.mockRejectedValueOnce(new Error('workflow'))
        h.setNow(DUE_AT + 60 * 1000)
        await h.process()
        expect(h.read()).toEqual(
            expect.objectContaining({
                status: 'cleared',
                clearedBy: expect.objectContaining({ taskAction: 'complete_failed' }),
            })
        )
        expect(h.taskOf().done).toBe(false)
    })
})

describe('AT-3212 the "… replied" comment names its reminder task', () => {
    const answered = () => [
        sentMessage(),
        gmailMessage({ id: 'r1', from: 'Anna Smith <anna@client.com>', at: berlin('2026-12-01 09:00') }),
    ]
    const clearedComment = h => {
        const path = h.comments().find(entry => entry.includes('/emailFollowUpCleared_'))
        return path ? h.db.docs.get(path) : null
    }

    test('a created reminder that the reply completes: the comment points at that (now done) task', async () => {
        const h = createHarness({ thread: answered(), verdicts: { r1: 'answer' } })
        await h.register()
        await h.process()
        h.setNow(DUE_AT + 60 * 1000)
        await h.process()
        const record = h.read().task
        expect(h.taskOf().done).toBe(true)
        const comment = clearedComment(h)
        expect(comment.text).toContain('Anna Smith replied')
        expect(comment.emailFollowUpReminder).toEqual({ projectId: record.projectId, taskId: record.taskId })
        // The comment is on the reminder task itself, which the link opens.
        expect(h.comments()[0]).toContain(`chatComments/${record.projectId}/tasks/${record.taskId}/`)
    })

    test('a reused thread task (SM-496): the comment points at that task, which stays open', async () => {
        const h = createHarness({
            thread: answered(),
            verdicts: { r1: 'answer' },
            initialDocs: {
                [`items/${PROJECT}/tasks/thread-task`]: {
                    userId: USER,
                    isPublicFor: [USER],
                    done: false,
                    dueDate: berlin('2026-12-20 00:00'),
                    gmailData: { threadId: THREAD },
                },
            },
        })
        await h.register()
        await h.process()
        h.setNow(DUE_AT + 60 * 1000)
        await h.process()
        expect(h.read().task.mode).toBe('reused')
        expect(clearedComment(h).emailFollowUpReminder).toEqual({ projectId: PROJECT, taskId: 'thread-task' })
    })

    test('the "no reply yet" comment carries no reference', async () => {
        const h = createHarness()
        await h.register()
        await h.process()
        h.setNow(DUE_AT + 60 * 1000)
        await h.process()
        expect(h.read().status).toBe('surfaced')
        expect(h.db.docs.get(h.comments()[0])).not.toHaveProperty('emailFollowUpReminder')
    })

    test.each([
        ['no task record', null],
        ['a record without a task id', { projectId: PROJECT }],
        ['a record with a path for an id', { projectId: PROJECT, taskId: 'a/b' }],
    ])('%s gives no reference', (_case, task) => {
        expect(followUps.buildReminderTaskReference(task)).toBeNull()
    })
})
