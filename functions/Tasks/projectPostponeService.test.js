const { executeProjectPostpone } = require('./projectPostponeService')
const { FocusTaskService } = require('../shared/FocusTaskService')
jest.mock('../shared/FocusTaskService', () => ({ FocusTaskService: jest.fn() }))

const NOW = Date.UTC(2026, 9, 5, 10)
const TODAY_END = Date.UTC(2026, 9, 5, 21, 59, 59, 999)
const request = { projectId: 'p1', requestId: 'r1', mode: 'date', date: NOW + 86400000, timezoneOffset: 120 }
const task = (id, fields = {}) => ({
    id,
    currentReviewerId: 'u1',
    userId: 'u1',
    inDone: false,
    done: false,
    dueDate: NOW,
    sortIndex: 10,
    timesPostponed: 0,
    priority: 'must_do',
    parentId: null,
    isPublicFor: [0],
    ...fields,
})

const goal = (id, fields = {}) => ({
    id,
    ownerId: 'ALL_USERS',
    assigneesIds: ['u1', 'u2'],
    assigneesReminderDate: { u1: NOW, u2: NOW },
    timesPostponed: 0,
    progress: 0,
    isPublicFor: [0],
    completionMilestoneDate: NOW + 30 * 86400000,
    startingMilestoneDate: NOW - 30 * 86400000,
    ...fields,
})

function buildDb(tasks = [], { member = true, existingAction = null, user = {}, goals = [], projectFields = {} } = {}) {
    const writes = []
    const project = { name: 'Product', userIds: member ? ['u1'] : ['u2'], ...projectFields }
    const snapshot = value => ({ exists: !!value, data: () => value })
    const query = { where: jest.fn(() => query) }
    const goalQuery = { where: jest.fn(() => goalQuery) }
    const docsOf = (list, collection) =>
        list.map(o => ({ id: o.id, ref: { path: `${collection}/${o.id}` }, data: () => o }))
    const db = {
        doc: path => ({ path }),
        collection: path =>
            path === 'users' || path === 'projects'
                ? {
                      doc: () => ({
                          get: async () => snapshot(path === 'users' ? { projectIds: ['p1'], ...user } : project),
                      }),
                  }
                : path.startsWith('goals/')
                  ? goalQuery
                  : query,
        runTransaction: async callback =>
            callback({
                get: async ref =>
                    ref === query
                        ? { docs: docsOf(tasks, 'items/p1/tasks') }
                        : ref === goalQuery
                          ? { docs: docsOf(goals, 'goals/p1/items') }
                          : snapshot(ref.path.startsWith('projects/') ? project : existingAction),
                update: (ref, data) => writes.push({ path: ref.path, data }),
                set: (ref, data) => writes.push({ path: ref.path, data }),
            }),
    }
    return { db, writes, query, goalQuery }
}
const execute = (fixture, data = request) =>
    executeProjectPostpone({ actorUserId: 'u1', data, db: fixture.db, now: NOW })
const updates = fixture => fixture.writes.filter(w => w.path.startsWith('items/'))
const goalUpdates = fixture => fixture.writes.filter(w => w.path.startsWith('goals/'))
const action = fixture => fixture.writes.find(w => w.path.startsWith('users/')).data

it('selects only the authenticated planning user’s readable open tasks due today or earlier, including goals/subtasks', async () => {
    const fixture = buildDb([
        task('today'),
        task('overdue', { dueDate: NOW - 86400000, parentGoalId: 'g1' }),
        task('subtask', { parentId: 'today' }),
        task('boundary', { dueDate: TODAY_END }),
        task('future', { dueDate: TODAY_END + 1 }),
        task('someday', { dueDate: Number.MAX_SAFE_INTEGER }),
        task('other', { currentReviewerId: 'u2', userIds: ['u1', 'u2'] }),
        task('observed', { currentReviewerId: 'u2', observersIds: ['u1'] }),
        task('done', { done: true }),
        task('in-done', { inDone: true }),
        task('private', { isPublicFor: ['u2'] }),
        task('no-date', { dueDate: undefined }),
    ])
    const result = await execute(fixture, { ...request, targetUserId: 'u2', endOfToday: Number.MAX_SAFE_INTEGER })
    expect(result.updatedTaskCount).toBe(4)
    expect(fixture.query.where).toHaveBeenCalledWith('currentReviewerId', '==', 'u1')
    expect(updates(fixture).map(w => w.path.split('/').pop())).toEqual(['today', 'overdue', 'subtask', 'boundary'])
    expect(action(fixture).operations).toHaveLength(4)
    expect(action(fixture).operations[0]).toMatchObject({
        before: { dueDate: NOW, sortIndex: 10, timesPostponed: 0, priority: 'must_do' },
        after: { dueDate: request.date, timesPostponed: 1, priority: 'none' },
        requiredCurrentFields: { currentReviewerId: 'u1', inDone: false, parentId: null },
    })
    expect(updates(fixture)[2].data).not.toHaveProperty('parentId')
})

