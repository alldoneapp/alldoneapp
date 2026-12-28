const {
    DailyPlanError,
    executeApplyDailyPlan,
    loadSomedayHoldTaskKeys,
    normalizeDailyPlanRequest,
} = require('./dailyPlanService')
const { reverseAction } = require('../shared/UndoActionService')

const mockFindAndSetNewFocusTask = jest.fn(() => Promise.resolve())
jest.mock('../shared/FocusTaskService', () => ({
    FocusTaskService: jest.fn().mockImplementation(() => ({ findAndSetNewFocusTask: mockFindAndSetNewFocusTask })),
}))
jest.mock('firebase-admin/firestore', () => ({
    FieldValue: { delete: () => '__delete__', increment: value => ({ __increment__: value }) },
}))

// Mon 23 Nov 2026 10:00 in UTC+1.
const OFFSET = 60
const NOW = Date.UTC(2026, 10, 23, 9)
const DAY = 24 * 60 * 60 * 1000
const DATE_KEY = '2026-11-23'
const BACKLOG = Number.MAX_SAFE_INTEGER

const task = fields => ({
    name: 'Task',
    inDone: false,
    done: false,
    parentId: null,
    currentReviewerId: 'u1',
    userId: 'u1',
    isPublicFor: [0],
    dueDate: NOW - DAY,
    timesPostponed: 0,
    priority: 'none',
    ...fields,
})

