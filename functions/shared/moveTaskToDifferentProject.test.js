'use strict'

jest.mock('firebase-admin', () => ({
    firestore: {
        FieldValue: { arrayUnion: value => ({ arrayUnion: value }) },
    },
}))

const { moveTaskToDifferentProject, prepareManualTaskMove } = require('./moveTaskToDifferentProject')

function createMoveDatabase(initial) {
    const state = new Map(Object.entries(initial))
    const operations = []
    const snapshot = value => ({ exists: value !== undefined, data: () => value })
    const doc = path => ({
        path,
        get: jest.fn(async () => snapshot(state.get(path))),
        set: jest.fn(async (data, options) => {
            operations.push(`set:${path}`)
            state.set(path, options?.merge ? { ...(state.get(path) || {}), ...data } : data)
        }),
        update: jest.fn(async data => {
            operations.push(`update:${path}`)
            if (!state.has(path)) throw new Error('not found')
            state.set(path, { ...state.get(path), ...data })
        }),
        delete: jest.fn(async () => {
            operations.push(`delete:${path}`)
            state.delete(path)
        }),
    })
    const database = {
        doc: jest.fn(doc),
        batch: jest.fn(() => ({
            set: (ref, data, options) => {
                operations.push(`batch-set:${ref.path}`)
                state.set(ref.path, options?.merge ? { ...(state.get(ref.path) || {}), ...data } : data)
            },
            commit: jest.fn(async () => operations.push('batch-commit')),
        })),
    }
    return { database, operations, state }
}

describe('prepareManualTaskMove', () => {
    const baseTask = {
        id: 'task-1',
        projectId: 'project-a',
        userId: 'owner-1',
        userIds: ['owner-1', 'reviewer-1'],
        creatorId: 'creator-1',
        currentReviewerId: 'reviewer-1',
        stepHistory: [-1, 'review'],
        observersIds: ['observer-1'],
        dueDateByObserversIds: { 'observer-1': 123 },
        estimationsByObserverIds: { 'observer-1': 30 },
        parentGoalId: 'goal-1',
        parentGoalIsPublicFor: [0],
        lockKey: 'goal-key',
        goalSuggestion: {
            goalId: 'goal-1',
            status: 'auto_assigned',
            projectId: 'project-a',
            claimId: 'source-claim',
        },
        isPublicFor: [0],
        sortIndex: 1,
        done: false,
        subtaskIds: ['subtask-1'],
    }

    it('matches the manual client move reset while keeping the owner present in the target', () => {
        const moved = prepareManualTaskMove({
            task: baseTask,
            rootTask: baseTask,
            isRootTask: true,
            sourceProjectId: 'project-a',
            targetProjectId: 'project-b',
            targetProjectUserIds: ['owner-1', 'creator-1'],
            actorId: 'actor-1',
            requestId: 'request-1',
            timestamp: 1000,
        })

        expect(moved).toMatchObject({
            projectId: 'project-b',
            userId: 'owner-1',
            userIds: ['owner-1'],
            currentReviewerId: 'owner-1',
            stepHistory: [-1],
            observersIds: [],
            dueDateByObserversIds: {},
            estimationsByObserverIds: {},
            parentGoalId: null,
            parentGoalIsPublicFor: null,
            lockKey: '',
            goalSuggestion: null,
            creatorId: 'creator-1',
            sortIndex: 1000,
            projectMove: { requestId: 'request-1', status: 'moving' },
        })
    })

    it('reassigns an owner missing from the target and pins calendar routing with feedback', () => {
        const task = {
            ...baseTask,
            isPublicFor: ['owner-1'],
            calendarData: { originalProjectId: 'calendar-home', projectRouting: { chosenProjectId: 'project-a' } },
        }
        const moved = prepareManualTaskMove({
            task,
            rootTask: task,
            isRootTask: true,
            sourceProjectId: 'project-a',
            targetProjectId: 'project-b',
            targetProjectUserIds: [],
            actorId: 'actor-1',
            requestId: 'request-1',
            timestamp: 1000,
        })

        expect(moved.userId).toBe('actor-1')
        expect(moved.isPublicFor).toEqual(['owner-1', 'actor-1'])
        expect(moved.creatorId).toBe('actor-1')
        expect(moved.calendarData).toMatchObject({
            pinnedToProjectId: 'project-b',
            projectRoutingFeedback: {
                feedbackId: 'request-1',
                requestedByUserId: 'actor-1',
                syncProjectId: 'calendar-home',
                movedFromProjectId: 'project-a',
                movedToProjectId: 'project-b',
            },
        })
    })

    it('promotes a moved subtask to a root task', () => {
        const task = { ...baseTask, parentId: 'parent-1', isSubtask: true, done: true, completed: null }
        const moved = prepareManualTaskMove({
            task,
            rootTask: task,
            isRootTask: true,
            sourceProjectId: 'project-a',
            targetProjectId: 'project-b',
            targetProjectUserIds: ['owner-1'],
            actorId: 'actor-1',
            requestId: 'request-1',
            timestamp: 1000,
        })

        expect(moved).toMatchObject({
            parentId: null,
            isSubtask: false,
            parentDone: false,
            inDone: true,
            completed: 1000,
        })
    })

    it('keeps tasks attached when they move as part of a goal', () => {
        const moved = prepareManualTaskMove({
            task: baseTask,
            rootTask: baseTask,
            isRootTask: true,
            sourceProjectId: 'project-a',
            targetProjectId: 'project-b',
            targetProjectUserIds: ['owner-1'],
            actorId: 'actor-1',
            requestId: 'request-1',
            timestamp: 1000,
            targetGoal: { id: 'goal-1', isPublicFor: ['owner-1'], lockKey: 'target-lock' },
        })

        expect(moved).toMatchObject({
            parentGoalId: 'goal-1',
            parentGoalIsPublicFor: ['owner-1'],
            lockKey: 'target-lock',
            goalSuggestion: baseTask.goalSuggestion,
        })
    })
})

