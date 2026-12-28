jest.mock('firebase-admin/firestore', () => ({
    FieldValue: { increment: value => ({ __increment__: value }), delete: () => '__delete__' },
}))
jest.mock('firebase-admin', () => ({ firestore: jest.fn(() => ({})) }))
jest.mock('../BatchWrapper/batchWrapper', () => ({ BatchWrapper: jest.fn() }))
jest.mock('../Feeds/tasksFeeds', () => ({
    createTaskDueDateChangedFeed: jest.fn(),
    createTaskPriorityChangedFeed: jest.fn(),
}))
jest.mock('../Followers/followerHelper', () => ({ tryAddFollower: jest.fn() }))
jest.mock('../GlobalState/globalState', () => ({ loadFeedsGlobalState: jest.fn() }))
jest.mock('../shared/FocusTaskService', () => ({ FocusTaskService: jest.fn() }))
jest.mock('../Utils/MapDataFuncions', () => ({
    mapProjectData: jest.fn((projectId, project) => ({ id: projectId, ...project })),
    mapTaskData: jest.fn((taskId, task) => ({ id: taskId, parentId: null, isPublicFor: [0], ...task })),
}))
jest.mock('../Utils/HelperFunctionsCloud', () => ({
    BACKLOG_DATE_NUMERIC: Number.MAX_SAFE_INTEGER,
    DEFAULT_WORKSTREAM_ID: 'ws@default',
    FEED_PUBLIC_FOR_ALL: 0,
    OPEN_STEP: -1,
    WORKSTREAM_ID_PREFIX: 'ws@',
    generateSortIndex: jest.fn(() => 1),
}))

const {
    buildTaskEntry,
    closeInboxDay,
    detectDueDateMovesLater,
    getLocalDayBounds,
    getPeopleFeatures,
    getProjectRanks,
    isMoveOffToday,
    recordInboxDay,
    recordInboxPostponesIfChanged,
    recordInboxPriorityChange,
    resolveMilestone,
    resolveOutcome,
} = require('./inboxDayDataset')

const BACKLOG = Number.MAX_SAFE_INTEGER
const BERLIN = { zoneName: 'Europe/Berlin', offsetMinutes: null }
const HOUR = 60 * 60 * 1000
// Thu 26 Nov 2026 00:00 in Berlin (UTC+1) is 25 Nov 23:00 UTC.
const DAY_26 = Date.UTC(2026, 10, 25, 23)
const DAY_27 = DAY_26 + 24 * HOUR
const DAY_28 = DAY_27 + 24 * HOUR
const DAY = 24 * HOUR
const THU_26_9AM = DAY_26 + 9 * HOUR
const MON_30_NOON = DAY_26 + 4 * DAY + 12 * HOUR

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))

// In-memory Firestore double: path-addressed docs, merge sets, and the where() chains the Today
// queries of autoPostponeTasksCloud run against items/{projectId}/tasks.
function buildDb(initialDocs = {}) {
    const store = new Map(Object.entries(initialDocs).map(([path, data]) => [path, clone(data)]))
    const snapshotOf = (path, data) => ({
        id: path.split('/').pop(),
        exists: data !== undefined,
        data: () => clone(data),
    })
    const matches = (data, [field, op, value]) => {
        const actual = data[field] === undefined ? null : data[field]
        if (op === '==') return actual === value
        if (op === '<=') return typeof actual === 'number' && actual <= value
        if (op === 'array-contains') return Array.isArray(actual) && actual.includes(value)
        if (op === 'array-contains-any') return Array.isArray(actual) && actual.some(item => value.includes(item))
        throw new Error(`Unsupported operator ${op}`)
    }
    const query = (path, filters = []) => ({
        where: (field, op, value) => query(path, [...filters, [field, op, value]]),
        limit: () => query(path, filters),
        get: async () => ({
            docs: [...store.entries()]
                .filter(([docPath]) => {
                    const rest = docPath.slice(path.length + 1)
                    return docPath.startsWith(`${path}/`) && rest && !rest.includes('/')
                })
                .filter(([, data]) => filters.every(filter => matches(data, filter)))
                .map(([docPath, data]) => snapshotOf(docPath, data)),
        }),
        doc: id => docRef(`${path}/${id}`),
    })
    const docRef = path => ({
        path,
        get: async () => snapshotOf(path, store.get(path)),
        set: async (data, options = {}) => {
            const previous = options.merge ? store.get(path) || {} : {}
            store.set(path, { ...previous, ...clone(data) })
        },
    })
    return { store, doc: docRef, collection: path => query(path) }
}

const userData = {
    timezone: 'Europe/Berlin',
    projectIds: ['p1'],
    inFocusTaskId: 'focus',
    inFocusTaskProjectId: 'p1',
}

const openTask = fields => ({
    name: 'Task',
    inDone: false,
    done: false,
    parentId: null,
    userId: 'u1',
    currentReviewerId: 'u1',
    isPublicFor: [0],
    observersIds: [],
    dueDateByObserversIds: {},
    timesPostponed: 0,
    priority: 'none',
    created: DAY_26 - 10 * 24 * HOUR,
    ...fields,
})

