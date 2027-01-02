/**
 * AT-3459: the lists change when the completion is written locally, so nothing may wait for the
 * server before that write. Undo used to read the task from the server first, and the empty goal or
 * project around a ticked-off task stayed on screen for the whole round trip.
 */

jest.mock('firebase/compat/app', () => ({
    __esModule: true,
    default: {
        firestore: {
            FieldValue: {
                increment: amount => ({ __increment: amount }),
                serverTimestamp: () => ({ __serverTimestamp: true }),
                delete: () => ({ __delete: true }),
                arrayUnion: (...values) => ({ __arrayUnion: values }),
                arrayRemove: (...values) => ({ __arrayRemove: values }),
            },
        },
    },
}))

jest.mock('../firestore', () => {
    const generated = {}
    let counter = 10000
    const overrides = {
        getDb: () => ({
            doc: path => ({
                path,
                get: options => {
                    global.__COMPLETION_READS__.push({ path, source: options?.source || 'default' })
                    // A slow connection: the server never answers during the test.
                    if (options?.source !== 'cache') return new Promise(() => {})
                    return Promise.resolve({ exists: true, data: () => ({ name: 'Write the plan', inDone: false }) })
                },
            }),
        }),
        generateSortIndex: () => (counter += 1),
        generateNegativeSortIndex: () => -(counter += 1),
        generateNegativeSortTaskIndex: () => -(counter += 1),
        getId: () => `generated-${(counter += 1)}`,
        getObjectFollowersIds: async () => [],
        getMentionedUsersIdsWhenEditText: () => [],
    }
    return new Proxy(
        {},
        {
            get: (target, prop) => {
                if (prop === '__esModule') return true
                if (Object.prototype.hasOwnProperty.call(overrides, prop)) return overrides[prop]
                if (typeof prop !== 'string') return undefined
                // An object rather than undefined: unrelated modules in this very large import
                // graph read properties off these helpers at module-eval time.
                if (!generated[prop]) generated[prop] = jest.fn(() => ({}))
                return generated[prop]
            },
        }
    )
})

jest.mock('../../../functions/BatchWrapper/batchWrapper', () => ({
    BatchWrapper: class {
        constructor() {
            this.writes = []
        }
        update(ref, data) {
            this.writes.push({ path: ref && ref.path, data })
        }
        set(ref, data) {
            this.writes.push({ path: ref && ref.path, data })
        }
        delete(ref) {
            this.writes.push({ path: ref && ref.path, deleted: true })
        }
        async commit() {
            global.__COMPLETION_WRITES__.push(...this.writes)
        }
    },
}))

jest.mock('../../undo/undoActions', () => ({
    __esModule: true,
    buildObjectUpdateOperation: jest.fn(),
    buildTaskCreateOperation: jest.fn(),
    buildTaskUpdateOperation: jest.fn((projectId, taskId, before, after) => ({ projectId, taskId, before, after })),
    MAX_UNDO_OPERATIONS: 10,
    queueUndoAction: jest.fn(),
}))

import { moveTasksFromOpen } from './tasksFirestore'
import { queueUndoAction } from '../../undo/undoActions'
import { DONE_STEP, OPEN_STEP } from '../../../components/TaskListView/Utils/TasksHelper'
import store from '../../../redux/store'

const TASK_PATH = 'items/project-1/tasks/task-1'
const task = {
    id: 'task-1',
    name: 'Write the plan',
    userId: 'user-1',
    userIds: ['user-1'],
    stepHistory: [OPEN_STEP],
    subtaskIds: [],
    estimations: { [OPEN_STEP]: 0 },
    done: false,
    inDone: false,
}

const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve()
}

describe('completing a task while the server does not answer', () => {
    beforeEach(() => {
        global.__COMPLETION_READS__ = []
        global.__COMPLETION_WRITES__ = []
        queueUndoAction.mockClear()
        store.dispatch({
            type: 'Init anonymous sesion',
            loggedUser: { ...store.getState().loggedUser, uid: 'user-1' },
            currentUser: { ...store.getState().currentUser, uid: 'user-1' },
        })
    })

    it('writes the completion at once and keeps it undoable', async () => {
        moveTasksFromOpen('project-1', task, DONE_STEP, null, null, task.estimations, 'checkbox-1').catch(() => {})
        await settle()

        expect(global.__COMPLETION_WRITES__).toContainEqual(
            expect.objectContaining({ path: TASK_PATH, data: expect.objectContaining({ done: true, inDone: true }) })
        )
        expect(global.__COMPLETION_READS__).toEqual([{ path: TASK_PATH, source: 'cache' }])
        expect(queueUndoAction).toHaveBeenCalledTimes(1)
    })
})
