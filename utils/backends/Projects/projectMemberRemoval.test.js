/**
 * AT-3189 follow-up: the browser only starts the server operation (removeProjectMemberSecondGen)
 * and follows it. Success is reported only for `completed`; a timeout or dropped connection is
 * "pending" (the same operation id is asked again, never a second removal); a refusal or a failed
 * cleanup is a failure the dialog can act on.
 */
jest.mock('../firestore', () => ({ runHttpsCallableFunction: jest.fn() }))

const { runHttpsCallableFunction } = require('../firestore')
const {
    MEMBER_REMOVAL_STATES,
    canDeleteMemberContent,
    createMemberRemovalOperationId,
    runProjectMemberRemoval,
    startProjectMemberRemoval,
} = require('./projectMemberRemoval')

const OP = 'op-0000000001'
const params = { projectId: 'p', userId: 'removed', operationId: OP }
const view = (status, extra = {}) => ({ operationId: OP, status, retryable: status === 'failed', ...extra })
const callableError = (code, reason) =>
    Object.assign(new Error(code), { code, details: reason ? { reason } : undefined })
const noSleep = async () => {}

describe('startProjectMemberRemoval', () => {
    beforeEach(() => runHttpsCallableFunction.mockReset())

    it('sends the deletion confirmation only together with deleteContent', async () => {
        await startProjectMemberRemoval({ ...params, deleteContent: false })
        await startProjectMemberRemoval({ ...params, deleteContent: true })
        expect(runHttpsCallableFunction.mock.calls).toEqual([
            [
                'removeProjectMemberSecondGen',
                { ...params, deleteContent: false, confirmDeletion: false },
                { timeout: 60000 },
            ],
            [
                'removeProjectMemberSecondGen',
                { ...params, deleteContent: true, confirmDeletion: true },
                { timeout: 60000 },
            ],
        ])
    })

    it('creates a distinct operation id per removal', () => {
        expect(createMemberRemovalOperationId()).not.toBe(createMemberRemovalOperationId())
        expect(createMemberRemovalOperationId()).toMatch(/^[A-Za-z0-9_-]{8,64}$/)
    })
})

describe('runProjectMemberRemoval', () => {
    it('succeeds only once the server reports the operation completed', async () => {
        const start = jest.fn(async () => view('running'))
        const getStatus = jest
            .fn()
            .mockResolvedValueOnce(view('running', { completedSteps: ['memberProfile'] }))
            .mockResolvedValueOnce(view('completed'))
        const updates = []
        const outcome = await runProjectMemberRemoval(params, {
            start,
            getStatus,
            sleep: noSleep,
            onUpdate: u => updates.push(u.state),
        })
        expect(outcome.state).toBe(MEMBER_REMOVAL_STATES.COMPLETED)
        expect(updates).toEqual(['pending', 'pending'])
        expect(start).toHaveBeenCalledTimes(1)
        expect(getStatus).toHaveBeenCalledWith(OP)
    })

    it('reports a failed cleanup as a retryable failure with the membership already removed', async () => {
        const outcome = await runProjectMemberRemoval(params, {
            start: async () => view('failed', { error: { reason: 'cleanup_failed' } }),
            sleep: noSleep,
        })
        expect(outcome).toMatchObject({
            state: 'failed',
            reason: 'cleanup_failed',
            retryable: true,
            membershipRemoved: true,
        })
    })

    it('reports a refusal as a non-retryable failure with its reason', async () => {
        const outcome = await runProjectMemberRemoval(params, {
            start: async () => {
                throw callableError('functions/permission-denied', 'delete_not_allowed')
            },
            sleep: noSleep,
        })
        expect(outcome).toMatchObject({ state: 'failed', reason: 'delete_not_allowed', retryable: false })
    })

    it('fails fast when offline before anything was sent', async () => {
        const outcome = await runProjectMemberRemoval(params, {
            start: async () => {
                throw callableError('offline')
            },
            sleep: noSleep,
        })
        expect(outcome).toMatchObject({ state: 'failed', reason: 'offline', retryable: true })
    })

    it('treats a timeout as pending and asks again with the same operation id, not as a failure', async () => {
        const start = jest
            .fn()
            .mockRejectedValueOnce(callableError('deadline-exceeded'))
            .mockResolvedValueOnce(view('running'))
        const getStatus = jest.fn(async () => view('completed'))
        const updates = []
        const outcome = await runProjectMemberRemoval(params, {
            start,
            getStatus,
            sleep: noSleep,
            onUpdate: u => updates.push(u),
        })
        expect(updates[0]).toMatchObject({ state: 'pending', ambiguous: true })
        expect(outcome.state).toBe('completed')
        expect(start).toHaveBeenCalledTimes(2)
        expect(start.mock.calls.every(([p]) => p.operationId === OP)).toBe(true)
    })

    it('starts the operation again when it was never created, and resumes a stalled one', async () => {
        const start = jest.fn(async () => view('running'))
        const getStatus = jest
            .fn()
            .mockRejectedValueOnce(callableError('functions/not-found', 'operation_not_found'))
            .mockResolvedValueOnce(view('running', { stalled: true }))
            .mockResolvedValueOnce(view('completed'))
        const outcome = await runProjectMemberRemoval(params, { start, getStatus, sleep: noSleep })
        expect(outcome.state).toBe('completed')
        // first start, restart after not-found, resume after stalled
        expect(start).toHaveBeenCalledTimes(3)
    })

    it('keeps polling through a dropped connection while the operation runs', async () => {
        const getStatus = jest
            .fn()
            .mockRejectedValueOnce(callableError('unavailable'))
            .mockRejectedValueOnce(callableError('offline'))
            .mockResolvedValueOnce(view('completed'))
        const outcome = await runProjectMemberRemoval(params, {
            start: async () => view('running'),
            getStatus,
            sleep: noSleep,
        })
        expect(outcome.state).toBe('completed')
    })

    it('turns repeated unexplained start errors into a retryable failure instead of waiting forever', async () => {
        const start = jest.fn(async () => {
            throw callableError('internal')
        })
        const outcome = await runProjectMemberRemoval(params, {
            start,
            getStatus: async () => {
                throw callableError('functions/not-found', 'operation_not_found')
            },
            sleep: noSleep,
        })
        expect(outcome).toMatchObject({ state: 'failed', reason: 'server_error', retryable: true })
        expect(start).toHaveBeenCalledTimes(3)
    })

    it('stops following when the dialog closes; the result stays pending, not failed', async () => {
        const controller = new AbortController()
        const getStatus = jest.fn(async () => {
            controller.abort()
            return view('running')
        })
        const outcome = await runProjectMemberRemoval(params, {
            start: async () => view('running'),
            getStatus,
            sleep: noSleep,
            signal: controller.signal,
        })
        expect(outcome.state).toBe('pending')
        expect(getStatus).toHaveBeenCalledTimes(1)
    })
})

describe('canDeleteMemberContent', () => {
    it('allows the member themselves and the project creator only', () => {
        const project = { creatorId: 'creator' }
        expect(canDeleteMemberContent(project, 'removed', 'removed')).toBe(true)
        expect(canDeleteMemberContent(project, 'creator', 'removed')).toBe(true)
        expect(canDeleteMemberContent(project, 'actor', 'removed')).toBe(false)
        expect(canDeleteMemberContent(null, 'creator', 'removed')).toBe(false)
    })
})