const updateEvent = ({ before, after, time, id = 'evt-1', taskId = 't1' }) => ({
    id,
    time: new Date(time).toISOString(),
    params: { projectId: 'p1', taskId },
    data: { before: { data: () => before }, after: { data: () => after } },
})

describe('detectDueDateMovesLater', () => {
    test('a primary due date moved later belongs to whoever has the task on Today', () => {
        expect(
            detectDueDateMovesLater(
                openTask({ dueDate: 1 }),
                openTask({ dueDate: 2, userId: 'owner', currentReviewerId: 'reviewer' })
            )
        ).toEqual([{ userId: 'reviewer', isObservedTask: false, from: 1, to: 2 }])
        expect(
            detectDueDateMovesLater(openTask({ dueDate: 1 }), openTask({ dueDate: 2, currentReviewerId: null }))
        ).toEqual([{ userId: 'u1', isObservedTask: false, from: 1, to: 2 }])
    })

    test('earlier dates, done tasks and subtasks are not postponements', () => {
        expect(detectDueDateMovesLater(openTask({ dueDate: 2 }), openTask({ dueDate: 1 }))).toEqual([])
        expect(detectDueDateMovesLater(openTask({ dueDate: 1 }), openTask({ dueDate: 2, inDone: true }))).toEqual([])
        expect(detectDueDateMovesLater(openTask({ dueDate: 1, parentId: 'x' }), openTask({ dueDate: 2 }))).toEqual([])
        expect(detectDueDateMovesLater(null, openTask({ dueDate: 2 }))).toEqual([])
    })

    test('each observer has their own date; a former observer does not count', () => {
        const before = openTask({ dueDate: 1, observersIds: ['o1', 'o2'], dueDateByObserversIds: { o1: 1, o2: 1 } })
        const after = openTask({ dueDate: 1, observersIds: ['o1'], dueDateByObserversIds: { o1: 5, o2: 5 } })
        expect(detectDueDateMovesLater(before, after)).toEqual([{ userId: 'o1', isObservedTask: true, from: 1, to: 5 }])
    })
})

describe('isMoveOffToday', () => {
    const now = DAY_26 + 9 * HOUR
    const args = { timezoneContext: BERLIN, now }
    test('only a move from today or earlier to a later day leaves Today', () => {
        expect(isMoveOffToday({ ...args, from: DAY_26 + 8 * HOUR, to: DAY_27 + 8 * HOUR })).toBe(true)
        expect(isMoveOffToday({ ...args, from: DAY_26 - 5 * 24 * HOUR, to: BACKLOG })).toBe(true)
        expect(isMoveOffToday({ ...args, from: DAY_26 + 8 * HOUR, to: DAY_26 + 20 * HOUR })).toBe(false)
        expect(isMoveOffToday({ ...args, from: DAY_27 + 8 * HOUR, to: DAY_28 + 8 * HOUR })).toBe(false)
    })
})

describe('getLocalDayBounds', () => {
    test('uses the user time zone', () => {
        expect(getLocalDayBounds('2026-11-26', BERLIN)).toEqual({ start: DAY_26, end: DAY_27 - 1 })
        expect(getLocalDayBounds('2026-11-26', { zoneName: null, offsetMinutes: 60 })).toEqual({
            start: DAY_26,
            end: DAY_27 - 1,
        })
    })
})