it('uses the established per-task auto-postpone dates and saves recurrence/absent fields for undo', async () => {
    const fixture = buildDb([
        task('first', { recurrence: 'weekly' }),
        task('second', { timesPostponed: 1 }),
        task('someday', { timesPostponed: 6 }),
    ])
    await execute(fixture, { ...request, mode: 'auto' })
    expect(updates(fixture).map(w => w.data.dueDate)).toEqual([
        NOW + 3 * 86400000,
        NOW + 7 * 86400000,
        Number.MAX_SAFE_INTEGER,
    ])
    expect(action(fixture).operations[0]).toMatchObject({
        after: { recurrenceOriginalDueDate: NOW },
        beforeMissingFields: ['postponeStep', 'recurrenceOriginalDueDate'],
    })
})

it('AT-3177: the ladder continues from the last real move, not from the count', async () => {
    const fixture = buildDb([task('weekly', { timesPostponed: 12, postponeStep: 2 })])
    await execute(fixture, { ...request, mode: 'auto' })
    // Last moved by a week → one month, and three months next time.
    const [{ data }] = updates(fixture)
    expect(new Date(data.dueDate).getUTCMonth()).toBe((new Date(NOW).getUTCMonth() + 1) % 12)
    expect(data).toMatchObject({ timesPostponed: 13, postponeStep: 3 })
    expect(action(fixture).operations[0].before).toMatchObject({ postponeStep: 2 })
})

it('puts all eligible tasks into Someday in one action without touching observer dates', async () => {
    const fixture = buildDb([task('t1', { dueDateByObserversIds: { u2: NOW } }), task('t2')])
    await execute(fixture, { ...request, date: Number.MAX_SAFE_INTEGER })
    expect(updates(fixture)).toHaveLength(2)
    updates(fixture).forEach(w => {
        expect(w.data.dueDate).toBe(Number.MAX_SAFE_INTEGER)
        expect(w.data).not.toHaveProperty('dueDateByObserversIds')
    })
})

it('records missing fields exactly for undo', async () => {
    const t = task('t1')
    delete t.sortIndex
    delete t.timesPostponed
    delete t.priority
    const fixture = buildDb([t])
    await execute(fixture)
    expect(action(fixture).operations[0].beforeMissingFields).toEqual([
        'sortIndex',
        'timesPostponed',
        'postponeStep',
        'priority',
    ])
})

it('does not increment postpone counts or reset priority when choosing an earlier date', async () => {
    const fixture = buildDb([task('t1')])
    await execute(fixture, { ...request, date: NOW - 1000 })
    expect(updates(fixture)[0].data).toEqual({ dueDate: NOW - 1000, sortIndex: NOW })
})

it('deduplicates retries without overwriting the original undo entry', async () => {
    const fixture = buildDb([task('t1')], { existingAction: { operations: [{ objectId: 't1' }] } })
    expect(await execute(fixture)).toMatchObject({ duplicate: true, updatedTaskCount: 1 })
    expect(fixture.writes).toEqual([])
})

it('returns a no-op without an empty undo record when no task qualifies', async () => {
    const fixture = buildDb([task('future', { dueDate: request.date })])
    expect(await execute(fixture)).toMatchObject({ updatedTaskCount: 0, actionId: null })
    expect(fixture.writes).toEqual([])
})

it('fails before any write above the shared undo limit', async () => {
    const fixture = buildDb(Array.from({ length: 451 }, (_, i) => task(`t${i}`)))
    await expect(execute(fixture)).rejects.toMatchObject({ code: 'failed-precondition' })
    expect(fixture.writes).toEqual([])
})

it('rejects outsiders and unauthenticated callers', async () => {
    const fixture = buildDb([task('t1')], { member: false })
    await expect(execute(fixture)).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(executeProjectPostpone({ data: request, db: fixture.db })).rejects.toMatchObject({
        code: 'permission-denied',
    })
    expect(fixture.writes).toEqual([])
})

