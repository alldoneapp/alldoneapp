/**
 * Deleting a workflow step runs for real here, against a recording database: which tasks move on, who
 * they go to, and that a refused query or write reaches the caller instead of being swallowed. That the
 * query itself is allowed is pinned by the "editing or removing a workflow step" rules emulator block.
 */
const mockState = { docs: [], writes: [], commitError: null, queryError: null }
const mockDocument = path => ({
    path,
    get: async () => ({ exists: false, data: () => undefined }),
    set: async () => {},
    update: async () => {},
    onSnapshot: () => () => {},
})
const mockQuery = filters => ({
    where: (field, op, value) => mockQuery([...filters, [field, op, value]]),
    doc: id => mockDocument(`generated/${id || 'id'}`),
    get: async () => {
        if (mockState.queryError) throw mockState.queryError
        const matches = data =>
            filters.every(([field, op, value]) =>
                op === 'array-contains' ? (data[field] || []).includes(value) : data[field] === value
            )
        return {
            docs: mockState.docs.filter(({ data }) => matches(data)).map(({ id, data }) => ({ id, data: () => data })),
        }
    },
})
jest.mock('firebase/compat/app', () => {
    const firestore = () => ({
        doc: mockDocument,
        collection: () => mockQuery([]),
        batch: () => {
            const write = (ref, data) => mockState.writes.push({ path: ref.path.replace(/^\//, ''), data })
            return {
                set: write,
                update: write,
                delete: ref => write(ref, null),
                commit: async () => {
                    if (mockState.commitError) throw mockState.commitError
                },
            }
        },
    })
    firestore.FieldValue = {
        delete: () => 'DELETE',
        increment: value => value,
        arrayUnion: value => `+${value}`,
        arrayRemove: value => `-${value}`,
        serverTimestamp: () => 0,
    }
    // Stops `initFirebase` right after it has its database.
    const auth = () => {
        throw new Error('no auth in this test')
    }
    return {
        __esModule: true,
        default: {
            initializeApp: () => {},
            firestore,
            auth,
            app: () => ({ options: {}, functions: () => ({ httpsCallable: () => async () => ({ data: {} }) }) }),
        },
    }
})
jest.mock('firebase/compat/auth', () => ({}))
jest.mock('firebase/compat/firestore', () => ({}))

import store from '../../redux/store'
import TasksHelper from '../../components/TaskListView/Utils/TasksHelper'
import { initFirebase } from './firestore'
import { removeUserWorkflowStep } from './Users/usersFirestore'
import { removeAssistantWorkflowStep } from './Assistants/assistantsFirestore'

const PROJECT = { id: 'project-1' }
const OWNER = 'user-1'
const REVIEWER = 'assistant-1'
const STEPS = [
    { id: 's1', reviewerUid: REVIEWER, description: 'Build' },
    { id: 's2', reviewerUid: 'user-2', description: 'Check' },
]
const task = (overrides = {}) => ({
    userId: OWNER,
    userIds: [OWNER, REVIEWER],
    stepHistory: [-1, 's1'],
    done: false,
    parentId: null,
    parentDone: false,
    isSubtask: false,
    subtaskIds: [],
    readerIds: [OWNER],
    ...overrides,
})
/** What the batch leaves on a task: later writes win. */
const result = id =>
    Object.assign({}, ...mockState.writes.filter(({ path }) => path.endsWith(`/tasks/${id}`)).map(({ data }) => data))

describe('removing a workflow step', () => {
    beforeAll(async () => {
        await Promise.resolve()
            .then(() => initFirebase(() => {}))
            .catch(() => {})
        store.dispatch({ type: 'Set logged user data', loggedUser: { ...store.getState().loggedUser, uid: OWNER } })
    })

    beforeEach(() => {
        Object.assign(mockState, { docs: [], writes: [], commitError: null, queryError: null })
        store.getState().loggedUser.uid = OWNER
        jest.spyOn(TasksHelper, 'getTaskOwner').mockReturnValue({ uid: OWNER })
        // The activity entry and follower that come after the removal are not under test.
        jest.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => jest.restoreAllMocks())

    it('moves the tasks of the step and their subtasks on to the next step', async () => {
        mockState.docs = [
            { id: 'in-step', data: task({ subtaskIds: ['sub'] }) },
            { id: 'sub', data: task({ parentId: 'in-step', isSubtask: true }) },
            { id: 'untouched', data: task({ userIds: [OWNER], stepHistory: [-1] }) },
        ]

        await removeUserWorkflowStep(PROJECT, OWNER, 's1', STEPS, REVIEWER)

        expect(result('in-step')).toMatchObject({
            stepHistory: '+s2',
            userIds: [OWNER, 'user-2'],
            currentReviewerId: 'user-2',
        })
        expect(result('in-step')).not.toHaveProperty('workflowPayerUserId')
        expect(result('sub')).toMatchObject({ userIds: [OWNER, 'user-2'], currentReviewerId: 'user-2' })
        expect(result('untouched')).toEqual({})
        expect(mockState.writes.find(({ path }) => path === `users/${OWNER}`).data).toMatchObject({
            'workflow.project-1.s1': 'DELETE',
        })
    })

    it('leaves a task done when its last step is removed', async () => {
        mockState.docs = [{ id: 'last', data: task({ userIds: [OWNER, 'user-2'], stepHistory: [-1, 's2'] }) }]

        await removeUserWorkflowStep(PROJECT, OWNER, 's2', STEPS, 'user-2')

        expect(result('last')).toMatchObject({ done: true, currentReviewerId: -2 })
    })

    it('stamps the remover as payer of an assistant workflow task', async () => {
        mockState.docs = [
            {
                id: 'assistant-task',
                data: task({
                    userId: REVIEWER,
                    userIds: [REVIEWER, REVIEWER],
                    stepHistory: ['s0', 's1'],
                    workflowTask: true,
                    workflowPayerUserId: 'user-9',
                }),
            },
        ]

        await removeAssistantWorkflowStep(PROJECT, REVIEWER, 's1', STEPS, REVIEWER)

        expect(result('assistant-task')).toMatchObject({ stepHistory: '+s2', workflowPayerUserId: OWNER })
    })

    it.each(['queryError', 'commitError'])('reports a %s to the caller', async kind => {
        mockState[kind] = new Error('permission-denied')

        await expect(removeUserWorkflowStep(PROJECT, OWNER, 's1', STEPS, REVIEWER)).rejects.toThrow('permission-denied')
        await expect(removeAssistantWorkflowStep(PROJECT, REVIEWER, 's1', STEPS, REVIEWER)).rejects.toThrow(
            'permission-denied'
        )
    })
})