describe('moveTaskToDifferentProject manual orchestration', () => {
    it('copies task data and linked history before deleting the source', async () => {
        const sourcePath = 'items/project-a/tasks/task-1'
        const subtaskPath = 'items/project-a/tasks/subtask-1'
        const { database, operations, state } = createMoveDatabase({
            [sourcePath]: {
                id: 'task-1',
                userId: 'user-1',
                creatorId: 'user-1',
                isPublicFor: [0],
                subtaskIds: ['subtask-1'],
                created: 10,
                goalSuggestion: {
                    goalId: 'source-goal',
                    status: 'dismissed',
                    projectId: 'project-a',
                    claimId: 'source-claim',
                },
            },
            [subtaskPath]: {
                id: 'subtask-1',
                userId: 'user-1',
                creatorId: 'user-1',
                isPublicFor: [0],
                subtaskIds: [],
                parentId: 'task-1',
            },
            'followers/project-a/tasks/task-1': { usersFollowing: ['user-1'] },
        })
        const moveManualChat = jest.fn(async ({ objectId }) => operations.push(`chat:${objectId}`))
        const copyInnerFeeds = jest.fn(async (_admin, _source, _target, _type, id) => operations.push(`feeds:${id}`))

        const result = await moveTaskToDifferentProject({
            database,
            sourceProjectId: 'project-a',
            targetProjectId: 'project-b',
            taskId: 'task-1',
            editorId: 'user-1',
            manual: true,
            requestId: 'request-1',
            sourceProject: { id: 'project-a', name: 'Inbox' },
            targetProject: { id: 'project-b', name: 'Product', userIds: ['user-1'] },
            moveManualChat,
            copyInnerFeeds,
        })

        expect(result).toMatchObject({ moved: true, movedTaskCount: 2 })
        expect(state.get('items/project-b/tasks/task-1')).toMatchObject({
            projectId: 'project-b',
            goalSuggestion: null,
            projectMove: { requestId: 'request-1', status: 'completed' },
        })
        expect(state.get('items/project-b/tasks/subtask-1')).toMatchObject({
            projectId: 'project-b',
            parentId: 'task-1',
        })
        expect(operations.indexOf('chat:task-1')).toBeLessThan(operations.indexOf(`delete:${sourcePath}`))
        expect(operations.indexOf('feeds:task-1')).toBeLessThan(operations.indexOf(`delete:${sourcePath}`))
        expect(moveManualChat).toHaveBeenCalledTimes(2)
        expect(copyInnerFeeds).toHaveBeenCalledTimes(2)
    })

    it('treats a retry after source deletion as already completed', async () => {
        const { database } = createMoveDatabase({
            'items/project-b/tasks/task-1': { id: 'task-1', projectMove: { requestId: 'request-1' } },
        })

        await expect(
            moveTaskToDifferentProject({
                database,
                sourceProjectId: 'project-a',
                targetProjectId: 'project-b',
                taskId: 'task-1',
                requestId: 'request-1',
                manual: true,
            })
        ).resolves.toMatchObject({ moved: false, reason: 'already_moved' })
    })
})

