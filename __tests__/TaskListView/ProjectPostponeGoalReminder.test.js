/**
 * @jest-environment jsdom
 */

/**
 * AT-3188 follow-up — a project-row postpone also moves the user's own Today goal reminders.
 *
 * Before, the cloud moved only the tasks. A goal on Today because of its own reminder vanished with
 * its rows and came back after persistence as an empty Today goal. These tests drive the real
 * `postponeProjectTasks` overlay through a rendered `EmptyGoal` (the row such a goal becomes once its
 * tasks have left): it must leave at once, stay away through the task echo and after the callable
 * answers, come back on failure, and leave out-of-scope goals alone.
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'

let mockState
const mockSubscribers = new Set()
let mockRequestNumber = 0

jest.mock('react-redux', () => ({
    useDispatch: () => jest.fn(),
    useSelector: selector => selector(mockState),
    shallowEqual: jest.fn(),
}))
jest.mock('../../redux/store', () => ({
    __esModule: true,
    default: {
        getState: () => mockState,
        subscribe: listener => {
            mockSubscribers.add(listener)
            return () => mockSubscribers.delete(listener)
        },
    },
}))
jest.mock('../../utils/backends/firestore', () => ({ runHttpsCallableFunction: jest.fn() }))
jest.mock('../../utils/backends/openTasks', () => ({ ACTIVE_GOALS_INDEX: 9 }))
jest.mock('uuid/v4', () => () => `request-${++mockRequestNumber}`)
jest.mock('firebase/compat/app', () => ({
    app: () => ({ functions: () => ({ httpsCallable: () => () => Promise.resolve({ data: { success: true } }) }) }),
}))
jest.mock('../../utils/connectionState', () => ({ isBrowserOffline: () => false }))
jest.mock('../../components/GoalsView/GoalItem', () => 'GoalItem')
jest.mock('../../components/TaskListView/OpenTasksView/NewTaskSection', () => 'NewTaskSection')
jest.mock('../../components/GoalsView/SortModeActiveInfo', () => 'SortModeActiveInfo')
jest.mock('../../components/TaskListView/GoalIndicator', () => 'GoalIndicator')
jest.mock('../../components/UIComponents/FloatModals/LockedGoalModal/LockedGoalModal', () => 'LockedGoalModal')
jest.mock('../../components/Guides/guidesHelper', () => ({ objectIsLockedForUser: () => false }))
jest.mock('../../components/SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: { checkIfLoggedUserIsNormalUserInGuide: () => false },
}))
jest.mock('../../utils/SharedHelper', () => ({
    __esModule: true,
    default: { checkIfUserHasAccessToProject: () => true },
}))

const { runHttpsCallableFunction } = require('../../utils/backends/firestore')
const { postponeProjectTasks } = require('../../utils/backends/Tasks/projectPostpone')
const {
    getProjectPostpone,
    PROJECT_POSTPONE_ECHO_TIMEOUT_MS,
} = require('../../utils/backends/Tasks/optimisticProjectPostpone')
const { reverseUndoAction } = require('../../utils/undo/undoActions')
const EmptyGoal = require('../../components/TaskListView/OpenTasksView/EmptyGoal').default

const USER = 'user-1'
const PROJECT = 'project-1'
const NOW = new Date(2026, 10, 30, 10).valueOf()
const TOMORROW = new Date(2026, 11, 1, 9).valueOf()
const SOMEDAY = Number.MAX_SAFE_INTEGER

const goal = (id, extra = {}) => ({
    id,
    ownerId: 'ALL_USERS',
    lockKey: '',
    assigneesIds: [USER, 'user-2'],
    assigneesReminderDate: { [USER]: NOW - 60 * 60 * 1000, 'user-2': NOW },
    completionMilestoneDate: TOMORROW + 30 * 86400000,
    timesPostponed: 0,
    ...extra,
})
const task = (id, extra = {}) => ({
    id,
    currentReviewerId: USER,
    inDone: false,
    done: false,
    dueDate: NOW - 1000,
    sortIndex: 1,
    timesPostponed: 0,
    ...extra,
})

const todayGoal = goal('today-goal')
const overdueGoal = goal('overdue-goal', { assigneesReminderDate: { [USER]: NOW - 3 * 86400000 } })
const futureGoal = goal('future-goal', { assigneesReminderDate: { [USER]: TOMORROW } })
const somedayGoal = goal('someday-goal', { assigneesReminderDate: { [USER]: SOMEDAY } })
const notAssigned = goal('not-assigned', { assigneesIds: ['user-2'] })
const othersReminder = goal('others-reminder', { assigneesReminderDate: { 'user-2': NOW } })

// One open-tasks store day for the project's own board: index 9 holds its Today goals.
const day = goals => {
    const entry = ['0']
    entry[9] = goals
    return entry
}
const publish = ({ tasks, goals, otherProjectGoals }) => {
    if (tasks) mockState.openTasksMap = { [PROJECT]: Object.fromEntries(tasks.map(t => [t.id, t])) }
    if (goals) mockState.openTasksStore[PROJECT + USER] = [day(goals)]
    if (otherProjectGoals) mockState.openTasksStore[`other-project${USER}`] = [day(otherProjectGoals)]
    mockSubscribers.forEach(listener => listener())
}
const deferred = () => {
    let resolve, reject
    const promise = new Promise((res, rej) => {
        resolve = res
        reject = rej
    })
    return { promise, resolve, reject }
}

const ALL_GOALS = [todayGoal, overdueGoal, notAssigned, othersReminder]

let tree
const renderGoals = (goals, projectId = PROJECT) => {
    act(() => {
        tree = renderer.create(
            <>
                {goals.map(g => (
                    <EmptyGoal key={g.id} goal={g} projectId={projectId} dateIndex={0} instanceKey="i" />
                ))}
            </>
        )
    })
}
const visibleGoalIds = () => tree.root.findAllByType('GoalItem').map(item => item.props.goal.id)

beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(NOW)
    jest.clearAllMocks()
    mockState = {
        loggedUser: { uid: USER, isAnonymous: false, unlockedKeysByGuides: [], projectIds: [PROJECT] },
        currentUser: { uid: USER },
        smallScreenNavigation: false,
        isMiddleScreen: false,
        activeEditMode: false,
        optimisticGoalPostpones: {},
        openTasksMap: { [PROJECT]: { t1: task('t1', { parentGoalId: 'today-goal' }) } },
        openSubtasksMap: {},
        openTasksStore: { [PROJECT + USER]: [day([...ALL_GOALS, futureGoal, somedayGoal])] },
    }
    runHttpsCallableFunction.mockResolvedValue({ updatedTaskCount: 1, updatedGoalCount: 2 })
})
afterEach(() => {
    if (tree) act(() => tree.unmount())
    tree = null
    jest.runOnlyPendingTimers()
    expect(mockSubscribers.size).toBe(0)
    jest.useRealTimers()
})

it('hides in-scope Today goals at once and keeps them away through persistence (no empty-goal reappearance)', async () => {
    const backend = deferred()
    runHttpsCallableFunction.mockReturnValueOnce(backend.promise)
    renderGoals(ALL_GOALS)
    expect(visibleGoalIds()).toEqual(['today-goal', 'overdue-goal', 'not-assigned', 'others-reminder'])

    let pending
    act(() => {
        pending = postponeProjectTasks(PROJECT, TOMORROW)
    })
    // Pending: the user's own Today/overdue goals are gone, out-of-scope goals stay.
    expect(visibleGoalIds()).toEqual(['not-assigned', 'others-reminder'])
    expect(Object.keys(getProjectPostpone(PROJECT, USER).goalPreviews)).toEqual(['today-goal', 'overdue-goal'])

    // The task echo lands first: the goal is still on the board with its old reminder. This is the
    // moment it used to come back as an empty Today goal.
    act(() => publish({ tasks: [task('t1', { parentGoalId: 'today-goal', dueDate: TOMORROW, sortIndex: 9 })] }))
    expect(visibleGoalIds()).toEqual(['not-assigned', 'others-reminder'])

    await act(async () => {
        backend.resolve({ updatedTaskCount: 1, updatedGoalCount: 2 })
        await pending
    })
    expect(visibleGoalIds()).toEqual(['not-assigned', 'others-reminder'])
    expect(getProjectPostpone(PROJECT, USER).saving).toBe(false)

    // The goal echo: the moved reminders take the goals off the board's Today list, which retires
    // their previews. Nothing is left to come back.
    act(() => publish({ goals: [notAssigned, othersReminder, futureGoal, somedayGoal] }))
    expect(getProjectPostpone(PROJECT, USER).goalPreviews).toEqual({})
    act(() => jest.advanceTimersByTime(PROJECT_POSTPONE_ECHO_TIMEOUT_MS))
    expect(getProjectPostpone(PROJECT, USER)).toBeUndefined()
})

it('restores the goals and rethrows on failure, so the picker can show its error', async () => {
    const backend = deferred()
    runHttpsCallableFunction.mockReturnValueOnce(backend.promise)
    renderGoals(ALL_GOALS)
    let pending
    act(() => {
        pending = postponeProjectTasks(PROJECT, TOMORROW)
    })
    expect(visibleGoalIds()).toEqual(['not-assigned', 'others-reminder'])

    const rejection = expect(pending).rejects.toMatchObject({ code: 'internal' })
    await act(async () => {
        backend.reject(Object.assign(new Error('Failed to postpone project tasks'), { code: 'internal' }))
        await rejection
    })
    expect(visibleGoalIds()).toEqual(['today-goal', 'overdue-goal', 'not-assigned', 'others-reminder'])
    expect(getProjectPostpone(PROJECT, USER)).toBeUndefined()
})

it.each([
    ['Someday', SOMEDAY, 'date'],
    ['Auto (the goal ladder always leaves today)', undefined, 'auto'],
])('hides in-scope goals for %s too', async (_label, date, mode) => {
    renderGoals(ALL_GOALS)
    await act(async () => {
        await postponeProjectTasks(PROJECT, date, mode)
    })
    expect(visibleGoalIds()).toEqual(['not-assigned', 'others-reminder'])
})

it('keeps a Today goal for a same-day date, as the reminder stays today', async () => {
    renderGoals(ALL_GOALS)
    await act(async () => {
        await postponeProjectTasks(PROJECT, NOW + 60 * 1000)
    })
    expect(visibleGoalIds()).toEqual(['today-goal', 'overdue-goal', 'not-assigned', 'others-reminder'])
})

it('never previews out-of-scope goals: later, Someday, not assigned, another user’s reminder, another project', async () => {
    const otherProjectGoal = goal('other-project-goal')
    publish({ otherProjectGoals: [otherProjectGoal] })
    await act(async () => {
        await postponeProjectTasks(PROJECT, TOMORROW)
    })
    expect(Object.keys(getProjectPostpone(PROJECT, USER).goalPreviews)).toEqual(['today-goal', 'overdue-goal'])
    renderGoals([otherProjectGoal], 'other-project')
    expect(visibleGoalIds()).toEqual(['other-project-goal'])
})

it('lets a goal edited while the postpone runs show its live state (e.g. moved back to today by hand)', async () => {
    const backend = deferred()
    runHttpsCallableFunction.mockReturnValueOnce(backend.promise)
    const pending = postponeProjectTasks(PROJECT, TOMORROW)
    const edited = { ...todayGoal, assigneesReminderDate: { [USER]: NOW + 1000 } }
    act(() => publish({ goals: [edited, overdueGoal] }))
    expect(Object.keys(getProjectPostpone(PROJECT, USER).goalPreviews)).toEqual(['overdue-goal'])
    renderGoals([edited])
    expect(visibleGoalIds()).toEqual(['today-goal'])
    backend.resolve({ updatedTaskCount: 1, updatedGoalCount: 1 })
    await pending
})

it('clears the goal preview on undo, so restored reminders show again', async () => {
    renderGoals(ALL_GOALS)
    await act(async () => {
        await postponeProjectTasks(PROJECT, TOMORROW)
    })
    expect(visibleGoalIds()).toEqual(['not-assigned', 'others-reminder'])
    await act(async () => {
        await reverseUndoAction(getProjectPostpone(PROJECT, USER).requestId, 'undo')
    })
    expect(visibleGoalIds()).toEqual(['today-goal', 'overdue-goal', 'not-assigned', 'others-reminder'])
})

it('keeps the overlay through the echo window when the cloud moved only goals', async () => {
    mockState.openTasksMap = { [PROJECT]: {} }
    runHttpsCallableFunction.mockResolvedValueOnce({ updatedTaskCount: 0, updatedGoalCount: 2 })
    renderGoals(ALL_GOALS)
    await act(async () => {
        await postponeProjectTasks(PROJECT, TOMORROW)
    })
    expect(getProjectPostpone(PROJECT, USER)).toBeDefined()
    expect(visibleGoalIds()).toEqual(['not-assigned', 'others-reminder'])
})

it('previews nothing when tasks and goals together exceed the shared 450 limit', async () => {
    mockState.openTasksMap = {
        [PROJECT]: Object.fromEntries(Array.from({ length: 449 }, (_, i) => [`t${i}`, task(`t${i}`)])),
    }
    await postponeProjectTasks(PROJECT, TOMORROW)
    expect(getProjectPostpone(PROJECT, USER).previews).toEqual({})
    expect(getProjectPostpone(PROJECT, USER).goalPreviews).toEqual({})
})

it('does not hide goals on another member’s board while the user’s own postpone runs', async () => {
    await act(async () => {
        await postponeProjectTasks(PROJECT, TOMORROW)
    })
    mockState.currentUser = { uid: 'user-2' }
    renderGoals([todayGoal])
    expect(visibleGoalIds()).toEqual(['today-goal'])
})
