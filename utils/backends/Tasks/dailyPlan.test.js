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
// Task documents per collection path, filtered the way Firestore does.
const mockTasks = {}
const mockMatches = {
    '==': (a, b) => a === b,
    '>=': (a, b) => a >= b,
    '<': (a, b) => a < b,
    'array-contains': (a, b) => a.includes(b),
}
const mockTaskQuery = (path, clauses = []) => ({
    where: (...clause) => mockTaskQuery(path, [...clauses, clause]),
    orderBy: () => mockTaskQuery(path, clauses),
    get: async () => {
        const docs = mockTasks[path] || []
        if (docs instanceof Error) throw docs
        const matches = doc => clauses.every(([field, operator, value]) => mockMatches[operator](doc[field], value))
        return { docs: docs.filter(matches).map(data => ({ data: () => data })) }
    },
})
jest.mock('../firestore', () => ({
    getDb: () => ({
        doc: path => ({ get: () => mockGet(path) }),
        collection: path => (path.startsWith('items/') ? mockTaskQuery(path) : mockQuery(path)),
    }),
    runHttpsCallableFunction: jest.fn(),
}))

import { runHttpsCallableFunction } from '../firestore'
import { applyDailyPlan, loadDoneTasksByDay, loadTodayInboxDay, loadYesterdaysGoalWork } from './dailyPlan'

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

    it('rejects when the record cannot be read, so the dialog can say so and offer another try', async () => {
        mockDocs[TODAY] = new Error('offline')
        await expect(loadTodayInboxDay('u1', NOW)).rejects.toThrow('offline')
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

describe('loadYesterdaysGoalWork (AT-3152)', () => {
    const at = (day, hour) => new Date(2026, 11, day, hour, 0).getTime()
    const done = (completed, fields = {}) => ({
        userId: 'u1',
        inDone: true,
        readerIds: [0, 'u1'],
        parentGoalId: 'g',
        completed,
        ...fields,
    })
    beforeEach(() => Object.keys(mockTasks).forEach(key => delete mockTasks[key]))

    it('counts per goal what the user finished on the day before, in the given projects', async () => {
        mockTasks['items/p1/tasks'] = [
            done(at(16, 23)),
            done(at(16, 0)),
            done(at(16, 9), { parentGoalId: 'other' }),
            done(at(15, 23)),
            done(at(17, 0)),
            done(at(16, 9), { userId: 'u2' }),
        ]
        mockTasks['items/p2/tasks'] = [done(at(16, 9))]
        expect(await loadYesterdaysGoalWork('u1', ['p1', 'p2'], at(17, 8))).toEqual({
            'p1:g': 2,
            'p1:other': 1,
            'p2:g': 1,
        })
    })

    it('on a Monday it is the Friday before, without the weekend', async () => {
        mockTasks['items/p1/tasks'] = [
            done(at(17, 9), { parentGoalId: 'thursday' }),
            done(at(18, 9), { parentGoalId: 'friday' }),
            done(at(19, 9), { parentGoalId: 'saturday' }),
            done(at(20, 9), { parentGoalId: 'sunday' }),
        ]
        expect(await loadYesterdaysGoalWork('u1', ['p1'], NOW)).toEqual({ 'p1:friday': 1 })
        // Sunday looks at Saturday as usual.
        expect(await loadYesterdaysGoalWork('u1', ['p1'], at(20, 9))).toEqual({ 'p1:saturday': 1 })
    })

    it('leaves out a project that cannot be read', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        mockTasks['items/p1/tasks'] = new Error('denied')
        mockTasks['items/p2/tasks'] = [done(at(18, 9))]
        expect(await loadYesterdaysGoalWork('u1', ['p1', 'p2'], NOW)).toEqual({ 'p2:g': 1 })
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