// Minimal Firestore double: path-addressed docs, a transaction that records writes and applies
// them on commit, the one query loadSomedayHoldTaskKeys runs and equality queries in a transaction.
function buildDb({ docs = {}, failPlanQuery = false } = {}) {
    const store = new Map(Object.entries(docs).map(([path, data]) => [path, JSON.parse(JSON.stringify(data))]))
    const writes = []
    const reads = []
    const ref = path => ({ path })
    const get = path => {
        reads.push(path)
        const data = store.get(path)
        return {
            exists: data !== undefined,
            data: () => (data === undefined ? undefined : JSON.parse(JSON.stringify(data))),
            ref: ref(path),
        }
    }
    const setNested = (target, field, value) => {
        const parts = field.split('.')
        let current = target
        parts.slice(0, -1).forEach(part => {
            current[part] = current[part] || {}
            current = current[part]
        })
        if (value === '__delete__') delete current[parts[parts.length - 1]]
        else current[parts[parts.length - 1]] = value
    }
    const whereQuery = (path, filters) => ({
        query: { path, filters },
        where: (field, op, value) => whereQuery(path, [...filters, [field, op, value]]),
    })
    const runQuery = ({ path, filters }) => {
        reads.push(`${path}?${filters.map(([field, , value]) => `${field}=${value}`).join('&')}`)
        const docs = [...store.entries()]
            .filter(([key]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
            .filter(([, data]) => filters.every(([field, op, value]) => op === '==' && data[field] === value))
            .map(([key, data]) => ({
                id: key.slice(path.length + 1),
                ref: ref(key),
                data: () => JSON.parse(JSON.stringify(data)),
            }))
        return { docs }
    }
    const db = {
        doc: ref,
        collection: path => ({
            where: (field, op, value) => whereQuery(path, [[field, op, value]]),
            orderBy: () => ({
                limit: () => ({
                    get: async () => {
                        if (failPlanQuery) throw new Error('unavailable')
                        const plans = [...store.entries()]
                            .filter(([key]) => key.startsWith(`${path}/`))
                            .map(([, data]) => data)
                            .sort((a, b) => b.appliedAt - a.appliedAt)
                        return { docs: plans.slice(0, 1).map(data => ({ data: () => data })) }
                    },
                }),
            }),
        }),
        runTransaction: async callback => {
            const pending = []
            let wrote = false
            const result = await callback({
                get: async reference => {
                    if (wrote) throw new Error('Firestore transactions require all reads before writes')
                    return reference.query ? runQuery(reference.query) : get(reference.path)
                },
                update: (reference, data) => {
                    wrote = true
                    pending.push({ type: 'update', path: reference.path, data })
                },
                set: (reference, data) => {
                    wrote = true
                    pending.push({ type: 'set', path: reference.path, data })
                },
                delete: reference => pending.push({ type: 'delete', path: reference.path }),
            })
            pending.forEach(write => {
                writes.push(write)
                if (write.type === 'set') store.set(write.path, JSON.parse(JSON.stringify(write.data)))
                if (write.type === 'update') {
                    const current = store.get(write.path) || {}
                    Object.entries(write.data).forEach(([field, value]) => setNested(current, field, value))
                    store.set(write.path, current)
                }
            })
            return result
        },
    }
    return { db, store, writes, reads }
}

const baseDocs = (tasks, extra = {}) => ({
    'projects/p1': { name: 'Product', userIds: ['u1', 'u2'] },
    'projects/p2': { name: 'Client', userIds: ['u1'] },
    'users/u1': { inFocusTaskId: null },
    ...Object.fromEntries(Object.entries(tasks).map(([key, value]) => [`items/${key}`, value])),
    ...extra,
})

const request = (tasks, fields = {}) => ({
    requestId: 'req-1',
    timezoneOffset: OFFSET,
    localDateKey: DATE_KEY,
    tasks,
    ...fields,
})

const apply = (fixture, data, actorUserId = 'u1', now = NOW) =>
    executeApplyDailyPlan({ actorUserId, data, db: fixture.db, now })

describe('normalizeDailyPlanRequest', () => {
    it('validates ids, decisions, priorities and duplicates', () => {
        const ok = { projectId: 'p1', taskId: 't1', decision: 'plan', priority: 'must_do', isObservedTask: false }
        expect(normalizeDailyPlanRequest(request([ok])).tasks[0]).toMatchObject({ key: 'p1:t1', priority: 'must_do' })
        const bad = [
            request([{ ...ok, decision: 'delete' }]),
            request([{ ...ok, priority: 'do_later' }]),
            request([{ ...ok, projectId: 'p1/x' }]),
            request([{ ...ok, isObservedTask: 'no' }]),
            request([ok, ok]),
            request([]),
            request([ok], { localDateKey: 'today' }),
            request([ok], { timezoneOffset: 9999 }),
            request([ok], { requestId: '' }),
        ]
        bad.forEach(data => expect(() => normalizeDailyPlanRequest(data)).toThrow(DailyPlanError))
    })

    it('clamps client estimates (display only) and ignores confirmSomeday outside postpone', () => {
        const [item] = normalizeDailyPlanRequest(
            request([
                {
                    projectId: 'p1',
                    taskId: 't1',
                    decision: 'keep',
                    isObservedTask: false,
                    estimateMinutes: 99999,
                    confirmSomeday: true,
                },
            ])
        ).tasks
        expect(item).toMatchObject({ estimateMinutes: 1440, confirmSomeday: false })
    })

    it('keeps Anna’s proposal and the budget only when they are known values', () => {
        const base = { projectId: 'p1', taskId: 't1', decision: 'keep', isObservedTask: false }
        const normalized = normalizeDailyPlanRequest(
            request(
                [
                    { ...base, proposedTier: 'should', proposedRule: 'ranked' },
                    { ...base, taskId: 't2', proposedTier: 'urgent', proposedRule: '<script>' },
                    { ...base, taskId: 't3' },
                    { ...base, taskId: 't4', proposedTier: 'must', proposedRule: 'workedOnYesterday' },
                ],
                { budgetMinutes: 99999 }
            )
        )
        expect(normalized.tasks.map(({ proposedTier, proposedRule }) => ({ proposedTier, proposedRule }))).toEqual([
            { proposedTier: 'should', proposedRule: 'ranked' },
            { proposedTier: null, proposedRule: null },
            { proposedTier: null, proposedRule: null },
            { proposedTier: 'must', proposedRule: 'workedOnYesterday' },
        ])
        expect(normalized.budgetMinutes).toBe(1440)
        expect(normalizeDailyPlanRequest(request([base])).budgetMinutes).toBeNull()
        expect(normalizeDailyPlanRequest(request([base], { budgetMinutes: -5 })).budgetMinutes).toBeNull()
    })
})

describe('executeApplyDailyPlan', () => {
    beforeEach(() => mockFindAndSetNewFocusTask.mockClear())

    it('writes priorities, postpones along the existing ladder and records one undoable action + plan', async () => {
        const fixture = buildDb({
            docs: baseDocs({
                'p1/tasks/plan': task({ priority: 'none' }),
                'p1/tasks/same': task({ priority: 'must_do' }),
                'p1/tasks/move': task({ timesPostponed: 1, priority: 'should_do' }),
                'p2/tasks/keep': task({ priority: 'could_do' }),
            }),
        })
        const result = await apply(
            fixture,
            request(
                [
                    {
                        projectId: 'p1',
                        taskId: 'plan',
                        decision: 'plan',
                        priority: 'should_do',
                        isObservedTask: false,
                        estimateMinutes: 30,
                        proposedTier: 'later',
                        proposedRule: 'noRoom',
                    },
                    {
                        projectId: 'p1',
                        taskId: 'same',
                        decision: 'plan',
                        priority: 'must_do',
                        isObservedTask: false,
                        estimateMinutes: 60,
                        proposedTier: 'must',
                        proposedRule: 'yourMust',
                    },
                    {
                        projectId: 'p1',
                        taskId: 'move',
                        decision: 'postpone',
                        isObservedTask: false,
                        proposedTier: 'later',
                        proposedRule: 'noRoom',
                    },
                    { projectId: 'p2', taskId: 'keep', decision: 'keep', isObservedTask: false },
                ],
                { budgetMinutes: 360 }
            )
        )

        expect(result).toMatchObject({
            success: true,
            actionId: 'req-1',
            updatedTaskCount: 3,
            plannedCount: 2,
            postponedCount: 1,
            keptCount: 1,
            skipped: [],
        })
        expect(fixture.store.get('items/p1/tasks/plan').priority).toBe('should_do')
        expect(fixture.writes.some(write => write.path === 'items/p1/tasks/same')).toBe(false)
        const moved = fixture.store.get('items/p1/tasks/move')
        // timesPostponed 1 → one week, from the user's local now.
        expect(moved).toMatchObject({ dueDate: NOW + 7 * DAY, timesPostponed: 2, priority: 'none' })
        expect(fixture.store.get('items/p2/tasks/keep').priority).toBe('do_later')

        const action = fixture.store.get('users/u1/undoActions/req-1')
        expect(action.operations).toHaveLength(3)
        action.operations.forEach(operation => {
            expect(operation).toMatchObject({
                skipIfChanged: true,
                skipIfMissing: true,
                requiredCurrentFields: { inDone: false },
            })
            // Undo only ever compares/restores the fields the plan changed.
            expect(Object.keys(operation.after)).not.toContain('lastEditionDate')
        })
        expect(action.operations[1]).toMatchObject({
            objectId: 'move',
            before: { dueDate: NOW - DAY, timesPostponed: 1, priority: 'should_do' },
        })

        const plan = fixture.store.get(`users/u1/dailyPlans/${DATE_KEY}`)
        expect(plan).toMatchObject({
            actionId: 'req-1',
            plannedMinutes: 90,
            postponedTaskKeys: ['p1:move'],
            keptTaskKeys: ['p2:keep'],
            somedayHoldTaskKeys: [],
        })
        expect(plan.planned.map(item => item.key)).toEqual(['p1:plan', 'p1:same'])
        // Anna's proposal next to the user's decision (daily inbox dataset); rows without one are left out.
        expect(plan.budgetMinutes).toBe(360)
        expect(plan.proposal).toEqual([
            { key: 'p1:plan', tier: 'later', rule: 'noRoom', decision: 'plan' },
            { key: 'p1:same', tier: 'must', rule: 'yourMust', decision: 'plan' },
            { key: 'p1:move', tier: 'later', rule: 'noRoom', decision: 'postpone' },
        ])
    })

    it('never sends a task to Someday without explicit confirmation, and records the hold', async () => {
        const fixture = buildDb({
            docs: baseDocs({
                'p1/tasks/old': task({ timesPostponed: 6, priority: 'none' }),
                'p1/tasks/kept': task({ timesPostponed: 7, priority: 'should_do' }),
                'p1/tasks/yes': task({ timesPostponed: 6 }),
            }),
        })
        const result = await apply(
            fixture,
            request([
                { projectId: 'p1', taskId: 'old', decision: 'postpone', isObservedTask: false },
                { projectId: 'p1', taskId: 'kept', decision: 'keep', isObservedTask: false },
                { projectId: 'p1', taskId: 'yes', decision: 'postpone', isObservedTask: false, confirmSomeday: true },
            ])
        )
        expect(result.skipped).toEqual([{ projectId: 'p1', taskId: 'old', reason: 'someday-not-confirmed' }])
        expect(fixture.store.get('items/p1/tasks/old').dueDate).toBe(NOW - DAY)
        expect(fixture.store.get('items/p1/tasks/yes').dueDate).toBe(BACKLOG)
        const plan = fixture.store.get(`users/u1/dailyPlans/${DATE_KEY}`)
        expect(plan.somedayHoldTaskKeys.sort()).toEqual(['p1:kept', 'p1:old'])
        expect(plan.keptTaskKeys.sort()).toEqual(['p1:kept', 'p1:old'])
    })

    it('skips completed, future, Someday, missing and subtask entries instead of touching them', async () => {
        const fixture = buildDb({
            docs: baseDocs({
                'p1/tasks/done': task({ inDone: true }),
                'p1/tasks/future': task({ dueDate: NOW + 2 * DAY }),
                'p1/tasks/someday': task({ dueDate: BACKLOG }),
                'p1/tasks/sub': task({ parentId: 'x' }),
            }),
        })
        const decisions = ['done', 'future', 'someday', 'sub', 'missing'].map(taskId => ({
            projectId: 'p1',
            taskId,
            decision: 'postpone',
            isObservedTask: false,
        }))
        const result = await apply(fixture, request(decisions))
        expect(result.skipped.map(item => item.reason)).toEqual([
            'completed',
            'not-due-today',
            'not-due-today',
            'subtask',
            'not-found',
        ])
        expect(result.actionId).toBeNull()
        expect(fixture.writes.filter(write => write.path.startsWith('items/'))).toEqual([])
        expect(fixture.store.has('users/u1/undoActions/req-1')).toBe(false)
    })

    it('rejects projects the caller is not a member of and tasks the caller cannot see', async () => {
        const notMember = buildDb({ docs: baseDocs({ 'p2/tasks/t': task() }, { 'projects/p2': { userIds: ['u9'] } }) })
        await expect(
            apply(notMember, request([{ projectId: 'p2', taskId: 't', decision: 'keep', isObservedTask: false }]))
        ).rejects.toMatchObject({ code: 'permission-denied' })
        expect(notMember.writes).toEqual([])

        const privateTask = buildDb({ docs: baseDocs({ 'p1/tasks/t': task({ isPublicFor: ['u2'] }) }) })
        await expect(
            apply(
                privateTask,
                request([
                    { projectId: 'p1', taskId: 't', decision: 'plan', priority: 'must_do', isObservedTask: false },
                ])
            )
        ).rejects.toMatchObject({ code: 'permission-denied' })
        expect(privateTask.writes).toEqual([])
    })

    it('moves only the observer date of an observed task and never the owner’s priority', async () => {
        const observed = task({
            currentReviewerId: 'u2',
            userId: 'u2',
            observersIds: ['u1'],
            dueDate: NOW + 10 * DAY,
            dueDateByObserversIds: { u1: NOW - DAY },
            priority: 'must_do',
            timesPostponed: 6,
        })
        const fixture = buildDb({ docs: baseDocs({ 'p1/tasks/obs': observed, 'p1/tasks/obs2': observed }) })
        await apply(
            fixture,
            request([
                { projectId: 'p1', taskId: 'obs', decision: 'postpone', isObservedTask: true },
                { projectId: 'p1', taskId: 'obs2', decision: 'keep', isObservedTask: true },
            ])
        )
        const stored = fixture.store.get('items/p1/tasks/obs')
        expect(stored.dueDateByObserversIds.u1).toBe(NOW + 3 * DAY)
        expect(stored).toMatchObject({ dueDate: NOW + 10 * DAY, priority: 'must_do', timesPostponed: 6 })
        expect(fixture.store.get('items/p1/tasks/obs2').priority).toBe('must_do')

        const notObserver = buildDb({ docs: baseDocs({ 'p1/tasks/obs': { ...observed, observersIds: ['u3'] } }) })
        await expect(
            apply(
                notObserver,
                request([{ projectId: 'p1', taskId: 'obs', decision: 'postpone', isObservedTask: true }])
            )
        ).rejects.toMatchObject({ code: 'permission-denied' })
    })

    it('moves open subtasks of a postponed task with it (undoable)', async () => {
        const fixture = buildDb({
            docs: baseDocs({
                'p1/tasks/parent': task({ subtaskIds: ['s1', 's2'] }),
                'p1/tasks/s1': task({ parentId: 'parent', priority: 'should_do' }),
                'p1/tasks/s2': task({ parentId: 'parent', inDone: true }),
            }),
        })
        const result = await apply(
            fixture,
            request([{ projectId: 'p1', taskId: 'parent', decision: 'postpone', isObservedTask: false }])
        )
        expect(result.updatedTaskCount).toBe(2)
        expect(fixture.store.get('items/p1/tasks/s1')).toMatchObject({
            dueDate: NOW + 3 * DAY,
            priority: 'none',
            timesPostponed: 1,
        })
        expect(fixture.store.get('items/p1/tasks/s2').dueDate).toBe(NOW - DAY)
        const subOperation = fixture.store.get('users/u1/undoActions/req-1').operations[1]
        expect(subOperation.requiredCurrentFields).toEqual({ inDone: false, parentId: 'parent' })
    })

    describe('a goal goes with its last tasks on Today (AT-3177)', () => {
        const goal = fields => ({
            assigneesIds: ['u1', 'u2'],
            assigneesReminderDate: { u1: NOW - DAY, u2: NOW - DAY },
            ownerId: 'ALL_USERS',
            isPublicFor: [0],
            progress: 0,
            timesPostponed: 2,
            ...fields,
        })
        const postpone = (taskId, destinationKey) => ({
            projectId: 'p1',
            taskId,
            decision: 'postpone',
            isObservedTask: false,
            ...(destinationKey && { destinationKey }),
        })
        const suggestions = tasks => request(tasks, { mode: 'suggestions', offered: [] })
        const goalPath = 'goals/p1/items/g1'

        it('moves the goal to the earliest date its tasks got, and undo moves it back', async () => {
            const fixture = buildDb({
                docs: baseDocs(
                    {
                        'p1/tasks/a': task({ parentGoalId: 'g1' }),
                        'p1/tasks/b': task({ parentGoalId: 'g1' }),
                        'p1/tasks/later': task({ parentGoalId: 'g1', dueDate: NOW + 5 * DAY }),
                        'p1/tasks/someoneElses': task({ parentGoalId: 'g1', currentReviewerId: 'u2' }),
                        'p1/tasks/done': task({ parentGoalId: 'g1', inDone: true }),
                    },
                    { [goalPath]: goal() }
                ),
            })
            const result = await apply(fixture, suggestions([postpone('a', '1m'), postpone('b', '1w')]))
            const weekLater = fixture.store.get('items/p1/tasks/b').dueDate
            expect(weekLater).toBe(NOW + 7 * DAY)
            expect(result).toMatchObject({ updatedTaskCount: 2, updatedGoalCount: 1 })
            expect(fixture.store.get(goalPath)).toMatchObject({
                assigneesReminderDate: { u1: weekLater, u2: NOW - DAY },
                timesPostponed: 3,
            })
            const action = fixture.store.get('users/u1/undoActions/req-1')
            expect(action.label).toBe('Postponed 2 suggested tasks and 1 goals')
            expect(action.operations[2]).toMatchObject({
                objectType: 'goal',
                projectId: 'p1',
                objectId: 'g1',
                before: { 'assigneesReminderDate.u1': NOW - DAY, timesPostponed: 2 },
                after: { 'assigneesReminderDate.u1': weekLater, timesPostponed: 3 },
                skipIfChanged: true,
            })

            await reverseAction({ db: fixture.db, userId: 'u1', actionId: 'req-1', direction: 'undo' })
            expect(fixture.store.get(goalPath)).toMatchObject({
                assigneesReminderDate: { u1: NOW - DAY, u2: NOW - DAY },
                timesPostponed: 2,
            })
        })

        it("leaves the goal while one of the user's tasks of it stays on Today", async () => {
            const fixture = buildDb({
                docs: baseDocs(
                    {
                        'p1/tasks/a': task({ parentGoalId: 'g1' }),
                        'p1/tasks/stays': task({ parentGoalId: 'g1' }),
                    },
                    { [goalPath]: goal() }
                ),
            })
            const result = await apply(fixture, suggestions([postpone('a', '1w')]))
            expect(result.updatedGoalCount).toBe(0)
            expect(fixture.store.get(goalPath).assigneesReminderDate.u1).toBe(NOW - DAY)
        })

        it("leaves a goal that is not on the user's Today through the user's own reminder", async () => {
            const fixture = buildDb({
                docs: baseDocs(
                    { 'p1/tasks/a': task({ parentGoalId: 'g1' }), 'p1/tasks/b': task({ parentGoalId: 'g2' }) },
                    {
                        [goalPath]: goal({ assigneesReminderDate: { u1: NOW + 2 * DAY } }),
                        'goals/p1/items/g2': goal({ progress: 100 }),
                    }
                ),
            })
            const result = await apply(fixture, suggestions([postpone('a', '1w'), postpone('b', '1w')]))
            expect(result.updatedGoalCount).toBe(0)
            expect(fixture.store.get(goalPath).assigneesReminderDate.u1).toBe(NOW + 2 * DAY)
            expect(fixture.store.get('goals/p1/items/g2').assigneesReminderDate.u1).toBe(NOW - DAY)
        })

        it('sends the goal to Someday with tasks that all went there, without counting a postpone', async () => {
            const fixture = buildDb({
                docs: baseDocs({ 'p1/tasks/a': task({ parentGoalId: 'g1' }) }, { [goalPath]: goal() }),
            })
            await apply(fixture, suggestions([{ ...postpone('a', 'someday'), confirmSomeday: true }]))
            expect(fixture.store.get(goalPath)).toMatchObject({
                assigneesReminderDate: { u1: BACKLOG },
                timesPostponed: 2,
            })
        })
    })

    it('is idempotent per requestId', async () => {
        const fixture = buildDb({ docs: baseDocs({ 'p1/tasks/t': task({ timesPostponed: 0 }) }) })
        const data = request([{ projectId: 'p1', taskId: 't', decision: 'postpone', isObservedTask: false }])
        await apply(fixture, data)
        const firstDue = fixture.store.get('items/p1/tasks/t').dueDate
        const again = await apply(fixture, data)
        expect(again).toMatchObject({ duplicate: true, updatedTaskCount: 1 })
        expect(fixture.store.get('items/p1/tasks/t')).toMatchObject({ dueDate: firstDue, timesPostponed: 1 })
    })

    it('refuses a plan reviewed for another local day', async () => {
        const fixture = buildDb({ docs: baseDocs({ 'p1/tasks/t': task() }) })
        await expect(
            apply(
                fixture,
                request([{ projectId: 'p1', taskId: 't', decision: 'keep', isObservedTask: false }], {
                    localDateKey: '2026-11-22',
                })
            )
        ).rejects.toMatchObject({ code: 'failed-precondition' })
    })

    it('refreshes the focus task (conditionally) when the plan postpones it', async () => {
        const fixture = buildDb({
            docs: baseDocs(
                { 'p1/tasks/focus': task({ parentGoalId: 'g1' }) },
                { 'users/u1': { inFocusTaskId: 'focus', inFocusTaskProjectId: 'p1' } }
            ),
        })
        await apply(
            fixture,
            request([{ projectId: 'p1', taskId: 'focus', decision: 'postpone', isObservedTask: false }])
        )
        expect(mockFindAndSetNewFocusTask).toHaveBeenCalledWith('u1', 'p1', 'g1', 'focus', OFFSET, null, {
            expectedCurrentFocusTaskId: 'focus',
        })
    })

    it('Undo restores the plan’s changes, keeps completions and does not stomp later edits', async () => {
        const fixture = buildDb({
            docs: baseDocs({
                'p1/tasks/a': task({ priority: 'none' }),
                'p1/tasks/b': task({ timesPostponed: 2, priority: 'should_do' }),
                'p1/tasks/c': task({ priority: 'none' }),
                'p1/tasks/d': task({ timesPostponed: 0 }),
            }),
        })
        await apply(
            fixture,
            request([
                { projectId: 'p1', taskId: 'a', decision: 'plan', priority: 'must_do', isObservedTask: false },
                { projectId: 'p1', taskId: 'b', decision: 'postpone', isObservedTask: false },
                { projectId: 'p1', taskId: 'c', decision: 'plan', priority: 'could_do', isObservedTask: false },
                { projectId: 'p1', taskId: 'd', decision: 'postpone', isObservedTask: false },
            ])
        )
        // After the apply: a was completed, c's priority was changed again by hand.
        fixture.store.set('items/p1/tasks/a', { ...fixture.store.get('items/p1/tasks/a'), inDone: true, done: true })
        fixture.store.set('items/p1/tasks/c', { ...fixture.store.get('items/p1/tasks/c'), priority: 'must_do' })

        const result = await reverseAction({ db: fixture.db, userId: 'u1', actionId: 'req-1', direction: 'undo' })
        expect(result).toMatchObject({ status: 'undone', skippedOperationCount: 2 })
        expect(fixture.store.get('items/p1/tasks/a')).toMatchObject({ priority: 'must_do', inDone: true })
        expect(fixture.store.get('items/p1/tasks/b')).toMatchObject({
            dueDate: NOW - DAY,
            timesPostponed: 2,
            priority: 'should_do',
        })
        expect(fixture.store.get('items/p1/tasks/c').priority).toBe('must_do')
        expect(fixture.store.get('items/p1/tasks/d')).toMatchObject({
            dueDate: NOW - DAY,
            timesPostponed: 0,
            priority: 'none',
        })
    })

    it('refuses more changes than one undo action can hold', async () => {
        const tasks = {}
        const decisions = []
        for (let index = 0; index < 300; index++) {
            tasks[`p1/tasks/t${index}`] = task({ subtaskIds: [`s${index}`] })
            tasks[`p1/tasks/s${index}`] = task({ parentId: `t${index}` })
            decisions.push({ projectId: 'p1', taskId: `t${index}`, decision: 'postpone', isObservedTask: false })
        }
        const fixture = buildDb({ docs: baseDocs(tasks) })
        await expect(apply(fixture, request(decisions))).rejects.toMatchObject({ code: 'failed-precondition' })
        expect(fixture.writes).toEqual([])
    })
})

describe('loadSomedayHoldTaskKeys', () => {
    it('reads the holds of the latest applied plan', async () => {
        const fixture = buildDb({
            docs: {
                'users/u1/dailyPlans/2026-11-20': { appliedAt: 1, somedayHoldTaskKeys: ['p1:old'] },
                'users/u1/dailyPlans/2026-11-23': { appliedAt: 2, somedayHoldTaskKeys: ['p1:new'] },
            },
        })
        expect([...(await loadSomedayHoldTaskKeys(fixture.db, 'u1'))]).toEqual(['p1:new'])
    })

    it('returns null (fail closed) when the record cannot be read', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {})
        const fixture = buildDb({ failPlanQuery: true })
        expect(await loadSomedayHoldTaskKeys(fixture.db, 'u1')).toBeNull()
    })
})

