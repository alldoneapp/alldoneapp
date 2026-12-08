const mockTaskServiceInitialize = jest.fn()
const mockUpdateAndPersistTask = jest.fn()
const mockTaskService = jest.fn().mockImplementation(() => ({
    initialize: mockTaskServiceInitialize,
    updateAndPersistTask: mockUpdateAndPersistTask,
}))
const mockTaskGet = jest.fn()
const mockFirestoreDoc = jest.fn(() => ({ get: mockTaskGet }))
const mockFirestore = jest.fn(() => ({ doc: mockFirestoreDoc }))

jest.mock('firebase-admin', () => ({
    firestore: (...args) => mockFirestore(...args),
}))

jest.mock('../Firestore/templatesFirestore', () => ({
    getAssistantTasks: jest.fn(),
}))

jest.mock('./assistantPreConfigTaskTopic', () => ({
    generatePreConfigTaskResult: jest.fn(),
}))

jest.mock('./assistantHelper', () => ({
    getAssistantForChat: jest.fn(),
}))

jest.mock('../Utils/HelperFunctionsCloud', () => ({
    FEED_PUBLIC_FOR_ALL: 0,
    STAYWARD_COMMENT: 'STAYWARD_COMMENT',
}))

jest.mock('../Firestore/generalFirestoreCloud', () => ({
    getId: jest.fn(() => 'generated-task-1'),
}))

jest.mock('../Firestore/assistantsFirestore', () => ({
    GLOBAL_PROJECT_ID: 'global-project',
}))

jest.mock('../shared/TaskService', () => ({
    TaskService: mockTaskService,
}))

const { __private__ } = require('./assistantRecurringTasks')

describe('recurring assistant activations', () => {
    test('treats an explicitly empty activation list as paused', () => {
        expect(
            __private__.getActivatedUserIdsForTask({
                recurrence: 'daily',
                activatedUserIds: [],
                recurrenceByUser: {},
                activatorUserId: 'user-1',
                creatorUserId: 'user-1',
            })
        ).toEqual([])
    })

    test('keeps legacy schedules readable when no activation fields exist', () => {
        expect(
            __private__.getActivatedUserIdsForTask({
                recurrence: 'daily',
                activatorUserId: 'user-1',
            })
        ).toEqual(['user-1'])
    })
})

describe('recurring assistant failure scheduling', () => {
    test('records a token-ceiling failure as the weekly occurrence attempt', () => {
        const error = Object.assign(new Error('Request reached the token ceiling'), {
            code: 'OPENAI_INPUT_TOKEN_PREFLIGHT_LIMIT',
            estimatedInputTokens: 200000,
        })

        const result = __private__.buildAssistantTaskFailureUpdate({
            error,
            activatorUserId: 'user-1',
            recurrence: 'weekly',
            previousLastExecuted: 1000,
            previousLastExecutedByUser: 1000,
            attemptCompletedAt: 2000,
        })

        expect(result.isTokenCeilingFailure).toBe(true)
        expect(result.updatePayload).toEqual(
            expect.objectContaining({
                executionStatus: 'failed',
                lastExecutionCompleted: 2000,
                lastExecutionError: 'Request reached the token ceiling',
                lastExecuted: 2000,
                'lastExecutedByUser.user-1': 2000,
                'executionByUser.user-1': expect.objectContaining({
                    status: 'failed',
                    completedAt: 2000,
                }),
            })
        )
    })

    test('deactivates a one-time task after a token-ceiling attempt', () => {
        const error = Object.assign(new Error('Request reached the token ceiling'), {
            code: 'OPENAI_INPUT_TOKEN_PREFLIGHT_LIMIT',
        })

        const { updatePayload } = __private__.buildAssistantTaskFailureUpdate({
            error,
            activatorUserId: 'user-1',
            recurrence: 'once',
            attemptCompletedAt: 2000,
        })

        expect(updatePayload).toEqual(
            expect.objectContaining({
                lastExecuted: 2000,
                'lastExecutedByUser.user-1': 2000,
                completedOneOffUserIds: expect.anything(),
                activatedUserIds: expect.anything(),
                'recurrenceByUser.user-1': expect.anything(),
            })
        )
    })

    test('keeps the existing retry behavior for other failures', () => {
        const { updatePayload, isTokenCeilingFailure } = __private__.buildAssistantTaskFailureUpdate({
            error: new Error('Temporary provider failure'),
            activatorUserId: 'user-1',
            recurrence: 'weekly',
            previousLastExecuted: 1000,
            previousLastExecutedByUser: 900,
            attemptCompletedAt: 2000,
        })

        expect(isTokenCeilingFailure).toBe(false)
        expect(updatePayload).toEqual(
            expect.objectContaining({
                lastExecutionCompleted: null,
                lastExecuted: 1000,
                'lastExecutedByUser.user-1': 900,
            })
        )
    })
})

