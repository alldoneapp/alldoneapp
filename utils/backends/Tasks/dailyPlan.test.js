const mockDocs = {}
const mockGet = jest.fn(path =>
    mockDocs[path] instanceof Error
        ? Promise.reject(mockDocs[path])
        : Promise.resolve({ exists: !!mockDocs[path], data: () => mockDocs[path] })
)
// Statistics documents per collection path; an Error is a collection that cannot be read.
const mockStatistics = {}
const mockQuery = (path, bounds = []) => ({
    where: (field, operator, value) => mockQuery(path, [...bounds, [field, operator, value]]),
    get: async () => {
        const docs = mockStatistics[path] || []
        if (docs instanceof Error) throw docs
        const inside = ({ day }) =>
            bounds.every(([, operator, value]) => (operator === '>=' ? day >= value : day <= value))
        return docs.filter(inside).map(data => ({ data: () => data }))
    },
})
jest.mock('../firestore', () => ({
    getDb: () => ({ doc: path => ({ get: () => mockGet(path) }), collection: path => mockQuery(path) }),
    runHttpsCallableFunction: jest.fn(),
}))

import { runHttpsCallableFunction } from '../firestore'
import { applyDailyPlan, loadDoneTasksByDay, loadTodayInboxDay } from './dailyPlan'

const NOW = new Date(2026, 11, 21, 0, 20).getTime()
const TODAY = 'users/u1/inboxDays/2026-12-21'
const YESTERDAY = 'users/u1/inboxDays/2026-12-20'

describe('loadTodayInboxDay', () => {
    beforeEach(() => Object.keys(mockDocs).forEach(key => delete mockDocs[key]))

    it("returns today's record without reading yesterday's", async () => {
        mockDocs[TODAY] = { tasks: [], predictionDays: 9 }
        mockGet.mockClear()
        expect(await loadTodayInboxDay('u1', NOW)).toBe(mockDocs[TODAY])
        expect(mockGet).toHaveBeenCalledTimes(1)
    })

    it('a new user has 0 measured days', async () => {
        expect(await loadTodayInboxDay('u1', NOW)).toEqual({ tasks: [], predictionDays: 0 })
    })

    it("before today is recorded it takes the days from yesterday's record, without its tasks", async () => {
        mockDocs[YESTERDAY] = { tasks: [{ key: 'p:t' }], predictionDays: 23 }
        expect(await loadTodayInboxDay('u1', NOW)).toEqual({ tasks: [], predictionDays: 23 })
    })

    it('is null when the record cannot be read (offline), not "0 days"', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        mockDocs[TODAY] = new Error('offline')
        expect(await loadTodayInboxDay('u1', NOW)).toBeNull()
        warn.mockRestore()
    })
})

describe('loadDoneTasksByDay', () => {
    beforeEach(() => Object.keys(mockStatistics).forEach(key => delete mockStatistics[key]))

    it('adds up the finished tasks of all projects per day, only for the last 4 weeks up to today', async () => {
        mockStatistics['statistics/p1/u1'] = [
            { day: 20261218, doneTasks: 20 },
            { day: 20261221, doneTasks: 3 },
            { day: 20261101, doneTasks: 99 },
        ]
        mockStatistics['statistics/p2/u1'] = [{ day: 20261218, doneTasks: 18 }, { day: 20261217 }]
        expect(await loadDoneTasksByDay('u1', ['p1', 'p2', 'empty'], NOW)).toEqual({
            20261217: 0,
            20261218: 38,
            20261221: 3,
        })
    })

    it('is null when one project cannot be read: a partial sum would understate the day', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        mockStatistics['statistics/p1/u1'] = [{ day: 20261218, doneTasks: 20 }]
        mockStatistics['statistics/p2/u1'] = new Error('denied')
        expect(await loadDoneTasksByDay('u1', ['p1', 'p2'], NOW)).toBeNull()
        warn.mockRestore()
    })
})

it('sends the Must tasks in their own mode', () => {
    const tasks = [{ projectId: 'p1', taskId: 't1', decision: 'plan', priority: 'must_do' }]
    applyDailyPlan(tasks, { requestId: 'r1', nowMs: NOW })
    expect(runHttpsCallableFunction).toHaveBeenCalledWith(
        'applyDailyPlanSecondGen',
        expect.objectContaining({ requestId: 'r1', localDateKey: '2026-12-21', mode: 'must', tasks }),
        expect.anything()
    )
})
