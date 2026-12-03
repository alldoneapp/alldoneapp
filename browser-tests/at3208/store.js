import { createStore } from 'redux'

// The filter cases are copied verbatim from redux/store.js.
const initialState = {
    currentUser: { uid: 'user-1' },
    loggedUser: { uid: 'user-1', projectIds: ['product'] },
    selectedProjectIndex: 0,
    openTasksStore: {},
    subtaskByTaskStore: {},
    taskPriorityFilters: [],
    taskVmStateFilters: [],
    taskTypeFilters: [],
    taskVmStatesByTask: {},
    smallScreenNavigation: false,
    showFloatPopup: 0,
    openModals: {},
}

export default createStore((state = initialState, action) => {
    switch (action.type) {
        case 'Clear task priority filters':
            return { ...state, taskPriorityFilters: [] }
        case 'Set task priority filters':
            return { ...state, taskPriorityFilters: action.priorities }
        case 'Clear task type filters':
            if (state.taskTypeFilters.length === 0) return state
            return { ...state, taskTypeFilters: [] }
        case 'Set task type filters':
            return { ...state, taskTypeFilters: action.taskTypes }
        case 'Clear task VM state filters':
            return { ...state, taskVmStateFilters: [] }
        case 'Set task VM state filters':
            return { ...state, taskVmStateFilters: action.vmStates }
        case 'harness/merge':
            return { ...state, ...action.state }
        default:
            return state
    }
})