describe('chosen dates and the postpone block (AT-3177)', () => {
    const postpone = (taskId, fields = {}) => ({
        projectId: 'p1',
        taskId,
        decision: 'postpone',
        isObservedTask: false,
        ...fields,
    })

    it('rejects unknown dates, today or earlier, and dates outside a postpone', () => {
        const bad = [
            request([postpone('a', { destinationKey: '2w' })]),
            request([postpone('a', { destinationKey: 'constructor' })]),
            request([postpone('a', { decision: 'keep', destinationKey: '1w' })]),
            // A date must exist and be after today.
            request([postpone('a', { destinationKey: '2026-13-40' })]),
            request([postpone('a', { destinationKey: DATE_KEY })]),
            request([postpone('a', { destinationKey: '2020-01-01' })]),
            request([postpone('a', { destinationKey: '2030-1-1' })]),
            request([postpone('a')], { mode: 'other' }),
            request([postpone('a', { decision: 'keep' })], { mode: 'suggestions' }),
        ]
        bad.forEach(data => expect(() => normalizeDailyPlanRequest(data)).toThrow(DailyPlanError))
    })

    it('uses the chosen date and sets the ladder to the option after it', async () => {
        const fixture = buildDb({
            docs: baseDocs({
                'p1/tasks/tomorrow': task({ timesPostponed: 9 }),
                'p1/tasks/week': task({ timesPostponed: 9 }),
                'p1/tasks/unconfirmed': task(),
                'p1/tasks/ladder': task({ timesPostponed: 9, postponeStep: 1 }),
                'p1/tasks/picked': task({ timesPostponed: 1 }),
            }),
        })
        const result = await apply(
            fixture,
            request([
                postpone('tomorrow', { destinationKey: '1d' }),
                postpone('week', { destinationKey: '1w' }),
                postpone('unconfirmed', { destinationKey: 'someday' }),
                postpone('ladder'),
                postpone('picked', { destinationKey: '2026-12-05' }),
            ])
        )
        const stored = id => fixture.store.get(`items/p1/tasks/${id}`)
        expect(stored('tomorrow')).toMatchObject({ dueDate: NOW + DAY, postponeStep: 0, timesPostponed: 10 })
        expect(stored('week')).toMatchObject({ dueDate: NOW + 7 * DAY, postponeStep: 2 })
        // Any other day from the postpone popup: 12 days are past one week, so one month is next.
        expect(stored('picked')).toMatchObject({ dueDate: NOW + 12 * DAY, postponeStep: 2, timesPostponed: 2 })
        expect(stored('ladder')).toMatchObject({ dueDate: NOW + 7 * DAY, postponeStep: 2 })
        expect(result.skipped).toEqual([{ projectId: 'p1', taskId: 'unconfirmed', reason: 'someday-not-confirmed' }])
    })

    it('applies only the block, undoable on its own, and leaves today’s plan record alone', async () => {
        const planPath = `users/u1/dailyPlans/${DATE_KEY}`
        const fixture = buildDb({
            docs: baseDocs({ 'p1/tasks/a': task(), 'p1/tasks/b': task() }, { [planPath]: { requestId: 'earlier' } }),
        })
        const offered = [
            { projectId: 'p1', taskId: 'a', preselected: true, confidence: 0.9, suggestedDestination: '1w' },
            { projectId: 'p1', taskId: 'b', preselected: false, confidence: 7, suggestedDestination: 'nope' },
            { projectId: 'p1/x', taskId: 'b' },
        ]
        const result = await apply(
            fixture,
            request([postpone('a', { destinationKey: '1d' })], { mode: 'suggestions', offered })
        )
        expect(result).toMatchObject({ success: true, postponedCount: 1 })
        expect(fixture.store.get(planPath)).toEqual({ requestId: 'earlier' })
        expect(fixture.store.get('users/u1/undoActions/req-1').label).toBe('Postponed 1 suggested tasks')
        expect(fixture.store.get('items/p1/tasks/b').dueDate).toBe(NOW - DAY)
        expect(fixture.store.get(`users/u1/inboxDays/${DATE_KEY}/suggestions/req-1`).offered).toEqual([
            {
                key: 'p1:a',
                preselected: true,
                confidence: 0.9,
                suggestedDestination: '1w',
                accepted: true,
                destination: '1d',
            },
            {
                key: 'p1:b',
                preselected: false,
                confidence: null,
                suggestedDestination: null,
                accepted: false,
                destination: null,
            },
        ])
    })
})