it.each([
    { projectId: '../p1' },
    { requestId: 'bad/id' },
    { date: null },
    { date: '123' },
    { date: -1 },
    { date: Infinity },
    { timezoneOffset: 841 },
    { mode: 'anything' },
])('rejects malformed request %p before writing', async fields => {
    const fixture = buildDb([task('t1')])
    await expect(execute(fixture, { ...request, ...fields })).rejects.toMatchObject({ code: 'invalid-argument' })
    expect(fixture.writes).toEqual([])
})

it('refreshes a postponed focus task conditionally after the bulk commit', async () => {
    const refresh = jest.fn().mockResolvedValue(null)
    FocusTaskService.mockImplementation(() => ({ findAndSetNewFocusTask: refresh }))
    const fixture = buildDb([task('focus', { parentGoalId: 'g1' })], {
        user: { inFocusTaskId: 'focus', inFocusTaskProjectId: 'p1' },
    })
    const result = await execute(fixture)
    expect(refresh).toHaveBeenCalledWith('u1', 'p1', 'g1', 'focus', 120, null, { expectedCurrentFocusTaskId: 'focus' })
    expect(result).toMatchObject({ success: true, updatedTaskCount: 1 })
    expect(result).not.toHaveProperty('postponedFocusTask')
})

it('does not change focus for a Today date and does not report a committed postpone as failed if focus refresh fails', async () => {
    const refresh = jest.fn().mockRejectedValue(new Error('focus unavailable'))
    FocusTaskService.mockImplementation(() => ({ findAndSetNewFocusTask: refresh }))
    const fixture = buildDb([task('focus')], { user: { inFocusTaskId: 'focus', inFocusTaskProjectId: 'p1' } })
    await execute(fixture, { ...request, date: NOW })
    expect(refresh).not.toHaveBeenCalled()
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(execute(fixture)).resolves.toMatchObject({ success: true, updatedTaskCount: 1 })
    expect(refresh).toHaveBeenCalledTimes(1)
    warn.mockRestore()
})