describe('buildTaskEntry', () => {
    test('records the features of a task as it stands on Today', () => {
        const entry = buildTaskEntry(
            openTask({
                id: 'focus',
                name: 'x'.repeat(300),
                dueDate: DAY_26 - 2 * 24 * HOUR,
                timesPostponed: 3,
                priority: 'should_do',
                estimations: { '-1': 45 },
                parentGoalId: 'g1',
                subtaskIds: ['s1', 's2'],
                gmailData: { threadId: 'th' },
                creatorId: 'assistant-1',
            }),
            { projectId: 'p1', userId: 'u1', focusKey: 'p1:focus', timezoneContext: BERLIN, now: DAY_26 + 9 * HOUR }
        )
        expect(entry).toEqual({
            key: 'p1:focus',
            projectId: 'p1',
            taskId: 'focus',
            name: 'x'.repeat(200),
            isObservedTask: false,
            dueDate: DAY_26 - 2 * 24 * HOUR,
            overdueDays: 2,
            created: DAY_26 - 10 * 24 * HOUR,
            timesPostponed: 3,
            postponeStep: null,
            priority: 'should_do',
            estimateMinutes: 45,
            parentGoalId: 'g1',
            recurrence: 'never',
            isFocus: true,
            subtaskCount: 2,
            origin: 'email',
            creatorId: 'assistant-1',
            waitingForOther: false,
            reviewForOther: false,
            observerCount: 0,
            hasOtherObservers: false,
            othersWaiting: false,
            lastEditionDate: null,
            lastEditorId: null,
            // Not given by the caller (a postpone event): unknown, not "none".
            projectRank: null,
            milestoneStatus: 'unknown',
            milestoneKind: null,
            milestoneDate: null,
            milestoneWorkdaysLeft: null,
            milestoneAtRisk: false,
        })
    })

    test('an observed task uses the observer date and estimate', () => {
        const entry = buildTaskEntry(
            openTask({
                id: 't9',
                userId: 'owner',
                currentReviewerId: 'owner',
                dueDate: DAY_28,
                dueDateByObserversIds: { u1: DAY_26 + HOUR },
                estimationsByObserverIds: { u1: 20 },
                creatorId: 'owner',
            }),
            { projectId: 'p1', userId: 'u1', isObservedTask: true, timezoneContext: BERLIN, now: DAY_26 + 9 * HOUR }
        )
        expect(entry).toMatchObject({
            key: 'p1:t9',
            isObservedTask: true,
            dueDate: DAY_26 + HOUR,
            overdueDays: 0,
            estimateMinutes: 20,
            origin: 'other',
            // The owner has the next step: the user waits for them.
            waitingForOther: true,
            othersWaiting: false,
        })
    })

    test('records the last edit, the sidebar rank and an at-risk milestone given by the snapshot', () => {
        const goalContext = {
            goalsById: { g1: { completionMilestoneDate: MON_30_NOON, scheduleMode: 'fixed' } },
            openMilestones: [{ date: MON_30_NOON, done: false }],
        }
        const entry = buildTaskEntry(
            openTask({ id: 't1', parentGoalId: 'g1', lastEditionDate: 42, lastEditorId: 'u2', dueDate: DAY_26 }),
            { projectId: 'p1', userId: 'u1', timezoneContext: BERLIN, now: THU_26_9AM, projectRank: 3, goalContext }
        )
        expect(entry).toMatchObject({
            lastEditionDate: 42,
            lastEditorId: 'u2',
            projectRank: 3,
            milestoneStatus: 'upcoming',
            milestoneKind: 'dated',
            milestoneDate: MON_30_NOON,
            milestoneWorkdaysLeft: 3,
            milestoneAtRisk: true,
        })
    })
})

describe('getPeopleFeatures', () => {
    test('a task of the user, no one else involved', () => {
        expect(getPeopleFeatures(openTask({}), 'u1', false)).toEqual({
            waitingForOther: false,
            reviewForOther: false,
            observerCount: 0,
            hasOtherObservers: false,
            othersWaiting: false,
        })
    })

    test('reviewing another person task that others follow: others wait on the user', () => {
        const task = openTask({ userId: 'owner', currentReviewerId: 'u1', observersIds: ['u1', 'o1', 'o2', 'ws@x'] })
        expect(getPeopleFeatures(task, 'u1', false)).toEqual({
            waitingForOther: false,
            reviewForOther: true,
            observerCount: 2,
            hasOtherObservers: true,
            othersWaiting: true,
        })
    })

    test('an observed task someone else is on: the user waits', () => {
        const byPerson = openTask({ userId: 'owner', currentReviewerId: 'owner', observersIds: ['u1'] })
        expect(getPeopleFeatures(byPerson, 'u1', true)).toMatchObject({ waitingForOther: true, othersWaiting: false })
        const byTeam = openTask({ userId: 'ws@team', currentReviewerId: 'ws@team', observersIds: ['u1'] })
        expect(getPeopleFeatures(byTeam, 'u1', true)).toMatchObject({ waitingForOther: true, reviewForOther: false })
    })

    test('a task of the user own workstream: no one is waiting', () => {
        const task = openTask({ userId: 'ws@default', currentReviewerId: 'ws@default' })
        expect(getPeopleFeatures(task, 'u1', false)).toMatchObject({
            waitingForOther: false,
            reviewForOther: false,
            othersWaiting: false,
        })
    })
})