describe("mode 'must' (the dialog)", () => {
    const item = (taskId, fields = {}) => ({
        projectId: 'p1',
        taskId,
        isObservedTask: false,
        decision: 'plan',
        priority: 'must_do',
        ...fields,
    })
    const keep = taskId => item(taskId, { decision: 'keep', priority: undefined })

    it('only sets and removes Must and Should', () => {
        const normalize = tasks => normalizeDailyPlanRequest(request(tasks, { mode: 'must' }))
        expect(normalize([item('a'), keep('b')]).tasks).toHaveLength(2)
        expect(normalize([item('a', { priority: 'should_do' })]).tasks[0].priority).toBe('should_do')
        expect(() => normalize([item('a', { priority: 'could_do' })])).toThrow(DailyPlanError)
        expect(() => normalize([item('a', { decision: 'postpone', priority: undefined })])).toThrow(DailyPlanError)
    })

    it('sets a Should, and takes one away only when the dialog says so', async () => {
        const fixture = buildDb({
            docs: baseDocs({
                'p1/tasks/new': task({ priority: 'none' }),
                'p1/tasks/removed': task({ priority: 'should_do' }),
                'p1/tasks/untouched': task({ priority: 'should_do' }), // a plain keep: dialogs before the button
                'p1/tasks/changed': task({ priority: 'could_do' }), // changed elsewhere meanwhile
            }),
        })
        const priorityOf = taskId => fixture.store.get(`items/p1/tasks/${taskId}`).priority
        const none = taskId => keepWith(taskId, 'none')
        const keepWith = (taskId, priority) => item(taskId, { decision: 'keep', priority })
        await apply(
            fixture,
            request([item('new', { priority: 'should_do' }), none('removed'), keep('untouched'), none('changed')], {
                mode: 'must',
            })
        )
        expect(['new', 'removed', 'untouched', 'changed'].map(priorityOf)).toEqual([
            'should_do',
            'none',
            'should_do',
            'could_do',
        ])
        expect(fixture.store.get('users/u1/undoActions/req-1').label).toBe('Set 0 Must and 1 Should tasks for today')
    })

    it('leaves every other task exactly as it is, holds nothing back from Someday, and can be undone', async () => {
        const fixture = buildDb({
            docs: baseDocs({
                'p1/tasks/new': task({ priority: 'none' }),
                'p1/tasks/removed': task({ priority: 'must_do' }),
                'p1/tasks/should': task({ priority: 'should_do', timesPostponed: 7 }),
                'p1/tasks/later': task({ priority: 'do_later' }),
            }),
        })
        const stored = taskId => fixture.store.get(`items/p1/tasks/${taskId}`)
        const untouched = ['should', 'later'].map(stored)
        const result = await apply(
            fixture,
            request([item('new'), keep('removed'), keep('should'), keep('later')], { mode: 'must' })
        )
        expect(result).toMatchObject({ success: true, plannedCount: 1, skipped: [] })
        expect(stored('new').priority).toBe('must_do')
        expect(stored('removed')).toMatchObject({ priority: 'none', dueDate: NOW - DAY })
        expect(['should', 'later'].map(stored)).toEqual(untouched)
        const plan = fixture.store.get(`users/u1/dailyPlans/${DATE_KEY}`)
        expect(plan.planned).toEqual([expect.objectContaining({ key: 'p1:new', priority: 'must_do' })])
        expect(plan.somedayHoldTaskKeys).toEqual([])
        expect(fixture.store.get('users/u1/undoActions/req-1').label).toBe('Set 1 Must tasks for today')
    })
})

