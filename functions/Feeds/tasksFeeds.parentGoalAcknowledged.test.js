const mockProccessFeed = jest.fn(async () => {})

jest.mock('./globalFeedsHelper', () => ({
    ...jest.requireActual('./globalFeedsHelper'),
    loadFeedObject: jest.fn(async () => ({ isPublicFor: [0], parentId: null })),
    proccessFeed: (...args) => mockProccessFeed(...args),
}))
jest.mock('../Firestore/generalFirestoreCloud', () => ({ getId: () => 'feed-1' }))

const { createTaskParentGoalChangedFeed } = require('./tasksFeeds')

// AT-3327: the automatic goal routing passes the task's creator as acknowledged.
describe('createTaskParentGoalChangedFeed', () => {
    beforeEach(() => mockProccessFeed.mockClear())

    test('forwards the acknowledged users and keeps the global feed creator', async () => {
        await createTaskParentGoalChangedFeed('p1', 'goal-1', null, 'task-1', true, {}, { uid: 'anna' }, true, {
            feedId: 'goal-routing-claim',
            acknowledgedUserIds: ['user-1'],
        })

        const args = mockProccessFeed.mock.calls[0]
        expect(args[6]).toBe('goal-routing-claim')
        expect(args[10]).toBe(true)
        expect(args[11]).toEqual({ acknowledgedUserIds: ['user-1'] })
    })

    test('a manual goal change keeps the default context', async () => {
        await createTaskParentGoalChangedFeed('p1', 'goal-1', 'goal-0', 'task-1', false, {}, { uid: 'user-1' }, true)

        expect(mockProccessFeed.mock.calls[0][11]).toEqual({})
    })
})