describe('resolveMilestone', () => {
    const resolve = (goal, { openMilestones = [{ date: goal?.completionMilestoneDate }] } = {}) =>
        resolveMilestone({
            goalId: 'g1',
            goalContext: { goalsById: { g1: goal }, openMilestones },
            timezoneContext: BERLIN,
            now: THU_26_9AM,
        })

    test('none without a goal; unknown when the goal was not read', () => {
        expect(resolveMilestone({ goalId: null, timezoneContext: BERLIN, now: THU_26_9AM })).toEqual({
            status: 'none',
        })
        expect(resolveMilestone({ goalId: 'g1', timezoneContext: BERLIN, now: THU_26_9AM })).toEqual({
            status: 'unknown',
        })
        expect(
            resolveMilestone({
                goalId: 'g1',
                goalContext: { goalsById: {}, openMilestones: [] },
                timezoneContext: BERLIN,
                now: THU_26_9AM,
            })
        ).toEqual({ status: 'unknown' })
    })

    test('counts workdays in the user time zone: Thu → Mon is 3, Thu → Tue is 4', () => {
        expect(resolve({ completionMilestoneDate: MON_30_NOON })).toEqual({
            status: 'upcoming',
            kind: 'dated',
            date: MON_30_NOON,
            overdueDays: 0,
            workdaysLeft: 3,
        })
        expect(resolve({ completionMilestoneDate: MON_30_NOON + DAY })).toMatchObject({ workdaysLeft: 4 })
        expect(resolve({ completionMilestoneDate: MON_30_NOON, scheduleMode: 'dynamic' })).toMatchObject({
            kind: 'period',
        })
    })

    test('overdue within 14 days, stale after', () => {
        expect(resolve({ completionMilestoneDate: THU_26_9AM - 3 * DAY })).toMatchObject({
            status: 'overdue',
            overdueDays: 3,
            workdaysLeft: 1,
        })
        expect(resolve({ completionMilestoneDate: THU_26_9AM - 20 * DAY })).toMatchObject({ status: 'stale' })
    })

    test('no milestone: deleted, complete or Backlog goal, or a closed milestone', () => {
        expect(resolve(null, { openMilestones: [] })).toEqual({ status: 'none' })
        expect(resolve({ completionMilestoneDate: MON_30_NOON, progress: 100 })).toEqual({ status: 'none' })
        expect(
            resolve({ completionMilestoneDate: MON_30_NOON, progress: 'DYNAMIC_PERCENT', dynamicProgress: 100 })
        ).toEqual({ status: 'none' })
        expect(resolve({ completionMilestoneDate: BACKLOG })).toEqual({ status: 'none' })
        expect(resolve({ completionMilestoneDate: MON_30_NOON }, { openMilestones: [] })).toEqual({ status: 'none' })
        expect(
            resolve(
                { completionMilestoneDate: MON_30_NOON, ownerId: 'u1' },
                { openMilestones: [{ date: MON_30_NOON, ownerId: 'someone-else' }] }
            )
        ).toEqual({ status: 'none' })
    })
})

describe('getProjectRanks', () => {
    test('the sidebar order: higher sort index first, then by name', () => {
        const ranks = getProjectRanks(
            [
                { id: 'low', name: 'Zulu', sortIndexByUser: { u1: 10 } },
                { id: 'tie-b', name: 'beta', sortIndexByUser: { u1: 50 } },
                { id: 'tie-a', name: 'Alpha', sortIndexByUser: { u1: 50 } },
                { id: 'none', name: 'No index', sortIndexByUser: { u2: 99 } },
            ],
            'u1'
        )
        expect(Object.fromEntries(ranks)).toEqual({ 'tie-a': 0, 'tie-b': 1, low: 2, none: 3 })
    })
})

describe('recordInboxPostponesIfChanged', () => {
    test('records a swipe off Today under the user local day, with the task as it was', async () => {
        const db = buildDb({ 'users/u1': userData })
        const before = openTask({ dueDate: DAY_26 + 8 * HOUR, priority: 'could_do', timesPostponed: 1 })
        const after = {
            ...before,
            dueDate: DAY_27 + 8 * HOUR,
            priority: 'none',
            timesPostponed: 2,
            lastEditorId: 'u1',
            lastEditionDate: 77,
        }
        // 23:30 in Berlin on the 26th.
        const recorded = await recordInboxPostponesIfChanged(updateEvent({ before, after, time: DAY_27 - HOUR / 2 }), {
            db,
        })

        expect(recorded).toBe(1)
        const event = db.store.get('users/u1/inboxDays/2026-11-26/events/evt-1')
        expect(event).toMatchObject({
            schemaVersion: 4,
            at: DAY_27 - HOUR / 2,
            key: 'p1:t1',
            isObservedTask: false,
            from: DAY_26 + 8 * HOUR,
            to: DAY_27 + 8 * HOUR,
            toSomeday: false,
            editorId: 'u1',
            editionDate: 77,
            task: {
                key: 'p1:t1',
                priority: 'could_do',
                timesPostponed: 1,
                overdueDays: 0,
                projectRank: null,
                milestoneStatus: 'none',
            },
        })
    })

    test('after local midnight the move belongs to the new day', async () => {
        const db = buildDb({ 'users/u1': userData })
        const before = openTask({ dueDate: DAY_26 + 8 * HOUR })
        const after = { ...before, dueDate: BACKLOG }
        await recordInboxPostponesIfChanged(updateEvent({ before, after, time: DAY_27 + HOUR / 2 }), { db })
        expect(db.store.get('users/u1/inboxDays/2026-11-27/events/evt-1')).toMatchObject({ toSomeday: true })
    })

    test('ignores assistants, moves that stay on Today and every other write', async () => {
        const db = buildDb({ 'users/u1': userData })
        const before = openTask({ dueDate: DAY_26 + 8 * HOUR, currentReviewerId: 'assistant-1' })
        const after = { ...before, dueDate: DAY_27 + 8 * HOUR }
        expect(
            await recordInboxPostponesIfChanged(updateEvent({ before, after, time: DAY_26 + 9 * HOUR }), { db })
        ).toBe(0)

        const sameDay = openTask({ dueDate: DAY_26 + 8 * HOUR })
        expect(
            await recordInboxPostponesIfChanged(
                updateEvent({
                    before: sameDay,
                    after: { ...sameDay, dueDate: DAY_26 + 20 * HOUR },
                    time: DAY_26 + 9 * HOUR,
                }),
                { db }
            )
        ).toBe(0)
        expect(
            await recordInboxPostponesIfChanged(
                updateEvent({ before: sameDay, after: { ...sameDay, name: 'Renamed' }, time: DAY_26 + 9 * HOUR }),
                { db }
            )
        ).toBe(0)
        expect([...db.store.keys()].filter(path => path.includes('/events/'))).toEqual([])
    })

    test('never throws', async () => {
        const db = { doc: () => ({ get: () => Promise.reject(new Error('unavailable')) }) }
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        const before = openTask({ dueDate: DAY_26 + 8 * HOUR })
        await expect(
            recordInboxPostponesIfChanged(
                updateEvent({ before, after: { ...before, dueDate: DAY_28 }, time: DAY_26 + 9 * HOUR }),
                {
                    db,
                }
            )
        ).resolves.toBe(0)
        warn.mockRestore()
    })
})

