'use strict'

const { mintIosWidgetToken } = require('./iosWidget')
const { mintIosShareExtensionToken } = require('../IosShareExtension/iosShareExtension')
const { runIosWidgetAction } = require('./widgetActions')
const { createDb } = require('./testFirestore')

const USER = 'user-1'
const NOW = Date.UTC(2026, 11, 28, 12)
const INSTALLATION = '3EA4AE5E-2B7B-4BC8-86DE-19BA8D72C7D8'

const task = (overrides = {}) => ({
    name: 'Task',
    done: false,
    userId: USER,
    userIds: [USER],
    currentReviewerId: USER,
    isPublicFor: [0],
    dueDate: NOW,
    ...overrides,
})

async function setup({ documents = {}, ...overrides } = {}) {
    const db = createDb({
        [`users/${USER}`]: { defaultProjectId: 'p1', language: 'de', timezone: 'Europe/Berlin' },
        'projects/p1': { userIds: [USER] },
        'projects/other': { userIds: ['other'] },
        ...documents,
    })
    const { token } = await mintIosWidgetToken(USER, INSTALLATION, { db, now: NOW })
    const deps = {
        db,
        now: NOW,
        executeTool: jest.fn(async () => ({ success: true })),
        loadTaskWorkflow: jest.fn(async () => ({})),
        moveTaskWorkflowStep: jest.fn(async () => ({ success: true })),
        getFeedUser: jest.fn(async () => ({ uid: USER })),
        transcribe: jest.fn(async () => ({ text: 'Was steht heute an?' })),
        ensureThread: jest.fn(async () => ({ chatId: 'chat', assistantId: 'anna' })),
        postMessage: jest.fn(async () => 'c1'),
        persistTask: jest.fn(async () => ({ taskId: 't1', projectId: 'p1' })),
        getCallRefusal: jest.fn(() => null),
        findUserByPhone: jest.fn(async () => USER),
        createCallCode: jest.fn(async () => '01234567'),
        wakeCallWebhook: jest.fn(async () => {}),
        ...overrides,
    }
    return { db, deps, token, run: body => runIosWidgetAction({ token, ...body }, deps) }
}

const complete = (taskId, projectId = 'p1') => ({ action: 'completeTask', projectId, taskId })
const voice = (requestId = 'request-1') => ({ action: 'voiceMessage', audio: 'QUJD', durationSeconds: 3, requestId })

