/**
 * @jest-environment jsdom
 */

import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { useSelector } from 'react-redux'

const mockWatchGoal = jest.fn()
// A goal on Today only through its tasks: its own reminder is later (AT-3188 follow-up cases below).
const GOAL = {
    id: 'goal-1',
    ownerId: 'user-1',
    lockKey: '',
    assigneesIds: ['user-1'],
    assigneesReminderDate: { 'user-1': new Date(2026, 11, 15).valueOf() },
}
let mockGoal = GOAL

jest.mock('react-redux', () => ({
    useDispatch: () => jest.fn(),
    useSelector: jest.fn(),
    shallowEqual: jest.fn(),
}))

jest.mock('../../components/GoalsView/GoalItem', () => 'GoalItem')
jest.mock('../../components/TaskListView/OpenTasksView/NewTaskSection', () => 'NewTaskSection')
jest.mock('../../components/TaskListView/OpenTasksView/TasksList', () => 'TasksList')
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
jest.mock('../../redux/store', () => ({
    __esModule: true,
    default: { getState: () => ({ activeEditMode: false }) },
}))
let mockProjectPostponeEntry = null
jest.mock('../../hooks/useProjectPostponePreview', () => ({
    __esModule: true,
    default: () => mockProjectPostponeEntry,
}))
jest.mock('../../utils/BackendBridge', () => ({
    __esModule: true,
    default: {
        watchGoal: (...args) => mockWatchGoal(...args),
        unwatch: jest.fn(),
    },
}))

const ParentGoalSection = require('../../components/TaskListView/OpenTasksView/ParentGoalSection').default
const { buildProjectPostponePreview } = require('../../utils/backends/Tasks/optimisticProjectPostpone')

const STATE_BASE = {
    smallScreenNavigation: false,
    isMiddleScreen: false,
    loggedUser: { uid: 'user-1', isAnonymous: false, unlockedKeysByGuides: [], projectIds: ['project-1'] },
    currentUser: { uid: 'user-1' },
    activeEditMode: false,
}

const NOW = new Date(2026, 10, 28, 12).valueOf()
const TOMORROW = new Date(2026, 10, 29, 9).valueOf()
const task = (id, extra = {}) => ({
    id,
    currentReviewerId: 'user-1',
    inDone: false,
    done: false,
    dueDate: NOW - 1000,
    sortIndex: 1,
    ...extra,
})
const own = task('task-1')
const later = task('task-2', { dueDate: TOMORROW + 1000 })
const preview = (tasks, date = TOMORROW, goals = []) =>
    buildProjectPostponePreview({ userId: 'user-1', date, mode: 'date', tasks, goals, now: NOW })

const setState = (subtaskByTask = {}) =>
    useSelector.mockImplementation(selector =>
        selector({
            ...STATE_BASE,
            subtaskByTaskStore: { instance: subtaskByTask },
            goalsByProjectInTasks: {},
            optimisticGoalPostpones: {},
        })
    )

const render = element => {
    let component
    act(() => {
        component = renderer.create(element)
    })
    return component
}

const element = (taskList, props = {}) => (
    <ParentGoalSection
        projectId="project-1"
        goalId="goal-1"
        taskList={taskList}
        dateIndex={0}
        instanceKey="instance"
        {...props}
    />
)

describe('AT-3188 a project-row postpone hides goal sections it empties, like a goal-row postpone', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockProjectPostponeEntry = null
        mockGoal = GOAL
        mockWatchGoal.mockImplementation((projectId, goalId, watcherKey, callback) => callback(mockGoal))
        setState()
    })

    it('renders the goal as before when no project postpone is running', () => {
        expect(JSON.stringify(render(element([own])).toJSON())).toContain('TasksList')
    })

    it('hides the goal header with its rows while the postpone is pending', () => {
        mockProjectPostponeEntry = { requestId: 'r1', saving: true, ...preview([own]) }
        expect(render(element([own])).toJSON()).toBeNull()
    })

    it('brings the goal back when the preview is cleared (failure rollback)', () => {
        mockProjectPostponeEntry = { requestId: 'r1', saving: true, ...preview([own]) }
        const tree = render(element([own]))
        expect(tree.toJSON()).toBeNull()
        mockProjectPostponeEntry = null
        act(() => tree.update(element([own])))
        expect(JSON.stringify(tree.toJSON())).toContain('TasksList')
    })

    it('keeps a goal with a row the postpone does not cover, or a subtask that stays', () => {
        mockProjectPostponeEntry = { requestId: 'r1', saving: true, ...preview([own, later]) }
        expect(render(element([own, later])).toJSON()).not.toBeNull()

        setState({ 'task-1': [later] })
        expect(render(element([own])).toJSON()).not.toBeNull()
    })

    it('keeps a same-day postpone, and observed, suggested or to-review lists, visible', () => {
        mockProjectPostponeEntry = { requestId: 'r1', saving: true, ...preview([own], NOW + 60 * 1000) }
        expect(render(element([own])).toJSON()).not.toBeNull()

        mockProjectPostponeEntry = { requestId: 'r1', saving: true, ...preview([own]) }
        expect(render(element([own], { isObservedTask: true })).toJSON()).not.toBeNull()
        expect(render(element([own], { isSuggested: true })).toJSON()).not.toBeNull()
        expect(render(element([own], { isToReviewTask: true })).toJSON()).not.toBeNull()
    })

    describe('AT-3188 follow-up: the goal’s own Today reminder', () => {
        const todayGoal = { ...GOAL, assigneesReminderDate: { 'user-1': NOW - 86400000, 'user-2': NOW } }

        it('hides an in-scope Today goal with its rows, as the postpone moves its reminder too', () => {
            mockGoal = todayGoal
            mockProjectPostponeEntry = { requestId: 'r1', saving: true, ...preview([own], TOMORROW, [todayGoal]) }
            expect(render(element([own])).toJSON()).toBeNull()
        })

        it('keeps the header of an out-of-scope Today goal, which stays on Today after persistence', () => {
            // Not an assignee: the cloud leaves its reminder alone, so it must not vanish and come back.
            const notAssigned = { ...todayGoal, assigneesIds: ['user-2'] }
            mockGoal = notAssigned
            mockProjectPostponeEntry = {
                requestId: 'r1',
                saving: true,
                ...preview([own], TOMORROW, [notAssigned]),
            }
            expect(mockProjectPostponeEntry.goalPreviews).toEqual({})
            expect(JSON.stringify(render(element([own])).toJSON())).toContain('GoalItem')
        })

        it('keeps a Today goal when the chosen date is still today', () => {
            mockGoal = todayGoal
            mockProjectPostponeEntry = {
                requestId: 'r1',
                saving: true,
                ...preview([own], NOW + 60 * 1000, [todayGoal]),
            }
            expect(render(element([own])).toJSON()).not.toBeNull()
        })
    })
})