describe('moveTaskToDifferentProject assistant orchestration', () => {
    it('clears source Goal routing state so the destination create trigger re-evaluates the task', async () => {
        const { database, state } = createMoveDatabase({
            'items/project-a/tasks/task-1': {
                id: 'task-1',
                name: 'Prepare launch plan',
                userId: 'user-1',
                creatorId: 'user-1',
                parentGoalId: 'source-goal',
                parentGoalIsPublicFor: [0],
                lockKey: 'source-goal-lock',
                goalSuggestion: {
                    goalId: 'source-goal',
                    status: 'auto_assigned',
                    projectId: 'project-a',
                    claimId: 'source-claim',
                },
                subtaskIds: [],
            },
        })

        await moveTaskToDifferentProject({
            database,
            sourceProjectId: 'project-a',
            targetProjectId: 'project-b',
            taskId: 'task-1',
            editorId: 'user-1',
            copyChat: jest.fn(async () => {}),
            copyInnerFeeds: jest.fn(async () => {}),
        })

        expect(state.get('items/project-b/tasks/task-1')).toMatchObject({
            parentGoalId: null,
            parentGoalIsPublicFor: null,
            lockKey: '',
            goalSuggestion: null,
        })
    })
})

// AT-3220: the assistant moved a task standing on "Build with AI" from Alldone Product to Alldone
// Team. The step id belongs to the owner's Product workflow, so in Team the task stood on an
// "Unknown step" that neither the workflow nor a VM request could move on from.
describe('moveTaskToDifferentProject assistant move and the workflow position', () => {
    const workflowTask = {
        id: 'task-1',
        name: 'Fix dark mode',
        userId: 'user-1',
        userIds: ['user-1', 'assistant-1'],
        creatorId: 'user-1',
        currentReviewerId: 'user-1',
        stepHistory: [-1, 'product-build'],
        vmInteractionWorkflowStep: { reason: 'interaction', displacedReviewerId: 'assistant-1' },
        workflowAiStatus: { stepId: 'product-build', status: 'awaiting_vm' },
        subtaskIds: [],
    }
    const move = database =>
        moveTaskToDifferentProject({
            database,
            sourceProjectId: 'project-a',
            targetProjectId: 'project-b',
            taskId: 'task-1',
            editorId: 'user-1',
            copyChat: jest.fn(async () => {}),
            copyInnerFeeds: jest.fn(async () => {}),
        })

    it('starts the task Open when the target workflow lacks its step', async () => {
        const { database, state } = createMoveDatabase({
            'items/project-a/tasks/task-1': workflowTask,
            'users/user-1': { workflow: { 'project-a': { 'product-build': {} }, 'project-b': { 'team-build': {} } } },
        })

        await move(database)

        expect(state.get('items/project-b/tasks/task-1')).toMatchObject({
            stepHistory: [-1],
            userIds: ['user-1'],
            currentReviewerId: 'user-1',
            vmInteractionWorkflowStep: null,
            workflowAiStatus: null,
        })
    })

    it('keeps the position when the target workflow has the same step', async () => {
        const { database, state } = createMoveDatabase({
            'items/project-a/tasks/task-1': workflowTask,
            'users/user-1': { workflow: { 'project-b': { 'product-build': {} } } },
        })

        await move(database)

        expect(state.get('items/project-b/tasks/task-1')).toMatchObject({
            stepHistory: [-1, 'product-build'],
            userIds: ['user-1', 'assistant-1'],
            workflowAiStatus: { stepId: 'product-build' },
        })
    })

    it('keeps a done task done', async () => {
        const { database, state } = createMoveDatabase({
            'items/project-a/tasks/task-1': { ...workflowTask, done: true, currentReviewerId: -2 },
        })

        await move(database)

        expect(state.get('items/project-b/tasks/task-1')).toMatchObject({
            done: true,
            stepHistory: [-1],
            currentReviewerId: -2,
        })
    })
})

test('assistant chat migration failure preserves the source task and conversation', async () => {
    const { database, state } = createMoveDatabase({
        'items/project-a/tasks/task-1': { id: 'task-1', name: 'Task', subtaskIds: [] },
    })
    await expect(
        moveTaskToDifferentProject({
            database,
            sourceProjectId: 'project-a',
            targetProjectId: 'project-b',
            taskId: 'task-1',
            copyChat: async () => {
                throw new Error('chat migration failed')
            },
            copyInnerFeeds: jest.fn(),
        })
    ).rejects.toThrow('chat migration failed')
    expect(state.has('items/project-a/tasks/task-1')).toBe(true)
})

