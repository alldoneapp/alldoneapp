import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { Provider } from 'react-redux'
import { createStore } from 'redux'

/**
 * AT-3457: a task row renders only for what concerns it. The lists hold their order while the user edits, so
 * they render on every popup and editor change; the rows below them must not.
 */
const mockRendered = []
jest.mock('../TaskItem', () => ({
    __esModule: true,
    default: ({ task }) => {
        mockRendered.push(task.id)
        return null
    },
}))
jest.mock('../Subtask/SubTasksView', () => 'SubTasksView')
jest.mock('../TaskIndicator', () => 'TaskIndicator')
jest.mock('../../DragSystem/DroppableTaskList', () => 'DroppableTaskList')
jest.mock('../../../redux/store', () => ({ __esModule: true, default: { getState: jest.fn() } }))
jest.mock('../../../redux/actions', () => ({ setFocusedTaskItem: jest.fn(), unsetUploadedNewSubtask: jest.fn() }))
jest.mock('../../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    __esModule: true,
    default: { checkIfLoggedUserIsNormalUserInGuide: () => false },
}))
jest.mock('../../Guides/guidesHelper', () => ({ objectIsLockedForUser: () => false }))
jest.mock('../Utils/TasksHelper', () => ({ __esModule: true, TASK_ASSIGNEE_ASSISTANT_TYPE: 'assistant', default: {} }))
jest.mock('../../../utils/backends/openTasks', () => ({
    DATE_TASK_INDEX: 0,
    MAIN_TASK_INDEX: 1,
    MENTION_TASK_INDEX: 2,
    OBSERVED_TASKS_INDEX: 3,
    STREAM_AND_USER_TASKS_INDEX: 4,
    SUGGESTED_TASK_INDEX: 5,
    TODAY_DATE: 'TODAY',
}))
jest.mock('../../../hooks/useProjectPostponePreview', () => ({ __esModule: true, default: () => null }))
jest.mock('../../../utils/editingGuard', () => {
    const { useSelector } = require('react-redux')
    return { useIsUserEditing: () => useSelector(state => state.activeEditMode) }
})

import TasksList from './TasksList'

const PROJECT_ID = 'project-1'
const member = { uid: 'user-1', displayName: 'Ada', photoURL: '', workflow: {} }
const tasks = ['a', 'b', 'c'].map(id => ({ id, name: id, userId: 'user-1', priority: 'none' }))
const initialState = {
    activeEditMode: false,
    loggedUser: member,
    projectUsers: { [PROJECT_ID]: [member] },
    focusedTaskItem: { id: '' },
    subtaskByTaskStore: {},
    filteredOpenTasksStore: {},
}

describe('renders of task rows', () => {
    let store
    let tree
    const set = changes => act(() => void store.dispatch({ type: 'set', changes }))
    const list = taskList => (
        <Provider store={store}>
            <TasksList projectId={PROJECT_ID} dateIndex={0} taskList={taskList} taskListIndex={1} instanceKey="key" />
        </Provider>
    )

    beforeEach(() => {
        store = createStore((state, action) => ({ ...state, ...action.changes }), initialState)
        act(() => {
            tree = renderer.create(list(tasks))
        })
        mockRendered.length = 0
    })

    afterEach(() => act(() => tree.unmount()))

    it('renders no row when an editor opens or the user document changes', () => {
        set({ activeEditMode: true })
        const user = { ...member, gold: 5 }
        set({ loggedUser: user, projectUsers: { [PROJECT_ID]: [user] } })
        expect(mockRendered).toEqual([])
    })

    it('renders only the row whose task changed', () => {
        act(() => tree.update(list([tasks[0], { ...tasks[1], name: 'new' }, tasks[2]])))
        expect(mockRendered).toEqual(['b'])
    })

    it('renders the rows when a member gets a new photo', () => {
        set({ projectUsers: { [PROJECT_ID]: [{ ...member, photoURL: 'new.png' }] } })
        expect(mockRendered).toEqual(['a', 'b', 'c'])
    })
})