describe('iOS widget actions', () => {
    it("needs the widget's token and a known action", async () => {
        const { db, deps, run } = await setup()
        const share = await mintIosShareExtensionToken(USER, INSTALLATION, { db })
        for (const token of [undefined, 'adwidget_wrong', share.token]) {
            await expect(runIosWidgetAction({ token, ...voice() }, deps)).rejects.toMatchObject({ status: 401 })
        }
        for (const action of [undefined, 'deleteTask', 'constructor']) {
            await expect(run({ action })).rejects.toMatchObject({ status: 400 })
        }
    })

    describe('completeTask', () => {
        it('completes a task without a workflow', async () => {
            const { deps, run } = await setup({ documents: { 'items/p1/tasks/t': task() } })
            await expect(run(complete('t'))).resolves.toEqual({ outcome: 'done' })
            expect(deps.executeTool.mock.calls[0].slice(0, 5)).toEqual([
                'update_task',
                { taskId: 't', projectId: 'p1', completed: true },
                'p1',
                null,
                USER,
            ])
            expect(deps.moveTaskWorkflowStep).not.toHaveBeenCalled()
        })

        it('hands a task with a workflow to its first step, like the checkbox in the app', async () => {
            const loadTaskWorkflow = async () => ({ s1: { description: 'Build' } })
            const { deps, run } = await setup({ documents: { 'items/p1/tasks/t': task() }, loadTaskWorkflow })
            await expect(run(complete('t'))).resolves.toEqual({ outcome: 'moved' })
            expect(deps.executeTool).not.toHaveBeenCalled()
            expect(deps.moveTaskWorkflowStep.mock.calls[0][0]).toMatchObject({
                taskId: 't',
                actorUserId: USER,
                to: 'next',
                expectedStepId: 'open',
            })
        })

        it.each([
            ['executionMode', 'direct'],
            ['isPrivate', true],
            ['genericData', {}],
        ])('skips the workflow with %s', async (field, value) => {
            const loadTaskWorkflow = async () => ({ s1: {} })
            const documents = { 'items/p1/tasks/t': task({ [field]: value }) }
            const { run } = await setup({ documents, loadTaskWorkflow })
            await expect(run(complete('t'))).resolves.toEqual({ outcome: 'done' })
        })

        it('does nothing for a second tap', async () => {
            const { deps, run } = await setup({ documents: { 'items/p1/tasks/t': task({ done: true }) } })
            await expect(run(complete('t'))).resolves.toEqual({ outcome: 'done' })
            expect(deps.executeTool).not.toHaveBeenCalled()

            const moved = await setup({
                documents: { 'items/p1/tasks/t': task() },
                loadTaskWorkflow: async () => ({ s1: {} }),
                moveTaskWorkflowStep: async () => ({ success: false, code: 'task_moved' }),
            })
            await expect(moved.run(complete('t'))).resolves.toEqual({ outcome: 'moved' })
        })

        it('sends tasks that ask something to the app', async () => {
            const { deps, run } = await setup({
                documents: {
                    'items/p1/tasks/t': task({ calendarData: {} }),
                    'items/p1/tasks/u': task({ userId: 'x' }),
                },
            })
            await expect(run(complete('t'))).rejects.toMatchObject({ status: 409, code: 'open_app' })
            await expect(run(complete('u'))).rejects.toMatchObject({ status: 409 })
            expect(deps.executeTool).not.toHaveBeenCalled()
        })

        it('reaches no task the user cannot open', async () => {
            const { deps, run } = await setup({
                documents: {
                    'items/other/tasks/t': task(),
                    'items/p1/tasks/hidden': task({ isPublicFor: ['other'] }),
                },
            })
            await expect(run(complete('t', 'other'))).rejects.toMatchObject({ status: 404 })
            await expect(run(complete('hidden'))).rejects.toMatchObject({ status: 404 })
            await expect(run(complete('../t'))).rejects.toMatchObject({ status: 400 })
            expect(deps.executeTool).not.toHaveBeenCalled()
        })
    })

    describe('voiceMessage', () => {
        it('transcribes as the user and sends the text to the default assistant, once', async () => {
            const { deps, run } = await setup()
            await expect(run(voice())).resolves.toEqual({ text: 'Was steht heute an?' })
            await expect(run(voice())).resolves.toEqual({ text: 'Was steht heute an?' })

            expect(deps.transcribe).toHaveBeenCalledTimes(1)
            expect(deps.transcribe.mock.calls[0][0]).toMatchObject({
                auth: { uid: USER },
                data: { projectId: 'p1', audio: 'QUJD', language: 'de' },
            })
            expect(deps.postMessage).toHaveBeenCalledTimes(1)
            expect(deps.postMessage.mock.calls[0][1]).toMatchObject({
                userId: USER,
                projectId: 'p1',
                chatId: 'chat',
                assistantId: 'anna',
                commentText: 'Was steht heute an?',
            })
        })

        it('does not send twice while the first upload is still at work', async () => {
            let finish
            const transcribe = jest.fn(() => new Promise(resolve => (finish = () => resolve({ text: 'Hi' }))))
            const { run } = await setup({ transcribe })
            const first = run(voice())
            while (!finish) await new Promise(resolve => setImmediate(resolve))
            await expect(run(voice())).rejects.toMatchObject({ status: 409, code: 'pending' })
            finish()
            await expect(first).resolves.toEqual({ text: 'Hi' })
        })

        it('says why nothing was sent, and lets the same recording be sent again', async () => {
            const transcribe = jest
                .fn()
                .mockRejectedValueOnce(Object.assign(new Error('EMPTY_TRANSCRIPT'), { code: 'failed-precondition' }))
                .mockRejectedValueOnce(Object.assign(new Error('Insufficient Gold'), { code: 'resource-exhausted' }))
                .mockResolvedValue({ text: 'Hi' })
            const { deps, run } = await setup({ transcribe })
            await expect(run(voice())).rejects.toMatchObject({ status: 422, code: 'no_speech' })
            await expect(run(voice())).rejects.toMatchObject({ status: 402, code: 'no_gold' })
            expect(deps.postMessage).not.toHaveBeenCalled()
            await expect(run(voice())).resolves.toEqual({ text: 'Hi' })
        })

        it('refuses a request without a recording or an id', async () => {
            const { run } = await setup()
            await expect(run({ ...voice(), audio: '' })).rejects.toMatchObject({ status: 400 })
            await expect(run(voice('x'))).rejects.toMatchObject({ status: 400 })
        })
    })

    describe('from the Apple Watch', () => {
        const message = (text, requestId = 'request-1') => ({ action: 'textMessage', text, requestId })
        const add = (name, requestId = 'request-1') => ({ action: 'addTask', name, requestId })

        it('sends a written message to the default assistant, once and without a transcription', async () => {
            const { deps, run } = await setup()
            for (let attempt = 0; attempt < 2; attempt++) {
                await expect(run(message(' Was steht an? '))).resolves.toEqual({ text: 'Was steht an?' })
            }
            expect(deps.transcribe).not.toHaveBeenCalled()
            expect(deps.postMessage).toHaveBeenCalledTimes(1)
            expect(deps.postMessage.mock.calls[0][1]).toMatchObject({
                userId: USER,
                projectId: 'p1',
                chatId: 'chat',
                assistantId: 'anna',
                commentText: 'Was steht an?',
                requestId: 'request-1',
            })
        })

        it('adds a task for the owner of the token, once, whatever else the request says', async () => {
            const { deps, run } = await setup()
            for (let attempt = 0; attempt < 2; attempt++) {
                const body = { ...add(' Milch kaufen '), projectId: 'other', userId: 'other' }
                await expect(run(body)).resolves.toEqual({ taskId: 't1', projectId: 'p1' })
            }
            expect(deps.persistTask).toHaveBeenCalledTimes(1)
            expect(deps.persistTask.mock.calls[0][0]).toEqual({
                db: deps.db,
                userId: USER,
                userData: expect.objectContaining({ defaultProjectId: 'p1' }),
                taskName: 'Milch kaufen',
                now: NOW,
                source: 'ios_watch',
            })
        })

        it('tries again after a failure', async () => {
            const persistTask = jest.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue({ taskId: 't1' })
            const { run } = await setup({ persistTask })
            await expect(run(add('Milch'))).rejects.toThrow('down')
            await expect(run(add('Milch'))).resolves.toEqual({ taskId: 't1' })
        })

        describe('startCall', () => {
            const user = { defaultProjectId: 'p1', phone: '+491701234567' }
            const documents = { [`users/${USER}`]: user }
            const start = { action: 'startCall' }

            it('gives the number and a code for the owner of the token', async () => {
                const { deps, run } = await setup({ documents })
                await expect(run({ ...start, userId: 'other' })).resolves.toEqual({
                    phoneNumber: '+493041735050',
                    code: '01234567',
                })
                expect(deps.getCallRefusal).toHaveBeenCalledWith(expect.objectContaining(user))
                expect(deps.findUserByPhone).toHaveBeenCalledWith(user.phone)
                expect(deps.createCallCode).toHaveBeenCalledWith(USER, { db: deps.db, now: NOW })
                expect(deps.wakeCallWebhook).toHaveBeenCalled()
            })

            it.each([
                ['the call would be refused', { documents, getCallRefusal: () => 'gold_required' }, 'gold_required'],
                ['there is no phone number', {}, 'no_phone'],
                ['another account has the number too', { documents, findUserByPhone: async () => null }, 'no_phone'],
            ])('gives no code when %s', async (_, overrides, code) => {
                const { deps, run } = await setup(overrides)
                await expect(run(start)).rejects.toMatchObject({ status: 409, code })
                expect(deps.createCallCode).not.toHaveBeenCalled()
            })
        })

        it('refuses empty and overlong texts and a missing id', async () => {
            const { deps, run } = await setup()
            const bodies = [message(' '), message(undefined), message('x'.repeat(4001)), message('Hi', 'x')]
            for (const body of [...bodies, add(' '), add('x'.repeat(501)), add('Milch', 'x')]) {
                await expect(run(body)).rejects.toMatchObject({ status: 400 })
            }
            expect(deps.postMessage).not.toHaveBeenCalled()
            expect(deps.persistTask).not.toHaveBeenCalled()
        })
    })
})