// MCP feed parity: contacts and moves
describe('moveTaskToDifferentProject from update_task (assistant or MCP)', () => {
    const mcpActor = { uid: 'user-1', displayName: 'Karsten', via: 'mcp', viaClient: 'Claude' }
    const initialState = () => ({
        'items/project-a/tasks/task-1': {
            id: 'task-1',
            name: 'Prepare launch plan',
            userId: 'user-1',
            creatorId: 'user-1',
            isPublicFor: [0, 'user-1'],
            subtaskIds: [],
        },
        'projects/project-a': { name: 'Inbox', color: '#111111', userIds: ['user-1'] },
        'projects/project-b': { name: 'Product', color: '#222222', userIds: ['user-1'] },
        'followers/project-a/tasks/task-1': { usersFollowing: ['user-2'] },
    })
    const toolMove = (database, extra = {}) =>
        moveTaskToDifferentProject({
            database,
            sourceProjectId: 'project-a',
            targetProjectId: 'project-b',
            taskId: 'task-1',
            editorId: 'user-1',
            requestId: 'request-9',
            copyChat: jest.fn(async () => {}),
            copyInnerFeeds: jest.fn(async () => {}),
            ...extra,
        })

    it('writes the "moved to" and "moved from" entries with the actor and the MCP marker', async () => {
        const { database, state, operations } = createMoveDatabase(initialState())

        await toolMove(database, { feedUser: mcpActor })

        expect(state.get('projectsInnerFeeds/project-a/tasks/task-1/feeds/request-9-to')).toMatchObject({
            type: 17,
            creatorId: 'user-1',
            objectId: 'task-1',
            isPublicFor: [0, 'user-1'],
            projectName: 'Product',
            projectColor: '#222222',
            changeDirection: 'to',
            via: 'mcp',
            viaClient: 'Claude',
        })
        expect(state.get('projectsInnerFeeds/project-b/tasks/task-1/feeds/request-9-from')).toMatchObject({
            type: 18,
            projectName: 'Inbox',
            projectColor: '#111111',
            changeDirection: 'from',
            via: 'mcp',
        })
        expect(state.get('feedsStore/project-a/all/request-9-to')).toMatchObject({ type: 17 })
        expect(state.get('feedsStore/project-a/user-2/feeds/followed/request-9-to')).toMatchObject({ type: 17 })
        expect(state.get('feedsStore/project-b/all/request-9-from')).toMatchObject({ type: 18 })
        expect(operations.indexOf('batch-commit')).toBeLessThan(
            operations.indexOf('delete:items/project-a/tasks/task-1')
        )
        // The assistant move semantics stay: no owner or privacy reset, no manual-move state.
        expect(state.get('items/project-b/tasks/task-1')).toMatchObject({
            userId: 'user-1',
            isPublicFor: [0, 'user-1'],
        })
        expect(state.get('items/project-b/tasks/task-1')).not.toHaveProperty('projectMove')
    })

    it('an assistant actor gets no MCP marker', async () => {
        const { database, state } = createMoveDatabase(initialState())

        await toolMove(database, { feedUser: { uid: 'assistant-1', displayName: 'Anna' } })

        const toFeed = state.get('projectsInnerFeeds/project-a/tasks/task-1/feeds/request-9-to')
        expect(toFeed.creatorId).toBe('assistant-1')
        expect(toFeed).not.toHaveProperty('via')
    })

    it('a failing feed write is logged and the move still completes', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        const { database, state } = createMoveDatabase(initialState())
        database.batch = jest.fn(() => ({
            set: () => {},
            commit: jest.fn(async () => {
                throw new Error('feed store down')
            }),
        }))

        await expect(toolMove(database, { feedUser: mcpActor })).resolves.toMatchObject({ moved: true })
        expect(state.has('items/project-a/tasks/task-1')).toBe(false)
        expect(warn).toHaveBeenCalledWith(
            'Task move: failed to write the moved-task feeds',
            expect.objectContaining({ error: 'feed store down' })
        )
        warn.mockRestore()
    })

    it('a move without a feedUser writes no entry, as before', async () => {
        const { database, state } = createMoveDatabase(initialState())

        await toolMove(database)

        expect([...state.keys()].filter(key => key.includes('Feeds') || key.startsWith('feedsStore'))).toEqual([])
    })
})
