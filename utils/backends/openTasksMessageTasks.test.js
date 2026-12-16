/**
 * AT-3301: email ("message") tasks are ordinary rows of the task list, not a separate Messages
 * section. Driven through the REAL open-tasks watcher pipeline (harness of
 * openTasksProjectMove.test.js): an email task must land in the main list, sorted by priority and
 * sortIndex together with the other tasks, grouped by goal, listed exactly once and counted once.
 * Synthetic fixtures only.
 */

const mockDispatch = jest.fn()

const mockState = {
    currentUser: { uid: 'user-1', workstreams: {} },
    loggedUser: { uid: 'user-1', isAnonymous: false, numberTodayTasks: 10 },
    globalDataByProject: {},
    taskListWatchersVars: {},
    hashtagFilters: new Map(),
    taskPriorityFilters: [],
    taskVmStateFilters: [],
    taskVmStatesByTask: {},
    subtaskByTaskStore: {},
    taskListSingleLoading: {},
}

jest.mock('../../redux/store', () => ({
    dispatch: (...args) => mockDispatch(...args),
    getState: () => mockState,
}))

jest.mock('../../components/TaskListView/Utils/TasksHelper', () => ({
    BACKLOG_DATE_NUMERIC: Number.MAX_SAFE_INTEGER,
    BACKLOG_DATE_STRING: 'Someday',
}))

jest.mock('../../components/Workstreams/WorkstreamHelper', () => ({
    DEFAULT_WORKSTREAM_ID: 'default',
    WORKSTREAM_ID_PREFIX: 'ws_',
}))

jest.mock('../../components/GoalsView/GoalsHelper', () => ({
    BACKLOG_MILESTONE_ID: 'backlog',
    DYNAMIC_PERCENT: 'dynamic',
    getOwnerId: jest.fn(),
}))

jest.mock('../../components/HashtagFilters/FilterHelpers/FilterTasks', () => ({
    filterOpenTasks: jest.fn(tasks => tasks),
}))

jest.mock('../../components/TaskListView/PriorityFilters/taskPriorityFilterHelper', () => ({
    filterOpenTasksSectionsByPriority: jest.fn(tasks => tasks),
    filterOpenTasksSectionsByVmState: jest.fn(tasks => tasks),
}))

jest.mock('../EstimationHelper', () => ({
    ESTIMATION_0_MIN: 0,
    getEstimationRealValue: jest.fn((projectId, estimation) => estimation),
}))

const listeners = []

const buildQuery = () => {
    const query = {
        where: () => query,
        orderBy: () => query,
        limit: () => query,
        onSnapshot: (...args) => {
            listeners.push(typeof args[0] === 'function' ? args[0] : args[1])
            return jest.fn()
        },
    }
    return query
}

jest.mock('./firestore', () => ({
    getDb: () => ({
        collection: () => buildQuery(),
        doc: () => ({ get: async () => ({ exists: false, data: () => null }), onSnapshot: () => jest.fn() }),
    }),
    globalWatcherUnsub: {},
    mapGoalData: jest.fn(),
    mapMilestoneData: jest.fn(),
    mapTaskData: (id, data) => ({ id, ...data }),
}))

import {
    AMOUNT_TASKS_INDEX,
    CALENDAR_TASK_INDEX,
    MAIN_TASK_INDEX,
    MENTION_TASK_INDEX,
    SUGGESTED_TASK_INDEX,
    WORKFLOW_TASK_INDEX,
    isMessageTask,
    unwatchOpenTasks,
    watchOpenTasks,
} from './openTasks'
import { resetOpenTasksBackgroundHydrationQueue } from './openTasksBackgroundQueue'
import { resetOptimisticTaskCreates } from './Tasks/optimisticTaskCreate'
import { stopAllOptimisticTaskSettlements } from './Tasks/optimisticTaskSettlement'
import { resetLocalTaskProjectMoves } from './Tasks/localTaskProjectMoves'

const PROJECT = 'project-a'

const buildRawTask = (overrides = {}) => ({
    name: 'task',
    extendedName: 'task',
    inDone: false,
    done: false,
    completed: null,
    currentReviewerId: 'user-1',
    userId: 'user-1',
    userIds: ['user-1'],
    isPublicFor: [0, 'user-1'],
    observersIds: [],
    dueDateByObserversIds: {},
    estimationsByObserverIds: {},
    dueDate: Date.now(),
    estimations: { open: 0 },
    stepHistory: ['open'],
    sortIndex: 100,
    parentId: null,
    parentGoalId: null,
    parentGoalIsPublicFor: null,
    genericData: null,
    suggestedBy: null,
    calendarData: null,
    gmailData: null,
    subtaskIds: [],
    priority: 'none',
    ...overrides,
})

const emailData = {
    origin: 'gmail_label_follow_up',
    messageId: 'msg-1',
    threadId: 'thread-1',
    gmailEmail: 'owner@example.com',
    receivedAt: 1000,
}

const change = (type, id, data) => ({ type, doc: { id, data: () => data } })

