import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import useTodayTasksPreview, { selectPreviewProjectIds } from './useTodayTasksPreview'

let mockState
const mockListeners = {}
const mockUnsubscribe = jest.fn()
const mockGetGoals = jest.fn()
jest.mock('react-redux', () => ({ useSelector: selector => selector(mockState), shallowEqual: Object.is }))
jest.mock('../../utils/backends/firestore', () => ({ mapTaskData: (id, data) => ({ id, ...data }) }))
jest.mock('../../utils/backends/Tasks/focusTaskEligibility', () => ({
    isTaskOnUserPlate: (task, userId) => task.currentReviewerId === userId,
}))
jest.mock('../../utils/backends/Tasks/taskNumbers', () => ({
    getTodayOpenTasksQuery: projectId => ({
        onSnapshot: (next, error) => {
            mockListeners[projectId] = { next, error }
            return () => mockUnsubscribe(projectId)
        },
    }),
}))
jest.mock('../../utils/backends/Tasks/tasksFirestore', () => ({
    getGoalsOrderingDataForProject: (...args) => mockGetGoals(...args),
}))
// The list's project order has its own tests; here the focus project simply leads.
jest.mock('../TaskListView/OpenTasksView/openTasksViewProjectScope', () => ({
    getProjectIdsForAllProjectsTasks: ({ projectIds, inFocusTaskProjectId }) =>
        [...projectIds].sort((a, b) => (b === inFocusTaskProjectId) - (a === inFocusTaskProjectId)),
}))
jest.mock('./todayTasksPreview', () => ({
    PREVIEW_TASKS: 5,
    pickPreviewProjects: projects => ({
        needed: projects.filter(({ tasks }) => tasks?.length),
        complete: projects.every(({ tasks }) => tasks),
    }),
    buildProjectSections: ({ tasks, goalData }) => [{ tasks: tasks.map(t => t.id), goalData }],
    slicePreview: projects => projects,
}))

let root
let container
let result
const Probe = () => {
    result = useTodayTasksPreview()
    return null
}
const render = () => act(() => root.render(<Probe />))
const answer = (projectId, tasks) =>
    act(() =>
        mockListeners[projectId].next({
            docs: tasks.map(({ id, ...data }) => ({ id, data: () => ({ currentReviewerId: 'u1', ...data }) })),
        })
    )

beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true
    jest.clearAllMocks()
    Object.keys(mockListeners).forEach(key => delete mockListeners[key])
    mockState = {
        loggedUser: { uid: 'u1', projectIds: ['p1', 'p2', 'p3'], inFocusTaskId: '', inFocusTaskProjectId: '' },
        loggedUserProjectsMap: {},
        sidebarNumbers: { p1: { u1: 2 }, p2: { u1: 1 }, p3: { someoneElse: 4 } },
    }
    container = document.createElement('div')
    root = createRoot(container)
})
afterEach(() => act(() => root.unmount()))

it('takes the projects with tasks today, the focus project always, and any whose numbers are not loaded', () => {
    expect(selectPreviewProjectIds(mockState)).toEqual(['p1', 'p2'])
    mockState.loggedUser.inFocusTaskProjectId = 'p3'
    expect(selectPreviewProjectIds(mockState)).toEqual(['p3', 'p1', 'p2'])
    mockState.loggedUser.inFocusTaskProjectId = ''
    mockState.sidebarNumbers = { loading: true }
    expect(selectPreviewProjectIds(mockState)).toEqual(['p1', 'p2', 'p3'])
})

it('listens while it is mounted, shows only the user’s own open tasks and keeps them live', () => {
    render()
    expect(Object.keys(mockListeners)).toEqual(['p1', 'p2'])
    expect(result.loading).toBe(true)
    answer('p1', [{ id: 'a' }, { id: 'done', inDone: true }, { id: 'reviewed', currentReviewerId: 'u2' }])
    expect(result.loading).toBe(true)
    answer('p2', [{ id: 'b' }])
    expect(result.loading).toBe(false)
    expect(result.projects.map(p => [p.projectId, p.sections[0].tasks])).toEqual([
        ['p1', ['a']],
        ['p2', ['b']],
    ])
    // No goals involved: nothing is read for them.
    expect(mockGetGoals).not.toHaveBeenCalled()
    answer('p1', [{ id: 'a' }, { id: 'new' }])
    expect(result.projects[0].sections[0].tasks).toEqual(['a', 'new'])
    act(() => root.render(null))
    expect(mockUnsubscribe.mock.calls.flat()).toEqual(['p1', 'p2'])
})

it('reads the goals once per project, or takes them from the store', async () => {
    let finish
    mockGetGoals.mockReturnValue(new Promise(resolve => (finish = resolve)))
    render()
    answer('p1', [{ id: 'a', parentGoalId: 'g1' }])
    answer('p2', [])
    expect(result.loading).toBe(true)
    answer('p1', [
        { id: 'a', parentGoalId: 'g1' },
        { id: 'c', parentGoalId: 'g2' },
    ])
    expect(mockGetGoals).toHaveBeenCalledTimes(1)
    expect(mockGetGoals).toHaveBeenCalledWith('p1', 'u1')
    await act(async () => finish({ goalsById: { g1: {} } }))
    expect(result.loading).toBe(false)
    expect(result.projects[0].sections[0].goalData).toEqual({ goalsById: { g1: {} } })

    mockState = {
        ...mockState,
        openMilestonesByProjectInTasks: { p1: [] },
        doneMilestonesByProjectInTasks: { p1: [] },
        goalsByProjectInTasks: { p1: { g1: { name: 'live' } } },
    }
    render()
    expect(result.projects[0].sections[0].goalData.goalsById.g1.name).toBe('live')
})

it('treats a project it may not read as empty instead of loading forever', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    render()
    answer('p1', [{ id: 'a' }])
    act(() => mockListeners.p2.error({ code: 'permission-denied' }))
    expect(result.loading).toBe(false)
    expect(result.projects).toHaveLength(1)
    warn.mockRestore()
})
