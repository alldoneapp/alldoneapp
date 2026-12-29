'use strict'

// POST /api/team/tasks: signed like the Gold webhook, creates one task per request in the
// alldone.app account linked to an alldone.team account.

const crypto = require('crypto')

const { createFakeFirestore } = require('../Tests/fakeFirestore')
const { handleTeamTasks } = require('./teamTasksApi')

const SECRET = 'shared-team-secret'
const create = {
    action: 'create',
    account: { appAccountId: 'app-user' },
    requestId: 'story-comment-abc',
    name: ' Slower intro ',
    description: 'Anna wrote: slower please',
}

let db
let persistTask
let wait

async function call(body, { secret = SECRET, method = 'POST', env = { MENUBAR_APP_WEBHOOK_SECRET: SECRET } } = {}) {
    const rawBody = JSON.stringify(body)
    const timestamp = Math.floor(Date.now() / 1000)
    const res = { statusCode: 200, body: null }
    res.set = () => res
    res.status = code => {
        res.statusCode = code
        return res
    }
    res.json = value => {
        res.body = value
        return res
    }
    const headers = {
        'x-alldone-timestamp': String(timestamp),
        'x-alldone-signature': crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex'),
    }
    await handleTeamTasks({ method, body, rawBody: Buffer.from(rawBody), headers }, res, {
        db,
        env,
        findUserIdByEmail: async email => (email === 'person@example.com' ? 'app-user' : null),
        persistTask,
        baseUrl: () => 'https://my.alldone.app',
        wait,
    })
    return res
}

beforeEach(() => {
    db = createFakeFirestore({
        'users/app-user': { displayName: 'Olga', projectIds: ['project-0', 'project-1', 'project-2'] },
    })
    wait = jest.fn(async () => {})
    persistTask = jest.fn(async () => ({ taskId: 'task-1', projectId: 'project-1' }))
    jest.spyOn(console, 'error').mockImplementation(() => {})
    jest.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => jest.restoreAllMocks())

describe('teamTasks', () => {
    it('creates a task for the linked account, by account id or verified email', async () => {
        const res = await call(create)
        expect(res.body).toEqual({
            success: true,
            taskId: 'task-1',
            projectId: 'project-1',
            url: 'https://my.alldone.app/projects/project-1/tasks/task-1/chat',
        })
        expect(persistTask).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'app-user',
                userData: expect.objectContaining({ displayName: 'Olga' }),
                taskName: 'Slower intro',
                description: 'Anna wrote: slower please',
                source: 'alldone_team',
            })
        )
        const byEmail = await call({
            ...create,
            account: { email: 'person@example.com' },
            requestId: 'story-comment-def',
        })
        expect(byEmail.statusCode).toBe(200)
        expect(persistTask).toHaveBeenCalledTimes(2)
    })

    it('links the task where automatic routing moved it', async () => {
        persistTask.mockImplementationOnce(async () => {
            await db.doc('items/project-1/tasks/task-1').set({ projectRouting: { status: 'pending' } })
            return { taskId: 'task-1', projectId: 'project-1' }
        })
        // As in production: decided, copied and deleted at the source between two looks.
        wait.mockImplementationOnce(async () => {
            await db.doc('items/project-2/tasks/task-1').set({ projectRouting: { status: 'routed' } })
            await db.doc('items/project-1/tasks/task-1').delete()
        })
        const res = await call(create)
        expect(res.body.url).toBe('https://my.alldone.app/projects/project-2/tasks/task-1/chat')
        expect(wait).toHaveBeenCalledTimes(1)
        expect((await call(create)).body.projectId).toBe('project-2')
    })

    it('does not wait when the task stays where it is', async () => {
        persistTask.mockImplementationOnce(async () => {
            await db.doc('items/project-1/tasks/task-1').set({ projectRouting: { status: 'kept' } })
            return { taskId: 'task-1', projectId: 'project-1' }
        })
        expect((await call(create)).body.projectId).toBe('project-1')
        expect(wait).not.toHaveBeenCalled()
    })

    it('answers a repeated request with the same task', async () => {
        await call(create)
        const again = await call(create)
        expect(again.body.taskId).toBe('task-1')
        expect(persistTask).toHaveBeenCalledTimes(1)
    })

    it('creates one task for two requests at once and lets a failed one be repeated', async () => {
        let fail
        persistTask.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
        const first = call(create)
        while (!fail) await new Promise(resolve => setImmediate(resolve))
        expect((await call(create)).body).toEqual({ success: false, error: 'IN_PROGRESS' })
        fail(new Error('Firestore is down'))
        expect((await first).body).toEqual({ success: false, error: 'INTERNAL_ERROR' })
        expect((await call(create)).body.success).toBe(true)
    })

    it('answers the status question only when it is signed', async () => {
        expect((await call({ action: 'status' })).body).toEqual({ success: true })
        expect((await call({ action: 'status' }, { secret: 'other' })).body.error).toBe('INVALID_SIGNATURE')
        expect((await call({ action: 'status' }, { env: {} })).body.error).toBe('SIGNING_NOT_CONFIGURED')
        expect((await call({ action: 'status' }, { method: 'GET' })).body.error).toBe('METHOD_NOT_ALLOWED')
    })

    it.each([
        [{ action: 'delete' }, 'INVALID_ACTION'],
        [{ account: {} }, 'INVALID_ACCOUNT'],
        [{ account: { appAccountId: 'unknown' } }, 'ACCOUNT_NOT_FOUND'],
        [{ requestId: '../x' }, 'INVALID_REQUEST_ID'],
        [{ name: '  ' }, 'INVALID_TASK'],
        [{ name: 'x'.repeat(501) }, 'INVALID_TASK'],
        [{ description: 'x'.repeat(10001) }, 'INVALID_TASK'],
    ])('refuses %j', async (change, error) => {
        expect((await call({ ...create, ...change })).body).toEqual({ success: false, error })
        expect(persistTask).not.toHaveBeenCalled()
    })
})
