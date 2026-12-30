import { markObjectUpdatesAsRead } from './objectUpdatesRead'
import { queueObjectActivityFeedUnreadClear } from './activityFeedReadState'

let mockUser
const mockCommit = jest.fn()
const mockDb = { name: 'db' }

jest.mock('../../../redux/store', () => ({ __esModule: true, default: { getState: () => ({ loggedUser: mockUser }) } }))
jest.mock('../firestore', () => ({ getDb: () => mockDb }))
jest.mock('../offlineWriteAck', () => ({ awaitWriteAck: jest.fn(write => write) }))
jest.mock('../../../functions/BatchWrapper/batchWrapper', () => ({
    BatchWrapper: jest.fn(() => ({ commit: mockCommit })),
}))
jest.mock('./activityFeedReadState', () => ({ queueObjectActivityFeedUnreadClear: jest.fn() }))

describe('markObjectUpdatesAsRead', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockUser = { uid: 'user-1' }
        mockCommit.mockResolvedValue(undefined)
    })

    it('clears the object for the signed-in user in one batch', async () => {
        await markObjectUpdatesAsRead('p1', 'task-1', ['tasks'])
        expect(queueObjectActivityFeedUnreadClear.mock.calls).toEqual([
            [mockDb, expect.anything(), { projectId: 'p1', userId: 'user-1', objectType: 'tasks', objectId: 'task-1' }],
        ])
        expect(mockCommit).toHaveBeenCalledTimes(1)
    })

    it('writes nothing without a user, an object or an unread type', async () => {
        await markObjectUpdatesAsRead('p1', 'task-1', [])
        await markObjectUpdatesAsRead('p1', '', ['tasks'])
        mockUser = null
        await markObjectUpdatesAsRead('p1', 'task-1', ['tasks'])
        expect(mockCommit).not.toHaveBeenCalled()
    })

    it('reports a refused write to its caller', async () => {
        mockCommit.mockRejectedValue(new Error('denied'))
        await expect(markObjectUpdatesAsRead('p1', 'task-1', ['tasks'])).rejects.toThrow('denied')
    })
})