describe('recordInboxPriorityChange', () => {
    const at = THU_26_9AM
    const today = fields => openTask({ dueDate: DAY_26 + 8 * HOUR, lastEditionDate: 1, ...fields })
    const change = async (before, fields, docs = {}) => {
        const db = buildDb({ 'users/u1': userData, ...docs })
        const after = { ...before, lastEditorId: 'u1', lastEditionDate: 77, ...fields }
        const recorded = await recordInboxPriorityChange(updateEvent({ before, after, time: at }), { db })
        const path = 'users/u1/inboxDays/2026-11-26/priorityChanges/evt-1'
        expect(db.store.has(path)).toBe(recorded)
        return db.store.get(path)
    }

    test('records a Must or Should set or taken away in the task list, with the task as it was', async () => {
        expect(await change(today({ priority: 'could_do' }), { priority: 'must_do' })).toMatchObject({
            schemaVersion: 4,
            at,
            key: 'p1:t1',
            from: 'could_do',
            to: 'must_do',
            editorId: 'u1',
            editionDate: 77,
            viaUndo: false,
            task: { key: 'p1:t1', priority: 'could_do', overdueDays: 0 },
        })
        expect(await change(today({ priority: 'should_do' }), { priority: 'none' })).toMatchObject({ to: 'none' })
        // An assistant's change is told apart by its editor.
        expect(await change(today(), { priority: 'should_do', lastEditorId: 'assistant-1' })).toMatchObject({
            editorId: 'assistant-1',
        })
        // Undo restores the priority without stamping an edit.
        expect(await change(today({ priority: 'must_do', lastEditionDate: 77 }), { priority: 'none' })).toMatchObject({
            viaUndo: true,
        })
    })

    test('leaves out the changes of an applied round of "Plan my day"', async () => {
        const round = appliedAt => ({ 'users/u1/inboxDays/2026-11-26/priorityRounds/r1': { appliedAt } })
        expect(await change(today(), { priority: 'must_do' }, round(77))).toBeUndefined()
        expect(await change(today(), { priority: 'must_do' }, round(76))).toMatchObject({ to: 'must_do' })
    })

    test('ignores everything that is no choice for today', async () => {
        const must = today({ priority: 'must_do' })
        for (const [before, fields] of [
            [must, { name: 'Renamed' }],
            [today(), { priority: 'could_do' }],
            [must, { priority: 'none', dueDate: DAY_27 + 8 * HOUR }], // a postpone, already an event
            [today({ dueDate: DAY_28 }), { priority: 'must_do' }],
            [must, { priority: 'none', done: true, inDone: true }],
            [today({ parentId: 'parent' }), { priority: 'must_do' }],
            [today({ currentReviewerId: 'assistant-1' }), { priority: 'must_do' }],
        ]) {
            expect(await change(before, fields)).toBeUndefined()
        }
    })

    test('never throws', async () => {
        const db = { doc: () => ({ get: () => Promise.reject(new Error('unavailable')) }) }
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        const event = updateEvent({ before: today(), after: today({ priority: 'must_do' }), time: at })
        await expect(recordInboxPriorityChange(event, { db })).resolves.toBe(false)
        expect(warn).toHaveBeenCalled()
        warn.mockRestore()
    })
})

