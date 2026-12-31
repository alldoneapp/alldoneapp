import React from 'react'
import renderer, { act } from 'react-test-renderer'

import store from '../../../redux/store'
import NewTaskSection from './NewTaskSection'
import { FlatListContext } from '../flatList'

const mockAcquire = jest.fn()
const mockRelease = jest.fn()

jest.mock('uuid/v4', () => () => 'watcher-1')
jest.mock('../../../utils/backends/openTasks', () => ({ DATE_TASK_INDEX: 0, TODAY_DATE: '0' }))
jest.mock('../Utils/TasksHelper', () => ({ BACKLOG_DATE_STRING: 'Someday' }))
jest.mock('../../../utils/HelperFunctions', () => ({ isInputsFocused: () => false }))
jest.mock('react-redux', () => ({
    useDispatch: () => jest.fn(),
    useSelector: selector =>
        selector({
            filteredOpenTasksStore: { instance: [['20260916']] },
            addTaskSectionToOpenData: null,
        }),
}))
jest.mock('../../../hooks/useTaskEditorLock', () => () => ({
    acquire: mockAcquire,
    release: mockRelease,
}))
jest.mock('../../UIComponents/DismissibleItem', () => {
    const React = require('react')

    return React.forwardRef(({ defaultComponent, modalComponent }, ref) => {
        const [visible, setVisible] = React.useState(false)
        React.useImperativeHandle(ref, () => ({
            toggleModal: () => setVisible(value => !value),
            openModal: () => setVisible(true),
            modalIsVisible: () => visible,
        }))
        return visible ? modalComponent : defaultComponent
    })
})
jest.mock('../AddTask', () => 'AddTask')
// AT-2875: the file-drop host wraps the line; its behaviour is covered by InlineAddTaskFileDrop.test.js.
jest.mock(
    '../InlineAddTaskFileDrop',
    () =>
        ({ children }) =>
            children
)
jest.mock('../TaskItem/EditTask', () => 'EditTask')
jest.mock('../../../utils/BackendBridge', () => ({
    __esModule: true,
    default: { watchGoal: jest.fn(), unwatch: jest.fn() },
}))
jest.mock('../../../redux/store', () => ({
    __esModule: true,
    default: { getState: () => ({ blockShortcuts: false, lastAddNewTaskDate: null }) },
}))
jest.mock('../../../redux/actions', () => ({
    setAddTaskSectionToOpenData: value => ({ type: 'Set add task section to open data', value }),
}))

describe('NewTaskSection add-flow visibility (AT-2599)', () => {
    beforeEach(() => jest.clearAllMocks())

    it('holds the task-creation lock for the lifetime of the inline editor', () => {
        const tree = renderer.create(<NewTaskSection projectId="project-1" instanceKey="instance" dateIndex={0} />)

        act(() => tree.root.findByType('AddTask').props.toggleModal())
        expect(mockAcquire).toHaveBeenCalledTimes(1)
        expect(mockRelease).not.toHaveBeenCalled()

        act(() => tree.root.findByType('EditTask').props.onCancelAction())
        expect(mockRelease).toHaveBeenCalledTimes(1)
    })
})

describe('NewTaskSection in the flat list (AT-3448)', () => {
    const render = props => {
        let tree
        act(() => {
            tree = renderer.create(
                <FlatListContext.Provider value={true}>
                    <NewTaskSection projectId="project-1" instanceKey="instance" dateIndex={0} {...props} />
                </FlatListContext.Provider>
            )
        })
        return { tree }
    }

    it('draws no "add task" line but stays mounted, so the shortcut can open the editor', () => {
        const { tree } = render()
        expect(tree.root.findAllByType('AddTask')).toHaveLength(0)
        const getState = jest.spyOn(store, 'getState').mockReturnValue({
            blockShortcuts: false,
            lastAddNewTaskDate: { projectId: 'project-1', date: new Date(2026, 8, 16).getTime() },
        })
        act(() => {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: '+' }))
        })
        expect(tree.root.findAllByType('EditTask')).toHaveLength(1)
        getState.mockRestore()
        act(() => tree.unmount())
    })

    it('draws the line where the list would otherwise be empty', () => {
        const { tree } = render({ showLineInFlatList: true })
        expect(tree.root.findAllByType('AddTask')).toHaveLength(1)
        act(() => tree.unmount())
    })
})