describe('AT-3188 follow-up: goals on the actor’s Today move with the project postpone', () => {
    const REMINDER = 'assigneesReminderDate.u1'

    it('moves only the actor’s own Today reminder of in-scope goals, with the goal row’s count rule', async () => {
        const fixture = buildDb([task('t1', { parentGoalId: 'with-task' })], {
            goals: [
                goal('with-task'),
                goal('empty-today', { timesPostponed: 2 }),
                goal('overdue', { assigneesReminderDate: { u1: NOW - 5 * 86400000 } }),
            ],
        })
        const result = await execute(fixture)
        expect(result).toMatchObject({ updatedTaskCount: 1, updatedGoalCount: 3 })
        expect(fixture.goalQuery.where).toHaveBeenCalledWith('assigneesIds', 'array-contains', 'u1')
        expect(goalUpdates(fixture)).toEqual([
            { path: 'goals/p1/items/with-task', data: { [REMINDER]: request.date, timesPostponed: 1 } },
            { path: 'goals/p1/items/empty-today', data: { [REMINDER]: request.date, timesPostponed: 3 } },
            { path: 'goals/p1/items/overdue', data: { [REMINDER]: request.date, timesPostponed: 1 } },
        ])
        // Only the reminder (and the counter) is written: milestones and other assignees stay as they are.
        goalUpdates(fixture).forEach(w => {
            expect(Object.keys(w.data).sort()).toEqual([REMINDER, 'timesPostponed'].sort())
        })
        // The task is moved once, by the task selection, never by a goal cascade.
        expect(updates(fixture)).toHaveLength(1)
        expect(updates(fixture)[0].data.dueDate).toBe(request.date)
    })

    it('records the goals in the same undo action, restorable to their exact previous state', async () => {
        const noCount = goal('no-count')
        delete noCount.timesPostponed
        const fixture = buildDb([task('t1')], { goals: [goal('g1', { timesPostponed: 4 }), noCount] })
        await execute(fixture)
        const goalOps = action(fixture).operations.filter(op => op.objectType === 'goal')
        expect(action(fixture).operations).toHaveLength(3)
        expect(goalOps[0]).toMatchObject({
            projectId: 'p1',
            objectId: 'g1',
            kind: 'update',
            before: { [REMINDER]: NOW, timesPostponed: 4 },
            after: { [REMINDER]: request.date, timesPostponed: 5 },
            skipIfMissing: true,
        })
        expect(goalOps[1]).toMatchObject({
            before: { [REMINDER]: NOW },
            beforeMissingFields: ['timesPostponed'],
            after: { [REMINDER]: request.date, timesPostponed: 1 },
        })
    })

    it('leaves out-of-scope goals untouched', async () => {
        const fixture = buildDb([task('t1', { parentGoalId: 'future' })], {
            goals: [
                goal('future', { assigneesReminderDate: { u1: TODAY_END + 1 } }),
                goal('someday', { assigneesReminderDate: { u1: Number.MAX_SAFE_INTEGER } }),
                goal('other-users-reminder', { assigneesReminderDate: { u2: NOW } }),
                goal('not-assigned', { assigneesIds: ['u2'] }),
                goal('done', { progress: 100 }),
                goal('dynamic-done', { progress: 'DYNAMIC_PERCENT', dynamicProgress: 100 }),
                goal('private', { isPublicFor: ['u2'] }),
                goal('other-owner', { ownerId: 'u2' }),
                goal('no-reminder', { assigneesReminderDate: {} }),
            ],
        })
        const result = await execute(fixture)
        expect(result).toMatchObject({ updatedTaskCount: 1, updatedGoalCount: 0 })
        expect(goalUpdates(fixture)).toEqual([])
        expect(action(fixture).operations.map(op => op.objectType)).toEqual(['task'])
    })

    it('in a guide only takes the actor’s own goal copies, as the guide board does', async () => {
        const fixture = buildDb([], {
            projectFields: { parentTemplateId: 'template' },
            goals: [goal('mine', { ownerId: 'u1' }), goal('shared', { ownerId: 'ALL_USERS' })],
        })
        await execute(fixture)
        expect(goalUpdates(fixture).map(w => w.path)).toEqual(['goals/p1/items/mine'])
    })

    it('postpones a project holding only a Today goal (no task) with one undo record', async () => {
        const fixture = buildDb([task('future', { dueDate: TODAY_END + 1 })], { goals: [goal('g1')] })
        expect(await execute(fixture)).toMatchObject({ actionId: 'r1', updatedTaskCount: 0, updatedGoalCount: 1 })
        expect(goalUpdates(fixture)).toHaveLength(1)
        expect(action(fixture).operations).toHaveLength(1)
    })

    it('uses the goal’s own auto ladder and Someday without counting a Someday move', async () => {
        const fixture = buildDb([], {
            goals: [
                goal('first'),
                goal('second', { timesPostponed: 1 }),
                goal('fourth', { timesPostponed: 3 }),
                goal('last', { timesPostponed: 6 }),
            ],
        })
        await execute(fixture, { ...request, mode: 'auto' })
        expect(goalUpdates(fixture).map(w => w.data)).toEqual([
            { [REMINDER]: NOW + 3 * 86400000, timesPostponed: 1 },
            { [REMINDER]: NOW + 7 * 86400000, timesPostponed: 2 },
            { [REMINDER]: Date.UTC(2027, 0, 5, 10), timesPostponed: 4 },
            { [REMINDER]: Number.MAX_SAFE_INTEGER },
        ])

        const someday = buildDb([], { goals: [goal('g1')] })
        await execute(someday, { ...request, date: Number.MAX_SAFE_INTEGER })
        expect(goalUpdates(someday)[0].data).toEqual({ [REMINDER]: Number.MAX_SAFE_INTEGER })
    })

    it('counts goals against the shared undo limit before any write', async () => {
        const fixture = buildDb(
            Array.from({ length: 449 }, (_, i) => task(`t${i}`)),
            { goals: [goal('g1'), goal('g2')] }
        )
        await expect(execute(fixture)).rejects.toMatchObject({ code: 'failed-precondition' })
        expect(fixture.writes).toEqual([])
    })

    it('reports task and goal counts separately for a deduplicated retry', async () => {
        const fixture = buildDb([task('t1')], {
            goals: [goal('g1')],
            existingAction: { operations: [{ objectType: 'task' }, { objectType: 'goal' }] },
        })
        expect(await execute(fixture)).toMatchObject({ duplicate: true, updatedTaskCount: 1, updatedGoalCount: 1 })
        expect(fixture.writes).toEqual([])
    })
})