describe('resolveOutcome', () => {
    const dayEnd = DAY_27 - 1
    const entry = { key: 'p1:t1', isObservedTask: false }
    const move = { key: 'p1:t1', at: DAY_26 + 9 * HOUR }

    test('done, gone, left and postponed', () => {
        expect(resolveOutcome({ entry, taskData: { inDone: true, completed: 5 }, userId: 'u1', dayEnd })).toMatchObject(
            {
                result: 'done',
                completedAt: 5,
            }
        )
        expect(resolveOutcome({ entry, taskData: null, userId: 'u1', dayEnd })).toMatchObject({ result: 'gone' })
        expect(resolveOutcome({ entry, current: { dueDate: DAY_26 }, userId: 'u1', dayEnd })).toMatchObject({
            result: 'left',
        })
        expect(
            resolveOutcome({ entry, current: { dueDate: DAY_27 + HOUR }, userId: 'u1', dayEnd, events: [move] })
        ).toMatchObject({ result: 'postponed', postponeCount: 1, lastPostponedAt: move.at })
        expect(
            resolveOutcome({ entry, taskData: openTask({ dueDate: BACKLOG }), userId: 'u1', dayEnd, events: [move] })
        ).toMatchObject({ result: 'postponed', dueDate: BACKLOG })
    })

    test('a later date without a move that day was set after the day ended: the user left it', () => {
        expect(resolveOutcome({ entry, taskData: openTask({ dueDate: DAY_28 }), userId: 'u1', dayEnd })).toEqual({
            result: 'left',
            dueDate: DAY_28,
            movedAfterDay: true,
            postponeCount: 0,
            lastPostponedAt: null,
        })
    })
})

