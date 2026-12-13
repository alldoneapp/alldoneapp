import { count, FieldPath, getAggregateFromServer, sum } from 'firebase/firestore'

import store from '../../../redux/store'
import { getDb } from '../firestore'
import { getMilestoneTasksStatistics } from './milestoneStatistics'

jest.mock('firebase/firestore', () => ({
    count: jest.fn(() => ({ kind: 'count' })),
    sum: jest.fn(field => ({ kind: 'sum', field })),
    FieldPath: jest.fn(function FieldPath(...segments) {
        this.segments = segments
    }),
    getAggregateFromServer: jest.fn(),
}))
jest.mock('../firestore', () => ({ getDb: jest.fn() }))
jest.mock('../../../redux/store', () => ({
    __esModule: true,
    default: { getState: jest.fn() },
}))

const aggregateSnapshot = data => ({ data: () => data })

describe('milestone task statistics', () => {
    let collection
    let where
    let delegate

    beforeEach(() => {
        jest.clearAllMocks()
        Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
        store.getState.mockReturnValue({ loggedUser: { uid: 'user-1', isAnonymous: false } })

        delegate = { id: 'compat-delegate' }
        const chain = { _delegate: delegate }
        where = jest.fn(() => chain)
        chain.where = where
        collection = jest.fn(() => chain)
        getDb.mockReturnValue({ collection })
        getAggregateFromServer.mockResolvedValue(aggregateSnapshot({ tasksAmount: 7, storyPointsAmount: 13 }))
    })

    it('counts and sums on the server instead of downloading the tasks', async () => {
        await expect(getMilestoneTasksStatistics('project-1', 100, 200, false)).resolves.toEqual({
            tasksAmount: 7,
            storyPointsAmount: 13,
        })

        expect(collection).toHaveBeenCalledWith('items/project-1/tasks')
        expect(where.mock.calls).toEqual([
            ['readerIds', 'array-contains', 'user-1'],
            ['dueDate', '>', 100],
            ['dueDate', '<=', 200],
            ['done', '==', false],
            ['parentId', '==', null],
        ])
        // The compat client's own delegate, never a second Firestore instance.
        expect(getAggregateFromServer).toHaveBeenCalledWith(delegate, {
            tasksAmount: { kind: 'count' },
            storyPointsAmount: { kind: 'sum', field: expect.any(FieldPath) },
        })
        expect(count).toHaveBeenCalledTimes(1)
        // Story points are the open-step estimation, stored under the map key "-1".
        expect(sum.mock.calls[0][0].segments).toEqual(['estimations', '-1'])
    })

    it('uses the public projection sentinel for anonymous viewers', async () => {
        store.getState.mockReturnValue({ loggedUser: { uid: 'anonymous-user', isAnonymous: true } })

        await getMilestoneTasksStatistics('project-1', 0, 200, true)

        expect(where).toHaveBeenCalledWith('readerIds', 'array-contains', 0)
    })

    it('reports zero story points when no task carries an estimation', async () => {
        getAggregateFromServer.mockResolvedValue(aggregateSnapshot({ tasksAmount: 2, storyPointsAmount: null }))

        await expect(getMilestoneTasksStatistics('project-1', 0, 200, false)).resolves.toEqual({
            tasksAmount: 2,
            storyPointsAmount: 0,
        })
    })

    it('fails fast offline instead of waiting for a server that cannot answer', async () => {
        Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })

        await expect(getMilestoneTasksStatistics('project-1', 0, 200, false)).rejects.toMatchObject({
            code: 'offline',
        })
        expect(getAggregateFromServer).not.toHaveBeenCalled()
    })
})
