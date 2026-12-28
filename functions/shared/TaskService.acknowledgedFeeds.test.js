const mockCreateTaskCreatedFeed = jest.fn(async () => {})
const mockTryAddFollower = jest.fn(async () => {})

jest.mock('firebase-admin', () => ({}))
jest.mock('../GlobalState/globalState', () => ({ loadFeedsGlobalState: jest.fn() }))
jest.mock('../BatchWrapper/batchWrapper', () => ({
    BatchWrapper: jest.fn().mockImplementation(() => ({ setProjectContext: jest.fn(), commit: jest.fn() })),
}))
jest.mock('../Feeds/tasksFeeds', () => ({ createTaskCreatedFeed: (...args) => mockCreateTaskCreatedFeed(...args) }))
jest.mock('../Followers/followerHelper', () => ({ tryAddFollower: (...args) => mockTryAddFollower(...args) }))
jest.mock('../Feeds/globalFeedsHelper', () => ({ cleanGlobalFeeds: jest.fn() }))

const { TaskService } = require('./TaskService')

// AT-3327: create_task passes the user who typed the request as acknowledged; every feed the new
// task gets on creation (created + started following) must carry it, or the task still counts as
// one unread object in their Updates badge.
describe('TaskService passes acknowledged users to the creation feeds', () => {
    let written
    const database = {
        doc: path => ({
            get: async () => ({
                exists: path === 'projects/p1',
                data: () => ({ userIds: ['user-1', 'user-2'] }),
            }),
        }),
        collection: () => ({ doc: id => ({ set: async data => (written[id] = data) }) }),
    }
    const service = async () => {
        const instance = new TaskService({
            database,
            enableFeeds: true,
            enableValidation: false,
            isCloudFunction: true,
            idGenerator: () => 'task-1',
        })
        await instance.initialize()
        return instance
    }
    const create = async extra =>
        (await service()).createAndPersistTask(
            {
                name: 'Check notifications',
                userId: 'user-1',
                creatorId: 'user-1',
                projectId: 'p1',
                feedUser: { uid: 'anna', id: 'anna', displayName: 'Anna' },
                ...extra,
            },
            { userId: 'user-1', projectId: 'p1' }
        )

    beforeEach(() => {
        written = {}
        jest.clearAllMocks()
    })

    test('the requester is acknowledged on the created and on every followed feed, never stored on the task', async () => {
        await create({ feedAcknowledgedUserIds: ['user-1'] })

        expect(written['task-1']).toBeDefined()
        expect(written['task-1']).not.toHaveProperty('feedAcknowledgedUserIds')
        expect(mockCreateTaskCreatedFeed).toHaveBeenCalledTimes(1)
        expect(mockCreateTaskCreatedFeed.mock.calls[0][6]).toEqual(
            expect.objectContaining({
                feedCreator: expect.objectContaining({ uid: 'anna' }),
                acknowledgedUserIds: ['user-1'],
            })
        )
        const followers = mockTryAddFollower.mock.calls.map(([, followData]) => followData.feedUser.uid)
        expect(followers).toEqual(expect.arrayContaining(['anna', 'user-1']))
        mockTryAddFollower.mock.calls.forEach(([, followData]) => {
            expect(followData.feedContextOverrides).toEqual({ acknowledgedUserIds: ['user-1'] })
        })
    })

    test('without an acknowledgement nothing changes (automation, suggestions, MCP)', async () => {
        await create()

        expect(mockCreateTaskCreatedFeed.mock.calls[0][6]).not.toHaveProperty('acknowledgedUserIds')
        mockTryAddFollower.mock.calls.forEach(([, followData]) => {
            expect(followData.feedContextOverrides).toEqual({})
        })
    })
})