describe('recordInboxDay', () => {
    const baseDocs = () => ({
        'users/u1': userData,
        'projects/p1': { active: true, userIds: ['u1'] },
        'items/p1/tasks/overdue': openTask({ name: 'Overdue', dueDate: DAY_26 - 2 * 24 * HOUR }),
        'items/p1/tasks/today': openTask({ name: 'Today', dueDate: DAY_26 + 8 * HOUR }),
        'items/p1/tasks/focus': openTask({ name: 'Focus', dueDate: DAY_26 + 9 * HOUR }),
        'items/p1/tasks/doneLater': openTask({ name: 'Will be done', dueDate: DAY_26 + 10 * HOUR }),
        'items/p1/tasks/swiped': openTask({ name: 'Swiped', dueDate: DAY_26 + 11 * HOUR }),
        'items/p1/tasks/tomorrow': openTask({ name: 'Tomorrow', dueDate: DAY_27 + 8 * HOUR }),
        'items/p1/tasks/someday': openTask({ name: 'Someday', dueDate: BACKLOG }),
        'items/p1/tasks/done': openTask({ name: 'Done', dueDate: DAY_26, inDone: true, done: true }),
        'items/p1/tasks/sub': openTask({ name: 'Sub', dueDate: DAY_26, parentId: 'today' }),
        'items/p1/tasks/observed': openTask({
            name: 'Observed',
            userId: 'owner',
            currentReviewerId: 'owner',
            dueDate: DAY_28,
            observersIds: ['u1'],
            dueDateByObserversIds: { u1: DAY_26 + 7 * HOUR },
        }),
    })
    const keysOf = list => list.map(entry => entry.taskId).sort()

    test('snapshots the Today list once per local day', async () => {
        const db = buildDb(baseDocs())
        const firstRun = DAY_26 + 10 * 60 * 1000 // 00:10 in Berlin
        const result = await recordInboxDay({ db, userId: 'u1', userData, now: firstRun, clock: () => 0 })
        expect(result).toMatchObject({ recorded: true, localDateKey: '2026-11-26', taskCount: 6 })

        const day = db.store.get('users/u1/inboxDays/2026-11-26')
        expect(day).toMatchObject({
            schemaVersion: 4,
            snapshotAt: firstRun,
            snapshotLocalTime: '00:10',
            projectCount: 1,
            taskCount: 6,
        })
        expect(keysOf(day.tasks)).toEqual(['doneLater', 'focus', 'observed', 'overdue', 'swiped', 'today'])
        expect(day.tasks.find(entry => entry.taskId === 'focus').isFocus).toBe(true)
        expect(day.tasks.find(entry => entry.taskId === 'observed')).toMatchObject({
            isObservedTask: true,
            origin: 'self',
        })
        expect(day.tasks.find(entry => entry.taskId === 'overdue').overdueDays).toBe(2)

        expect(await recordInboxDay({ db, userId: 'u1', userData, now: firstRun + HOUR, clock: () => 0 })).toEqual({
            recorded: false,
            reason: 'already-recorded',
            localDateKey: '2026-11-26',
        })
    })

    test('the next day closes the day: done, postponed, left, gone and tasks added during the day', async () => {
        const db = buildDb(baseDocs())
        await recordInboxDay({ db, userId: 'u1', userData, now: DAY_26 + 10 * 60 * 1000, clock: () => 0 })
        const day26Predictions = db.store.get('users/u1/inboxDays/2026-11-26').tasks.map(entry => entry.prediction)

        // During the 26th.
        const swipe = async (taskId, to, time, id) => {
            const path = `items/p1/tasks/${taskId}`
            const before = db.store.get(path)
            const after = { ...before, dueDate: to, timesPostponed: (before.timesPostponed || 0) + 1 }
            await recordInboxPostponesIfChanged(updateEvent({ before, after, time, id, taskId }), { db })
            db.store.set(path, after)
        }
        await swipe('swiped', DAY_27 + 8 * HOUR, DAY_26 + 8 * HOUR, 'e-swiped') // to tomorrow (= the 27th)
        db.store.set('items/p1/tasks/doneLater', {
            ...db.store.get('items/p1/tasks/doneLater'),
            inDone: true,
            done: true,
            completed: DAY_26 + 12 * HOUR,
        })
        db.store.delete('items/p1/tasks/today')
        // The postpone block of "Plan my day" (AT-3177): one confirmed with another date, two kept.
        db.store.set('users/u1/inboxDays/2026-11-26/suggestions/r1', {
            appliedAt: DAY_26 + 8 * HOUR,
            offered: [
                {
                    key: 'p1:swiped',
                    accepted: true,
                    preselected: true,
                    suggestedDestination: '1w',
                    destination: '1d',
                },
                { key: 'p1:doneLater', accepted: false, preselected: false, suggestedDestination: '1w' },
                { key: 'p1:focus', accepted: false, preselected: false, suggestedDestination: '1w' },
            ],
        })
        db.store.set(
            'items/p1/tasks/addedPostponed',
            openTask({ name: 'New, postponed', created: DAY_26 + 9 * HOUR, dueDate: DAY_26 + 9 * HOUR })
        )
        await swipe('addedPostponed', DAY_28, DAY_26 + 9 * HOUR + 60000, 'e-added')
        db.store.set(
            'items/p1/tasks/addedLeft',
            openTask({ name: 'New, left', created: DAY_26 + 13 * HOUR, dueDate: DAY_26 + 13 * HOUR })
        )
        // A move before the 27th's snapshot (the nightly auto-postpone at 00:05) is not about the 26th.
        await swipe('overdue', DAY_28 + 24 * HOUR, DAY_27 + 5 * 60 * 1000, 'e-nightly')

        const result = await recordInboxDay({
            db,
            userId: 'u1',
            userData,
            now: DAY_27 + 10 * 60 * 1000,
            clock: () => 0,
        })
        expect(result).toMatchObject({ recorded: true, localDateKey: '2026-11-27', closeResult: { closed: true } })

        const closed = db.store.get('users/u1/inboxDays/2026-11-26')
        const outcomeOf = taskId => closed.tasks.find(entry => entry.taskId === taskId).outcome
        expect(outcomeOf('doneLater')).toMatchObject({ result: 'done', completedAt: DAY_26 + 12 * HOUR })
        expect(outcomeOf('swiped')).toMatchObject({ result: 'postponed', postponeCount: 1, dueDate: DAY_27 + 8 * HOUR })
        expect(outcomeOf('today')).toMatchObject({ result: 'gone' })
        expect(outcomeOf('focus')).toMatchObject({ result: 'left' })
        expect(outcomeOf('observed')).toMatchObject({ result: 'left' })
        // Left on the 26th, moved by the nightly run after the day ended.
        expect(outcomeOf('overdue')).toMatchObject({ result: 'left', movedAfterDay: true, postponeCount: 0 })
        expect(closed.counts).toEqual({ listed: 6, done: 1, postponed: 1, left: 3, gone: 1 })

        expect(keysOf(closed.addedTasks)).toEqual(['addedLeft', 'addedPostponed'])
        const addedOutcome = taskId => closed.addedTasks.find(entry => entry.taskId === taskId).outcome
        expect(addedOutcome('addedPostponed')).toMatchObject({ result: 'postponed', dueDate: DAY_28 })
        expect(addedOutcome('addedLeft')).toMatchObject({ result: 'left' })
        expect(closed).toMatchObject({ postponeEventCount: 2, postponeEventsBeforeSnapshot: 0 })

        expect(closed.suggestionCounts).toEqual({
            offered: 3,
            accepted: 1,
            declined: 2,
            redirected: 1,
            declinedDone: 1,
        })
        expect(closed.tasks.find(entry => entry.taskId === 'swiped').suggestion).toEqual({
            accepted: true,
            preselected: true,
            suggestedDestination: '1w',
            destination: '1d',
        })
        expect(closed.tasks.find(entry => entry.taskId === 'overdue')).not.toHaveProperty('suggestion')

        // The 27th's list: what was left plus what was postponed to the 27th.
        const next = db.store.get('users/u1/inboxDays/2026-11-27')
        expect(keysOf(next.tasks)).toEqual(['addedLeft', 'focus', 'observed', 'swiped', 'tomorrow'])

        // The 26th was predicted from nothing (no closed day before it), so nothing was scored; the
        // 27th learned from the closed 26th.
        expect(closed.predictionScore).toMatchObject({ scored: 0, triagePrecision: null })
        expect(day26Predictions.every(prediction => prediction.basis === 'none')).toBe(true)
        expect(next.predictionDays).toBe(1)
        // Far too few scored predictions to preselect anything.
        expect(next.predictionReliability).toEqual({ n: 0, doneMisses: 0, projects: {} })
        expect(next.tasks.every(entry => entry.prediction.preselect === false)).toBe(true)
        expect(next.tasks.find(entry => entry.taskId === 'swiped').prediction).toMatchObject({ basis: 'task' })
        expect(next.tasks.find(entry => entry.taskId === 'focus').prediction.hardLimits).toEqual(['focus'])
    })

    test('a closed day is not closed twice and a missing day is skipped', async () => {
        const db = buildDb({ 'users/u1/inboxDays/2026-11-26': { tasks: [], closedAt: 1 } })
        const args = { db, userId: 'u1', timezoneContext: BERLIN, todayEntries: [], now: DAY_27 }
        expect(await closeInboxDay({ ...args, localDateKey: '2026-11-26' })).toEqual({
            closed: false,
            reason: 'already-closed',
        })
        expect(await closeInboxDay({ ...args, localDateKey: '2026-11-25' })).toEqual({
            closed: false,
            reason: 'missing',
        })
    })

    test('the snapshot reads the sidebar order and each goal milestone', async () => {
        const twoProjects = { ...userData, projectIds: ['p1', 'p2'] }
        const db = buildDb({
            'users/u1': twoProjects,
            'projects/p1': { active: true, name: 'Work', sortIndexByUser: { u1: 5 } },
            'projects/p2': { active: true, name: 'Home', sortIndexByUser: { u1: 9 } },
            'items/p1/tasks/goalTask': openTask({ dueDate: DAY_26 + 8 * HOUR, parentGoalId: 'g1' }),
            'items/p1/tasks/deletedGoal': openTask({ dueDate: DAY_26 + 8 * HOUR, parentGoalId: 'gone' }),
            'items/p2/tasks/plain': openTask({ dueDate: DAY_26 + 8 * HOUR }),
            'goals/p1/items/g1': {
                completionMilestoneDate: MON_30_NOON,
                scheduleMode: 'fixed',
                progress: 'DYNAMIC_PERCENT',
                dynamicProgress: 20,
                ownerId: 'ALL_USERS',
            },
            'goalsMilestones/p1/milestonesItems/m1': { date: MON_30_NOON, done: false, ownerId: 'ALL_USERS' },
            'goalsMilestones/p1/milestonesItems/old': { date: DAY_26 - 7 * DAY, done: true, ownerId: 'ALL_USERS' },
        })
        await recordInboxDay({ db, userId: 'u1', userData: twoProjects, now: THU_26_9AM, clock: () => 0 })

        const day = db.store.get('users/u1/inboxDays/2026-11-26')
        const entryOf = taskId => day.tasks.find(entry => entry.taskId === taskId)
        expect(day).toMatchObject({ schemaVersion: 4, projectCount: 2, taskCount: 3 })
        expect(entryOf('plain')).toMatchObject({ projectRank: 0, milestoneStatus: 'none', milestoneAtRisk: false })
        expect(entryOf('goalTask')).toMatchObject({
            projectRank: 1,
            milestoneStatus: 'upcoming',
            milestoneKind: 'dated',
            milestoneWorkdaysLeft: 3,
            milestoneAtRisk: true,
        })
        expect(entryOf('deletedGoal')).toMatchObject({ milestoneStatus: 'none' })
    })

    test('unreadable goals leave the milestone unknown and do not fail the snapshot', async () => {
        const db = buildDb({
            ...baseDocs(),
            'items/p1/tasks/goalTask': openTask({ dueDate: DAY_26 + 8 * HOUR, parentGoalId: 'g1' }),
        })
        const collection = db.collection
        db.collection = path => {
            if (path.startsWith('goalsMilestones/')) throw new Error('unavailable')
            return collection(path)
        }
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        await recordInboxDay({ db, userId: 'u1', userData, now: THU_26_9AM, clock: () => 0 })
        warn.mockRestore()

        const day = db.store.get('users/u1/inboxDays/2026-11-26')
        expect(day.tasks.find(entry => entry.taskId === 'goalTask')).toMatchObject({ milestoneStatus: 'unknown' })
        expect(day.taskCount).toBe(7)
    })

    test('the snapshot time is when the list was read, after the nightly moves of the same run', async () => {
        const db = buildDb(baseDocs())
        const runStart = DAY_26 + 5 * 60 * 1000
        const readAt = runStart + 40 * 1000
        await recordInboxDay({ db, userId: 'u1', userData, now: runStart, clock: () => readAt })
        expect(db.store.get('users/u1/inboxDays/2026-11-26').snapshotAt).toBe(readAt)
    })

    test('never throws', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        const db = { doc: () => ({ get: () => Promise.reject(new Error('unavailable')) }) }
        await expect(recordInboxDay({ db, userId: 'u1', userData, now: DAY_26, clock: () => 0 })).resolves.toEqual({
            recorded: false,
            reason: 'failed',
        })
        warn.mockRestore()
    })
})