describe('the record of each applied round (AT-3177)', () => {
    const HOUR = 60 * 60 * 1000
    const row = (taskId, priority, proposedRule, fields = {}) => ({
        projectId: 'p1',
        taskId,
        isObservedTask: false,
        decision: priority === 'none' ? 'keep' : 'plan',
        priority,
        proposedTier: proposedRule ? 'must' : 'later',
        ...(proposedRule && { proposedRule }),
        ...fields,
    })
    const must = (requestId, tasks) => request(tasks, { requestId, mode: 'must' })
    const roundPath = requestId => `users/u1/inboxDays/${DATE_KEY}/priorityRounds/${requestId}`
    const planPath = `users/u1/dailyPlans/${DATE_KEY}`

    it('keeps proposal, priority before and choice of both rounds of a day', async () => {
        const fixture = buildDb({
            docs: baseDocs({
                'p1/tasks/accepted': task(),
                'p1/tasks/rejected': task({ priority: 'could_do' }),
                'p1/tasks/downgraded': task({ priority: 'should_do' }),
                'p1/tasks/own': task(),
            }),
        })
        await apply(
            fixture,
            must('r1', [
                row('accepted', 'must_do', 'ranked'),
                row('rejected', 'none', 'milestoneAtRisk'),
                row('downgraded', 'should_do', 'focus'),
                row('own', 'must_do'),
            ])
        )
        const first = {
            schemaVersion: 1,
            localDateKey: DATE_KEY,
            requestId: 'r1',
            actionId: 'r1',
            appliedAt: NOW,
            timezoneOffset: OFFSET,
            mode: 'must',
            undoneAt: null,
            tasks: [
                ['accepted', 'must', 'ranked', 'none', 'must_do'],
                // Still a Could do on the task, but neither Must nor Should for today.
                ['rejected', 'must', 'milestoneAtRisk', 'could_do', 'none'],
                ['downgraded', 'must', 'focus', 'should_do', 'should_do'],
                ['own', 'later', null, 'none', 'must_do'],
            ].map(([taskId, proposedTier, proposedRule, priorityBefore, priorityChosen]) => ({
                key: `p1:${taskId}`,
                proposedTier,
                proposedRule,
                priorityBefore,
                priorityChosen,
            })),
        }
        expect(fixture.store.get(roundPath('r1'))).toEqual(first)

        // The accepted Must is now a stored one, so the dialog proposes it as the user's own.
        await apply(
            fixture,
            must('r2', [row('accepted', 'must_do', 'yourMust'), row('own', 'none', 'yourMust')]),
            'u1',
            NOW + HOUR
        )
        expect(fixture.store.get(roundPath('r1'))).toEqual(first)
        expect(fixture.store.get(roundPath('r2'))).toMatchObject({
            appliedAt: NOW + HOUR,
            tasks: [
                { key: 'p1:accepted', proposedRule: 'yourMust', priorityBefore: 'must_do', priorityChosen: 'must_do' },
                { key: 'p1:own', proposedRule: 'yourMust', priorityBefore: 'must_do', priorityChosen: 'none' },
            ],
        })
        expect(fixture.store.get(planPath)).toMatchObject({ requestId: 'r2', keptTaskKeys: ['p1:own'] })
    })

    it('records a retried request once, also when it changed no task', async () => {
        const fixture = buildDb({ docs: baseDocs({ 'p1/tasks/a': task(), 'p1/tasks/b': task() }) })
        const unchanged = must('r1', [row('a', 'none', 'ranked')])
        expect(await apply(fixture, unchanged)).toMatchObject({ actionId: null, updatedTaskCount: 0 })
        const changing = must('r2', [row('a', 'must_do', 'ranked')])
        await apply(fixture, changing, 'u1', NOW + HOUR)
        const before = new Map(fixture.store)

        // Both retries arrive after the second round: no new record, no older plan over the newer one.
        for (const [data, actionId] of [
            [unchanged, null],
            [changing, 'r2'],
        ]) {
            expect(await apply(fixture, data, 'u1', NOW + 2 * HOUR)).toMatchObject({ duplicate: true, actionId })
        }
        expect(new Map(fixture.store)).toEqual(before)
        expect(fixture.store.get(roundPath('r1')).tasks[0]).toMatchObject({
            priorityBefore: 'none',
            priorityChosen: 'none',
        })
    })

    it('leaves out what was no priority choice: skipped, observed and postponed tasks', async () => {
        const fixture = buildDb({
            docs: baseDocs({
                'p1/tasks/done': task({ inDone: true }),
                'p1/tasks/observed': task({
                    userId: 'u2',
                    observersIds: ['u1'],
                    dueDateByObserversIds: { u1: NOW - DAY },
                }),
                'p1/tasks/moved': task(),
                'p1/tasks/could': task(),
                'p1/tasks/untouched': task({ priority: 'should_do' }),
            }),
        })
        await apply(
            fixture,
            must('r1', [
                row('done', 'must_do', 'ranked'),
                row('observed', 'none', null, { isObservedTask: true }),
                row('untouched', undefined, null, { decision: 'keep' }), // dialogs before the Should button
            ])
        )
        expect(fixture.store.get(roundPath('r1')).tasks).toEqual([
            expect.objectContaining({ key: 'p1:untouched', priorityChosen: 'should_do' }),
        ])

        // The plan card in a chat sends no mode, may set Could and may postpone.
        await apply(
            fixture,
            request([row('moved', undefined, null, { decision: 'postpone' }), row('could', 'could_do')], {
                requestId: 'card',
            })
        )
        expect(fixture.store.get(roundPath('card'))).toMatchObject({
            mode: 'plan',
            tasks: [{ key: 'p1:could', priorityBefore: 'none', priorityChosen: 'could_do' }],
        })
    })

    it('is marked by Undo and unmarked by Redo, with the choices kept', async () => {
        const fixture = buildDb({ docs: baseDocs({ 'p1/tasks/a': task() }) })
        await apply(fixture, must('r1', [row('a', 'must_do', 'ranked')]))
        fixture.store.get('users/u1/undoActions/r1').expiresAt = Date.now() + DAY
        const { tasks } = fixture.store.get(roundPath('r1'))

        await reverseAction({ db: fixture.db, userId: 'u1', actionId: 'r1', direction: 'undo' })
        // The stamp of the round stays: the task trigger knows it by that and records no change of its own.
        expect(fixture.store.get('items/p1/tasks/a')).toMatchObject({ priority: 'none', lastEditionDate: NOW })
        expect(fixture.store.get(roundPath('r1'))).toMatchObject({ undoneAt: expect.any(Number), tasks })

        await reverseAction({ db: fixture.db, userId: 'u1', actionId: 'r1', direction: 'redo' })
        expect(fixture.store.get(roundPath('r1'))).toMatchObject({ undoneAt: null, tasks })
    })

    it('writes no round for the postpone block', async () => {
        const fixture = buildDb({ docs: baseDocs({ 'p1/tasks/a': task() }) })
        await apply(
            fixture,
            request([row('a', undefined, null, { decision: 'postpone' })], { mode: 'suggestions', offered: [] })
        )
        expect(fixture.store.has(roundPath('req-1'))).toBe(false)
        expect(fixture.store.get('users/u1/undoActions/req-1')).not.toHaveProperty('priorityRoundDate')
    })
})