describe('recurring assistant generated task completion', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockTaskServiceInitialize.mockResolvedValue(undefined)
        mockUpdateAndPersistTask.mockResolvedValue({
            success: true,
            persisted: true,
            taskId: 'generated-task-1',
        })
        mockTaskGet.mockResolvedValue({
            exists: true,
            data: () => ({
                id: 'generated-task-1',
                name: 'Weekly Project Descriptions Update',
                userId: 'assistant-1',
                userIds: ['assistant-1'],
                done: false,
                inDone: false,
                estimations: { Open: 0 },
            }),
        })
    })

    test('marks the generated task complete through TaskService after a successful run', async () => {
        const result = await __private__.completeGeneratedAssistantTask('project-1', 'generated-task-1', 'user-1', {
            displayName: 'Karsten',
            email: 'karsten@example.com',
        })

        expect(mockFirestoreDoc).toHaveBeenCalledWith('items/project-1/tasks/generated-task-1')
        expect(mockTaskService).toHaveBeenCalledWith(
            expect.objectContaining({
                database: expect.any(Object),
                enableFeeds: true,
                enableValidation: false,
                isCloudFunction: true,
            })
        )
        expect(mockTaskServiceInitialize).toHaveBeenCalledTimes(1)
        expect(mockUpdateAndPersistTask).toHaveBeenCalledWith(
            expect.objectContaining({
                taskId: 'generated-task-1',
                projectId: 'project-1',
                completed: true,
                currentTask: expect.objectContaining({
                    id: 'generated-task-1',
                    done: false,
                    inDone: false,
                }),
                feedUser: expect.objectContaining({
                    uid: 'user-1',
                    displayName: 'Karsten',
                }),
            }),
            expect.objectContaining({
                projectId: 'project-1',
                userId: 'user-1',
            }),
            expect.objectContaining({ projectId: 'project-1' })
        )
        expect(result).toEqual(expect.objectContaining({ success: true, persisted: true }))
    })

    test('does not write an already completed generated task again', async () => {
        mockTaskGet.mockResolvedValue({
            exists: true,
            data: () => ({ done: true, inDone: true }),
        })

        const result = await __private__.completeGeneratedAssistantTask('project-1', 'generated-task-1', 'user-1')

        expect(mockTaskService).not.toHaveBeenCalled()
        expect(result).toEqual(
            expect.objectContaining({
                success: true,
                persisted: false,
                alreadyCompleted: true,
            })
        )
    })

    test('only finalizes generated tasks for successful assistant results', async () => {
        const completeTask = jest.fn().mockResolvedValue({ success: true })
        const input = {
            taskResult: { success: true },
            projectId: 'project-1',
            generatedTaskId: 'generated-task-1',
            activatorUserId: 'user-1',
            activatorData: { name: 'Karsten' },
        }

        await expect(__private__.finalizeGeneratedAssistantTask(input, completeTask)).resolves.toEqual({
            success: true,
        })
        expect(completeTask).toHaveBeenCalledWith('project-1', 'generated-task-1', 'user-1', input.activatorData)
    })

    test('keeps the generated task open when assistant execution is unsuccessful', async () => {
        const completeTask = jest.fn()

        await expect(
            __private__.finalizeGeneratedAssistantTask(
                {
                    taskResult: { success: false },
                    projectId: 'project-1',
                    generatedTaskId: 'generated-task-1',
                    activatorUserId: 'user-1',
                    activatorData: {},
                },
                completeTask
            )
        ).rejects.toThrow('did not return a successful execution result')
        expect(completeTask).not.toHaveBeenCalled()
    })

    test('inherits the current assistant model instead of a legacy copied task model', () => {
        expect(
            __private__.buildRecurringTaskAiSettings(
                {
                    aiModel: 'MODEL_GPT5_5',
                    aiTemperature: 'TEMPERATURE_LOW',
                },
                {
                    uid: 'assistant-1',
                    model: 'MODEL_GPT6_SOL',
                    temperature: 'TEMPERATURE_NORMAL',
                    reasoningEffort: 'max',
                    instructions: 'Assistant instructions',
                    displayName: 'Anna',
                    allowedTools: ['get_tasks'],
                },
                'assistant-1'
            )
        ).toEqual({
            model: 'MODEL_GPT6_SOL',
            temperature: 'TEMPERATURE_NORMAL',
            reasoningEffort: 'max',
            systemMessage: 'Assistant instructions',
            assistantDisplayName: 'Anna',
            assistantUid: 'assistant-1',
            allowedTools: ['get_tasks'],
        })
    })

    test('uses a deliberately saved recurring-task model override', () => {
        const settings = __private__.buildRecurringTaskAiSettings(
            { aiModelOverride: 'MODEL_GPT6_LUNA' },
            { model: 'MODEL_GPT6_SOL' },
            'assistant-1'
        )

        expect(settings.model).toBe('MODEL_GPT6_LUNA')
    })

    test('uses a deliberately saved recurring-task reasoning effort override', () => {
        expect(
            __private__.buildRecurringTaskAiSettings(
                { aiReasoningEffort: 'low' },
                { reasoningEffort: 'max' },
                'assistant-1'
            ).reasoningEffort
        ).toBe('low')

        expect(
            __private__.buildRecurringTaskAiSettings(
                { aiReasoningEffort: null },
                { reasoningEffort: 'max' },
                'assistant-1'
            ).reasoningEffort
        ).toBeNull()
    })
})