describe('AT-3301: message tasks are ordinary rows of the task list', () => {
    const published = []
    let listenerIndex
    const today = () => published[published.length - 1][0]
    const mainIdsByGoal = () =>
        Object.fromEntries(today()[MAIN_TASK_INDEX].map(([goalId, tasks]) => [goalId, tasks.map(t => t.id)]))
    const allListedIds = day => {
        const ids = []
        const walk = node => {
            if (Array.isArray(node)) node.forEach(walk)
            else if (node && typeof node === 'object' && typeof node.id === 'string' && 'userIds' in node)
                ids.push(node.id)
        }
        day.forEach((entry, index) => {
            if (index > AMOUNT_TASKS_INDEX + 1) walk(entry)
        })
        return ids
    }

    const deliver = changes => {
        listeners[listenerIndex]({
            docChanges: () => changes,
            docs: changes.filter(item => item.type !== 'removed').map(item => item.doc),
            size: changes.length,
            empty: changes.length === 0,
            forEach: callback => changes.forEach(item => callback(item.doc)),
            metadata: { fromCache: false, hasPendingWrites: false },
        })
    }

    beforeEach(() => {
        listeners.length = 0
        published.length = 0
        stopAllOptimisticTaskSettlements()
        resetOptimisticTaskCreates()
        resetLocalTaskProjectMoves()
        resetOpenTasksBackgroundHydrationQueue()
        mockDispatch.mockClear()
        listenerIndex = listeners.length
        watchOpenTasks(PROJECT, tasks => published.push(tasks), false, false, false, `${PROJECT}user-1`)
    })

    afterEach(() => {
        unwatchOpenTasks(PROJECT, 'user-1')
    })

    it('lists email tasks in the main list, sorted by priority together with normal tasks', () => {
        deliver([
            change('added', 'normal-low', buildRawTask({ sortIndex: 400, priority: 'none' })),
            change('added', 'mail-must', buildRawTask({ sortIndex: 100, priority: 'must_do', gmailData: emailData })),
            change('added', 'normal-should', buildRawTask({ sortIndex: 300, priority: 'should_do' })),
            change('added', 'mail-none', buildRawTask({ sortIndex: 500, priority: 'none', gmailData: emailData })),
        ])

        expect(mainIdsByGoal()).toEqual({ 0: ['mail-must', 'normal-should', 'mail-none', 'normal-low'] })
        expect(today()[AMOUNT_TASKS_INDEX]).toBe(4)
    })

    it('has no separate Messages bucket any more', () => {
        deliver([change('added', 'mail', buildRawTask({ gmailData: emailData }))])

        // Indexes 0..11; the retired Messages slot (12) is gone.
        expect(today()).toHaveLength(CALENDAR_TASK_INDEX + 2)
        expect(allListedIds(today())).toEqual(['mail'])
    })

    it('groups an email task under its goal like any other task', () => {
        const inGoal = { parentGoalId: 'goal-1', parentGoalIsPublicFor: [0] }
        deliver([
            change('added', 'goal-normal', buildRawTask({ ...inGoal, sortIndex: 200 })),
            change('added', 'goal-mail', buildRawTask({ ...inGoal, sortIndex: 100, gmailData: emailData })),
            change('added', 'loose-mail', buildRawTask({ gmailData: emailData })),
        ])

        expect(mainIdsByGoal()).toEqual({ 'goal-1': ['goal-normal', 'goal-mail'], 0: ['loose-mail'] })
    })

    it('routes suggested, mentioned and shared email tasks exactly like non-email tasks', () => {
        deliver([
            change('added', 'mail-suggested', buildRawTask({ gmailData: emailData, suggestedBy: 'assistant-1' })),
            change('added', 'mail-mention', buildRawTask({ gmailData: emailData, genericData: { type: 'mention' } })),
            change('added', 'mail-shared', buildRawTask({ gmailData: emailData, userIds: ['user-1', 'user-2'] })),
        ])

        const day = today()
        expect(day[MAIN_TASK_INDEX]).toEqual([])
        expect(JSON.stringify(day[SUGGESTED_TASK_INDEX])).toContain('mail-suggested')
        expect(JSON.stringify(day[MENTION_TASK_INDEX])).toContain('mail-mention')
        expect(JSON.stringify(day[WORKFLOW_TASK_INDEX])).toContain('mail-shared')
        expect(allListedIds(day).sort()).toEqual(['mail-mention', 'mail-shared', 'mail-suggested'])
    })

    it('keeps an email task listed once when its reply state or priority changes', () => {
        deliver([
            change('added', 'normal', buildRawTask({ sortIndex: 300, priority: 'should_do' })),
            change(
                'added',
                'mail',
                buildRawTask({ sortIndex: 100, gmailData: emailData, messageData: { needsReply: true } })
            ),
        ])
        deliver([
            change(
                'modified',
                'mail',
                buildRawTask({
                    sortIndex: 100,
                    priority: 'must_do',
                    gmailData: emailData,
                    messageData: { needsReply: false },
                })
            ),
        ])

        expect(mainIdsByGoal()).toEqual({ 0: ['mail', 'normal'] })
        expect(allListedIds(today())).toHaveLength(2)
        expect(today()[AMOUNT_TASKS_INDEX]).toBe(2)
    })

    it('removes a completed email task from the main list', () => {
        deliver([
            change('added', 'normal', buildRawTask()),
            change('added', 'mail', buildRawTask({ gmailData: emailData })),
        ])
        deliver([change('modified', 'mail', buildRawTask({ gmailData: emailData, inDone: true }))])

        expect(mainIdsByGoal()).toEqual({ 0: ['normal'] })
        expect(today()[AMOUNT_TASKS_INDEX]).toBe(1)
    })
})

describe('isMessageTask (AT-3301, the Messages filter chip)', () => {
    it('is true for an own email task, whatever its reply state', () => {
        expect(isMessageTask({ gmailData: emailData, userIds: ['user-1'] })).toBe(true)
        expect(isMessageTask({ gmailData: emailData, userIds: ['user-1'], messageData: { needsReply: false } })).toBe(
            true
        )
    })

    it('is false for normal tasks, shared email tasks and missing input', () => {
        expect(isMessageTask({ userIds: ['user-1'], messageData: { needsReply: true } })).toBe(false)
        expect(isMessageTask({ gmailData: emailData, userIds: ['user-1', 'user-2'] })).toBe(false)
        expect(isMessageTask(null)).toBe(false)
    })
})