describe('resolveActivationProjectId (security audit 2026-11)', () => {
    const { resolveActivationProjectId } = __private__

    it("runs a user's activation in the project that user recorded for it", () => {
        expect(
            resolveActivationProjectId(
                { activatedInProjectIdByUser: { victim: 'victim-project' }, activatedInProjectId: 'other' },
                'p1',
                'victim'
            )
        ).toBe('victim-project')
    })

    it("never runs a project's task in a project a co-member wrote into the shared field", () => {
        expect(resolveActivationProjectId({ activatedInProjectId: 'q1' }, 'p1', 'victim')).toBe('p1')
    })

    it('keeps the shared field for legacy activations of the global catalog', () => {
        expect(resolveActivationProjectId({ activatedInProjectId: 'p2' }, 'global-project', 'user1')).toBe('p2')
    })
})

describe('a scheduled run files its task under the scheduled task goal', () => {
    const P = 'p1'
    const runGoalDocs = scheduledTask => {
        const docs = new Map([
            [
                `assistantTasks/${P}/a1/t1`,
                { id: 't1', name: 'Daily growth discovery', prompt: 'Find prospects.', ...scheduledTask },
            ],
            [`goals/${P}/items/g1`, { extendedName: 'Pick the winning segment', isPublicFor: [0], lockKey: '' }],
            ['users/karsten', { name: 'Karsten' }],
        ])
        const ref = path => ({
            get: async () => ({ exists: docs.has(path), data: () => docs.get(path) }),
            set: async data => docs.set(path, data),
            update: async data => docs.set(path, { ...(docs.get(path) || {}), ...data }),
        })
        const batch = () => ({ set: () => {}, update: () => {}, delete: () => {}, commit: async () => {} })
        return { doc: ref, batch, collection: name => ({ doc: id => ref(`${name}/${id}`) }) }
    }

    const createRun = async scheduledTask => {
        const createAndPersistTask = jest.fn(async params => ({ success: true, taskId: params.taskId }))
        mockTaskService.mockImplementationOnce(() => ({ initialize: jest.fn(), createAndPersistTask }))
        const db = runGoalDocs(scheduledTask)
        mockFirestore.mockImplementation(() => db)
        try {
            await __private__.ensureTaskChatExists(P, 't1', 'a1', 'Find prospects.', 'karsten')
        } finally {
            mockFirestore.mockImplementation(() => ({ doc: mockFirestoreDoc }))
        }
        return createAndPersistTask.mock.calls[0][0]
    }

    test('the created task carries the goal and is kept out of automatic goal routing', async () => {
        const params = await createRun({ parentGoalId: 'g1' })
        expect(params).toMatchObject({
            name: 'Daily growth discovery',
            parentGoalId: 'g1',
            parentGoalIsPublicFor: [0],
            skipAutomaticGoalRouting: true,
        })
    })

    test('a task without a goal is created exactly as before', async () => {
        const params = await createRun({})
        expect(params).not.toHaveProperty('parentGoalId')
        expect(params).not.toHaveProperty('skipAutomaticGoalRouting')
    })
})

describe('recurring scan trace logging (AT-3234)', () => {
    const { shouldExecuteTask } = require('./assistantRecurringTasks')
    const savedFlag = process.env.ALLDONE_DEBUG_LOGS
    let logSpy

    // Daily at 11:30 (UTC+1), last run yesterday morning, checked mid-morning today: not due yet.
    const task = {
        id: 'task-trace',
        name: 'Daily digest',
        startDate: Date.parse('2025-01-01T10:30:00Z'),
        startTime: '11:30',
        recurrence: 'daily',
        lastExecuted: Date.now() - 60 * 60 * 1000,
        userTimezone: 1,
    }
    const userCache = new Map([['user-1', { timezone: 1 }]])

    beforeEach(() => {
        delete process.env.ALLDONE_DEBUG_LOGS
        logSpy = jest.spyOn(console, 'log').mockImplementation(() => {})
    })

    afterEach(() => {
        logSpy.mockRestore()
        if (savedFlag === undefined) delete process.env.ALLDONE_DEBUG_LOGS
        else process.env.ALLDONE_DEBUG_LOGS = savedFlag
    })

    test('a task that is not due writes no per-task trace by default', async () => {
        const result = await shouldExecuteTask(task, 'project-1', userCache, { targetUserId: 'user-1' })

        expect(result).toBe(false)
        expect(logSpy).not.toHaveBeenCalled()
    })

    test('ALLDONE_DEBUG_LOGS=recurringTasks restores the timing traces', async () => {
        process.env.ALLDONE_DEBUG_LOGS = 'recurringTasks'

        await shouldExecuteTask(task, 'project-1', userCache, { targetUserId: 'user-1' })

        const messages = logSpy.mock.calls.map(call => call[0])
        expect(messages).toEqual(
            expect.arrayContaining([
                'Initial task timing check:',
                'Detailed timing comparison:',
                'Recurring task waiting for next execution window:',
                '[getNextExecutionTime] Inputs:',
            ])
        )
    })
})
