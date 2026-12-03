/**
 * @jest-environment jsdom
 */

import React from 'react'
import { Text, View } from 'react-native'
import renderer, { act } from 'react-test-renderer'
import { useDispatch, useSelector } from 'react-redux'
import { removeModal, storeModal } from '../../ModalsManager/modalsManager'

const mockCollectTaskPriorityCounts = jest.fn()
const mockCollectTaskVmSessionRefs = jest.fn()
const mockCollectTaskVmStateCounts = jest.fn()
const mockCollectTaskTypeCounts = jest.fn()
const mockWatchVmSessionStatus = jest.fn()

jest.mock('react-redux', () => ({
    useSelector: jest.fn(),
    useDispatch: jest.fn(),
    shallowEqual: (a, b) => a === b,
}))
jest.mock('../../../i18n/TranslationService', () => ({ translate: text => text }))
jest.mock('../../styles/global', () => {
    const actual = jest.requireActual('../../styles/global')
    return { __esModule: true, ...actual, windowTagStyle: () => ({}) }
})
jest.mock('./taskPriorityFilterHelper', () => ({
    collectTaskPriorityCounts: (...args) => mockCollectTaskPriorityCounts(...args),
    collectTaskVmSessionRefs: (...args) => mockCollectTaskVmSessionRefs(...args),
    collectTaskVmStateCounts: (...args) => mockCollectTaskVmStateCounts(...args),
    collectTaskTypeCounts: (...args) => mockCollectTaskTypeCounts(...args),
    TASK_TYPE_FILTER_CALENDAR: 'calendar',
    TASK_TYPE_FILTER_MESSAGES: 'messages',
    TASK_TYPE_FILTER_REGULAR: 'regular',
}))
jest.mock('../../../utils/backends/Assistants/vmSessionStatus', () => ({
    VM_BADGE_STATE_IN_PROGRESS: 'in_progress',
    VM_BADGE_STATE_PAUSED: 'paused',
    VM_BADGE_STATE_FAILED: 'failed',
    getVmSessionBadgeState: session => session?.badgeState || null,
    watchVmSessionStatus: (...args) => mockWatchVmSessionStatus(...args),
}))
jest.mock('../AutoPostpone/AutoPostponeTasksModal', () => {
    const React = require('react')
    return props => React.createElement('AutoPostponeTasksModal', props)
})
jest.mock('react-tiny-popover', () => {
    const React = require('react')
    return {
        __esModule: true,
        default: ({ children, content }) => React.createElement('Popover', null, children, content),
    }
})
jest.mock('../../ModalsManager/modalsManager', () => ({
    AUTO_POSTPONE_TASKS_MODAL_ID: 'auto-postpone-modal-id',
    storeModal: jest.fn(),
    removeModal: jest.fn(),
}))
jest.mock('../../../redux/actions', () => ({
    setTaskPriorityFilters: priorities => ({ type: 'Set task priority filters', priorities }),
    clearTaskPriorityFilters: () => ({ type: 'Clear task priority filters' }),
    setTaskVmStateFilters: vmStates => ({ type: 'Set task VM state filters', vmStates }),
    clearTaskVmStateFilters: () => ({ type: 'Clear task VM state filters' }),
    setTaskTypeFilters: taskTypes => ({ type: 'Set task type filters', taskTypes }),
    clearTaskTypeFilters: () => ({ type: 'Clear task type filters' }),
    updateTaskVmState: (taskKey, vmState) => ({ type: 'Update task VM state', taskKey, vmState }),
    showFloatPopup: () => ({ type: 'Show float popup' }),
    hideFloatPopup: () => ({ type: 'Hide float popup' }),
}))

import TaskFiltersLine from './TaskFiltersLine'

const buildState = overrides => ({
    currentUser: { uid: 'user-1' },
    selectedProjectIndex: 0,
    loggedUser: { projectIds: ['project-1'] },
    openTasksStore: {},
    subtaskByTaskStore: {},
    taskPriorityFilters: [],
    taskVmStateFilters: [],
    taskTypeFilters: [],
    taskVmStatesByTask: {},
    smallScreenNavigation: false,
    ...overrides,
})

describe('TaskFiltersLine', () => {
    let dispatch

    beforeEach(() => {
        jest.clearAllMocks()
        dispatch = jest.fn()
        useDispatch.mockReturnValue(dispatch)
        mockCollectTaskPriorityCounts.mockReturnValue({ counts: {}, total: 0, prioritized: 0 })
        mockCollectTaskVmSessionRefs.mockReturnValue([])
        mockCollectTaskVmStateCounts.mockReturnValue({ counts: {}, total: 0, available: 0 })
        mockCollectTaskTypeCounts.mockReturnValue({ counts: {}, available: 0 })
    })

    const setState = overrides => {
        const state = buildState(overrides)
        useSelector.mockImplementation(selector => selector(state))
    }

    test('renders one control without visible priority or VM-state group headings', () => {
        mockCollectTaskPriorityCounts.mockReturnValue({ counts: { must_do: 2, none: 1 }, total: 3, prioritized: 2 })
        mockCollectTaskVmStateCounts.mockReturnValue({ counts: { paused: 1, failed: 1 }, total: 3, available: 2 })
        setState({ taskPriorityFilters: ['must_do'], taskVmStateFilters: ['paused'] })

        let component
        act(() => {
            component = renderer.create(<TaskFiltersLine projectId="project-1" />)
        })

        expect(component.root.findAll(node => node.type === View && node.props.testID === 'task-filters')).toHaveLength(
            1
        )
        expect(component.root.findByProps({ testID: 'task-filter-priority-group' })).toBeTruthy()
        expect(component.root.findByProps({ testID: 'task-filter-vm-state-group' })).toBeTruthy()
        expect(component.root.findAll(node => node.props.children === 'Priority')).toHaveLength(0)
        expect(component.root.findAll(node => node.props.children === 'VM States')).toHaveLength(0)
    })

    // AT-2264: the header used to carry a badge with the number of selected filters. It read
    // like an item count next to the per-chip counts, so it is gone -- the highlighted chips
    // already say what is selected. The per-chip counts stay: those are item counts.
    test('does not show how many filters are selected', () => {
        mockCollectTaskPriorityCounts.mockReturnValue({ counts: { must_do: 2, none: 1 }, total: 3, prioritized: 2 })
        mockCollectTaskVmStateCounts.mockReturnValue({ counts: { paused: 1, failed: 1 }, total: 3, available: 2 })
        setState({ taskPriorityFilters: ['must_do'], taskVmStateFilters: ['paused'] })

        let component
        act(() => {
            component = renderer.create(<TaskFiltersLine projectId="project-1" />)
        })

        expect(component.root.findAll(node => node.props.testID === 'task-filter-active-count')).toHaveLength(0)
        expect(
            component.root.findByProps({ testID: 'task-priority-filter-must_do' }).findAllByType(Text).slice(-1)[0]
                .props.children
        ).toBe(2)
    })

    test('keeps all available filter options in one horizontally scrollable line', () => {
        mockCollectTaskPriorityCounts.mockReturnValue({
            counts: { must_do: 1, should_do: 1, could_do: 1, do_later: 1, none: 1 },
            total: 5,
            prioritized: 4,
        })
        mockCollectTaskVmStateCounts.mockReturnValue({
            counts: { in_progress: 1, paused: 1, failed: 1 },
            total: 5,
            available: 3,
        })
        setState({ smallScreenNavigation: true })

        let component
        act(() => {
            component = renderer.create(<TaskFiltersLine projectId="project-1" />)
        })

        const horizontalScroll = component.root.find(
            node => node.props.testID === 'task-filters-horizontal-scroll' && node.props.horizontal === true
        )
        expect(horizontalScroll.props.showsHorizontalScrollIndicator).toBe(false)
        expect(horizontalScroll.props.contentContainerStyle).toMatchObject({
            flexDirection: 'row',
            flexWrap: 'nowrap',
        })
        expect(horizontalScroll.findByProps({ testID: 'task-filter-priority-group' })).toBeTruthy()
        expect(horizontalScroll.findByProps({ testID: 'task-filter-vm-state-group' })).toBeTruthy()
        const expectedFilterTestIds = [
            'task-filter-all',
            'task-priority-filter-must_do',
            'task-priority-filter-should_do',
            'task-priority-filter-could_do',
            'task-priority-filter-do_later',
            'task-priority-filter-none',
            'task-vm-state-filter-in_progress',
            'task-vm-state-filter-paused',
            'task-vm-state-filter-failed',
        ]
        expectedFilterTestIds.forEach(testID => expect(horizontalScroll.findByProps({ testID })).toBeTruthy())
    })

    test('multi-selects priority and VM state in the same control and clears both via All', () => {
        mockCollectTaskPriorityCounts.mockReturnValue({
            counts: { must_do: 1, should_do: 1 },
            total: 2,
            prioritized: 2,
        })
        mockCollectTaskVmStateCounts.mockReturnValue({
            counts: { in_progress: 1, paused: 1 },
            total: 2,
            available: 2,
        })
        setState({ taskPriorityFilters: ['must_do'], taskVmStateFilters: ['in_progress'] })

        let component
        act(() => {
            component = renderer.create(<TaskFiltersLine projectId="project-1" />)
        })

        act(() => component.root.findByProps({ testID: 'task-priority-filter-should_do' }).props.onPress())
        expect(dispatch).toHaveBeenCalledWith({
            type: 'Set task priority filters',
            priorities: ['must_do', 'should_do'],
        })
        act(() => component.root.findByProps({ testID: 'task-vm-state-filter-paused' }).props.onPress())
        expect(dispatch).toHaveBeenCalledWith({
            type: 'Set task VM state filters',
            vmStates: ['in_progress', 'paused'],
        })
        act(() => component.root.findByProps({ testID: 'task-filter-all' }).props.onPress())
        expect(dispatch).toHaveBeenCalledWith({ type: 'Clear task priority filters' })
        expect(dispatch).toHaveBeenCalledWith({ type: 'Clear task VM state filters' })
        expect(dispatch).toHaveBeenCalledWith({ type: 'Clear task type filters' })
    })

    test('shows only the applicable group when no listed task has a VM state', () => {
        mockCollectTaskPriorityCounts.mockReturnValue({ counts: { do_later: 2 }, total: 2, prioritized: 2 })
        setState()

        let component
        act(() => {
            component = renderer.create(<TaskFiltersLine projectId="project-1" />)
        })

        expect(component.root.findByProps({ testID: 'task-filter-priority-group' })).toBeTruthy()
        expect(component.root.findAllByProps({ testID: 'task-filter-vm-state-group' })).toHaveLength(0)
    })

    test('keeps the unified control available for VM states when there are no prioritized tasks', () => {
        mockCollectTaskPriorityCounts.mockReturnValue({ counts: { none: 2 }, total: 2, prioritized: 0 })
        mockCollectTaskVmStateCounts.mockReturnValue({ counts: { in_progress: 1 }, total: 2, available: 1 })
        setState()

        let component
        act(() => {
            component = renderer.create(<TaskFiltersLine projectId="project-1" />)
        })

        expect(component.root.findAllByProps({ testID: 'task-filter-priority-group' })).toHaveLength(0)
        expect(component.root.findByProps({ testID: 'task-filter-vm-state-group' })).toBeTruthy()
        expect(component.root.findByProps({ testID: 'task-vm-state-filter-in_progress' })).toBeTruthy()
    })

    test('uses the project context for VM sessions and releases its watcher on unmount', () => {
        const unsubscribe = jest.fn()
        const sections = [{ taskWithoutEmbeddedProjectId: true }]
        const subtasksByParentId = { parent: [{ id: 'subtask' }] }
        mockCollectTaskVmSessionRefs.mockReturnValue([
            { key: 'project-1__task-1', projectId: 'project-1', taskId: 'task-1' },
        ])
        mockCollectTaskVmStateCounts.mockReturnValue({ counts: { failed: 1 }, total: 1, available: 1 })
        mockWatchVmSessionStatus.mockImplementation((projectId, taskId, callback) => {
            callback({ badgeState: 'failed' })
            return unsubscribe
        })
        setState({
            openTasksStore: { 'project-1user-1': sections },
            subtaskByTaskStore: { 'project-1user-1': subtasksByParentId },
        })

        let component
        act(() => {
            component = renderer.create(<TaskFiltersLine projectId="project-1" />)
        })

        const instances = [{ projectId: 'project-1', sections, subtasksByParentId }]
        expect(mockCollectTaskVmSessionRefs).toHaveBeenCalledWith(instances)
        expect(mockWatchVmSessionStatus).toHaveBeenCalledWith('project-1', 'task-1', expect.any(Function))
        act(() => component.unmount())
        expect(unsubscribe).toHaveBeenCalledTimes(1)
    })

    test('acquires the Auto-postpone popup once and releases it on unmount', () => {
        mockCollectTaskPriorityCounts.mockReturnValue({ counts: { must_do: 1 }, total: 1, prioritized: 1 })
        setState()
        let component

        act(() => {
            component = renderer.create(<TaskFiltersLine projectId="project-1" />)
        })
        const button = component.root.findByProps({ testID: 'task-filter-auto-postpone' })

        act(() => {
            button.props.onPress()
            button.props.onPress()
        })

        expect(storeModal).toHaveBeenCalledTimes(1)
        expect(dispatch.mock.calls.filter(([action]) => action.type === 'Show float popup')).toHaveLength(1)

        act(() => component.unmount())

        expect(removeModal).toHaveBeenCalledWith('auto-postpone-modal-id')
        expect(dispatch.mock.calls.filter(([action]) => action.type === 'Hide float popup')).toHaveLength(1)
    })

    test('releases Auto-postpone when the filter line disappears while it is open', () => {
        mockCollectTaskPriorityCounts.mockReturnValue({ counts: { must_do: 1 }, total: 1, prioritized: 1 })
        setState()
        let component

        act(() => {
            component = renderer.create(<TaskFiltersLine projectId="project-1" />)
        })
        act(() => component.root.findByProps({ testID: 'task-filter-auto-postpone' }).props.onPress())

        mockCollectTaskPriorityCounts.mockReturnValue({ counts: {}, total: 0, prioritized: 0 })
        setState({ openTasksStore: { refreshed: true } })
        act(() => component.update(<TaskFiltersLine projectId="project-1" />))

        expect(component.toJSON()).toBeNull()
        expect(removeModal).toHaveBeenCalledWith('auto-postpone-modal-id')
        expect(dispatch.mock.calls.filter(([action]) => action.type === 'Hide float popup')).toHaveLength(1)
    })

    // AT-3208 - Calendar / Messages chips.
    describe('task type chips', () => {
        const render = () => {
            let component
            act(() => {
                component = renderer.create(<TaskFiltersLine projectId="project-1" />)
            })
            return component
        }
        const typeChipIds = component =>
            component.root
                .findAll(
                    node => typeof node.props.testID === 'string' && node.props.testID.startsWith('task-type-filter-')
                )
                .filter(node => typeof node.type !== 'string' && node.props.onPress)
                .map(node => node.props.testID)
                .filter((id, index, all) => all.indexOf(id) === index)
        const typeDispatches = () =>
            dispatch.mock.calls.map(([action]) => action).filter(action => /task type filters/.test(action.type))

        test('a day with neither type renders no type chip and the line stays as before', () => {
            mockCollectTaskPriorityCounts.mockReturnValue({ counts: { must_do: 1 }, total: 1, prioritized: 1 })
            setState()
            const component = render()
            expect(component.root.findAllByProps({ testID: 'task-filter-type-group' })).toHaveLength(0)
            expect(typeChipIds(component)).toEqual([])
            expect(typeDispatches()).toEqual([{ type: 'Clear task type filters' }])
        })

        test('a day with neither type and no priorities still renders no filter line', () => {
            mockCollectTaskPriorityCounts.mockReturnValue({ counts: { none: 3 }, total: 3, prioritized: 0 })
            setState()
            expect(render().toJSON()).toBeNull()
        })

        test('a day with just calendar tasks offers only the Calendar chip, even without priorities', () => {
            mockCollectTaskPriorityCounts.mockReturnValue({ counts: { none: 3 }, total: 3, prioritized: 0 })
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { calendar: 2 }, available: 2 })
            setState()
            const component = render()
            expect(component.toJSON()).not.toBeNull()
            expect(typeChipIds(component)).toEqual(['task-type-filter-calendar'])
            expect(component.root.findAllByProps({ testID: 'task-filter-priority-group' })).toHaveLength(0)
            expect(component.root.findAllByProps({ testID: 'task-filter-auto-postpone' })).toHaveLength(0)
        })

        test('a day with just message tasks offers only the Messages chip', () => {
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { messages: 4 }, available: 4 })
            setState()
            const component = render()
            expect(typeChipIds(component)).toEqual(['task-type-filter-messages'])
            const chip = component.root.findByProps({ testID: 'task-type-filter-messages' })
            const texts = chip.findAllByType(Text).map(node => node.props.children)
            expect(texts).toContain('Messages')
            expect(texts).toContain(4)
        })

        test('both types render after the priority chips with their counts', () => {
            mockCollectTaskPriorityCounts.mockReturnValue({ counts: { must_do: 1 }, total: 5, prioritized: 1 })
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { calendar: 2, messages: 3 }, available: 5 })
            setState()
            const component = render()
            const ids = component.root
                .findAll(node => typeof node.type !== 'string' && node.props.onPress && node.props.testID)
                .map(node => node.props.testID)
                .filter((id, index, all) => all.indexOf(id) === index)
            expect(ids.indexOf('task-priority-filter-must_do')).toBeLessThan(ids.indexOf('task-type-filter-calendar'))
            expect(typeChipIds(component)).toEqual(['task-type-filter-calendar', 'task-type-filter-messages'])
        })

        test('toggles each type independently, both on, and back off', () => {
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { calendar: 2, messages: 3 }, available: 5 })
            setState()
            let component = render()
            act(() => component.root.findByProps({ testID: 'task-type-filter-calendar' }).props.onPress())
            expect(dispatch).toHaveBeenLastCalledWith({ type: 'Set task type filters', taskTypes: ['calendar'] })

            setState({ taskTypeFilters: ['calendar'] })
            act(() => component.update(<TaskFiltersLine projectId="project-1" />))
            expect(component.root.findByProps({ testID: 'task-type-filter-calendar' }).props.selected).toBe(true)
            expect(component.root.findByProps({ testID: 'task-filter-all' }).props.selected).toBe(false)
            act(() => component.root.findByProps({ testID: 'task-type-filter-messages' }).props.onPress())
            expect(dispatch).toHaveBeenLastCalledWith({
                type: 'Set task type filters',
                taskTypes: ['calendar', 'messages'],
            })

            setState({ taskTypeFilters: ['calendar', 'messages'] })
            act(() => component.update(<TaskFiltersLine projectId="project-1" />))
            act(() => component.root.findByProps({ testID: 'task-type-filter-calendar' }).props.onPress())
            expect(dispatch).toHaveBeenLastCalledWith({ type: 'Set task type filters', taskTypes: ['messages'] })

            setState({ taskTypeFilters: ['messages'] })
            act(() => component.update(<TaskFiltersLine projectId="project-1" />))
            act(() => component.root.findByProps({ testID: 'task-type-filter-messages' }).props.onPress())
            expect(dispatch).toHaveBeenLastCalledWith({ type: 'Set task type filters', taskTypes: [] })
        })

        test('a selected type keeps its chip because counts come from the unfiltered list', () => {
            mockCollectTaskPriorityCounts.mockReturnValue({ counts: { must_do: 1 }, total: 4, prioritized: 1 })
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { calendar: 2, messages: 1 }, available: 3 })
            const openTasksStore = { 'project-1user-1': [['unfiltered-day']] }
            setState({ openTasksStore, taskTypeFilters: ['calendar'], taskPriorityFilters: ['must_do'] })
            const component = render()
            expect(mockCollectTaskTypeCounts).toHaveBeenCalledWith([
                { projectId: 'project-1', sections: [['unfiltered-day']], subtasksByParentId: undefined },
            ])
            expect(typeChipIds(component)).toEqual(['task-type-filter-calendar', 'task-type-filter-messages'])
            expect(component.root.findByProps({ testID: 'task-priority-filter-must_do' }).props.selected).toBe(true)
            expect(typeDispatches()).toEqual([{ type: 'Clear task type filters' }])
        })

        test('on a new day without the selected type its selection is dropped, the other type stays', () => {
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { calendar: 2, messages: 1 }, available: 3 })
            setState({ taskTypeFilters: ['calendar', 'messages'] })
            const component = render()
            dispatch.mockClear()

            mockCollectTaskTypeCounts.mockReturnValue({ counts: { messages: 2 }, available: 2 })
            setState({ taskTypeFilters: ['calendar', 'messages'], openTasksStore: { nextDay: true } })
            act(() => component.update(<TaskFiltersLine projectId="project-1" />))
            expect(typeDispatches()).toEqual([{ type: 'Set task type filters', taskTypes: ['messages'] }])
            expect(typeChipIds(component)).toEqual(['task-type-filter-messages'])
        })

        test('on a new day without any typed task the type selection is cleared', () => {
            mockCollectTaskPriorityCounts.mockReturnValue({ counts: { must_do: 1 }, total: 1, prioritized: 1 })
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { calendar: 1 }, available: 1 })
            setState({ taskTypeFilters: ['calendar'] })
            const component = render()
            dispatch.mockClear()

            mockCollectTaskTypeCounts.mockReturnValue({ counts: {}, available: 0 })
            setState({ taskTypeFilters: ['calendar'], openTasksStore: { nextDay: true } })
            act(() => component.update(<TaskFiltersLine projectId="project-1" />))
            expect(typeDispatches()).toEqual([{ type: 'Clear task type filters' }])
            expect(component.root.findAllByProps({ testID: 'task-filter-type-group' })).toHaveLength(0)
        })

        test('switching project clears the type filters with the others', () => {
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { calendar: 1 }, available: 1 })
            setState({ taskTypeFilters: ['calendar'] })
            const component = render()
            dispatch.mockClear()
            setState({ taskTypeFilters: ['calendar'], selectedProjectIndex: 2 })
            act(() => component.update(<TaskFiltersLine projectId="project-1" />))
            expect(typeDispatches()).toEqual([{ type: 'Clear task type filters' }])
        })
    })

    // AT-3208 follow-up - "Regular tasks" chip.
    describe('regular task type chip', () => {
        const render = (props = { projectId: 'project-1' }) => {
            let component
            act(() => {
                component = renderer.create(<TaskFiltersLine {...props} />)
            })
            return component
        }
        const typeChipIds = component =>
            component.root
                .findAll(
                    node => typeof node.props.testID === 'string' && node.props.testID.startsWith('task-type-filter-')
                )
                .filter(node => typeof node.type !== 'string' && node.props.onPress)
                .map(node => node.props.testID)
                .filter((id, index, all) => all.indexOf(id) === index)
        const typeDispatches = () =>
            dispatch.mock.calls.map(([action]) => action).filter(action => /task type filters/.test(action.type))
        const chipTexts = (component, testID) =>
            component.root
                .findByProps({ testID })
                .findAllByType(Text)
                .map(node => node.props.children)

        test('a day with only regular tasks and no priorities still renders no filter line', () => {
            mockCollectTaskPriorityCounts.mockReturnValue({ counts: { none: 3 }, total: 3, prioritized: 0 })
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { regular: 3 }, available: 0 })
            setState()
            expect(render().toJSON()).toBeNull()
        })

        test('a day with only regular tasks and priorities shows no type group (unchanged)', () => {
            mockCollectTaskPriorityCounts.mockReturnValue({ counts: { must_do: 1, none: 2 }, total: 3, prioritized: 1 })
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { regular: 3 }, available: 0 })
            setState()
            const component = render()
            expect(component.root.findAllByProps({ testID: 'task-filter-priority-group' }).length).toBeGreaterThan(0)
            expect(component.root.findAllByProps({ testID: 'task-filter-type-group' })).toHaveLength(0)
            expect(typeChipIds(component)).toEqual([])
        })

        test('shows Regular tasks after Calendar and Messages with its unfiltered count', () => {
            mockCollectTaskTypeCounts.mockReturnValue({
                counts: { calendar: 2, messages: 1, regular: 5 },
                available: 3,
            })
            setState()
            const component = render()
            expect(typeChipIds(component)).toEqual([
                'task-type-filter-calendar',
                'task-type-filter-messages',
                'task-type-filter-regular',
            ])
            const texts = chipTexts(component, 'task-type-filter-regular')
            expect(texts).toContain('Regular tasks')
            expect(texts).toContain(5)
        })

        test('a day without regular tasks offers no Regular chip', () => {
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { calendar: 2, messages: 1 }, available: 3 })
            setState()
            expect(typeChipIds(render())).toEqual(['task-type-filter-calendar', 'task-type-filter-messages'])
        })

        test('a day with calendar but no message tasks offers Calendar and Regular', () => {
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { calendar: 1, regular: 4 }, available: 1 })
            setState()
            expect(typeChipIds(render())).toEqual(['task-type-filter-calendar', 'task-type-filter-regular'])
        })

        test('toggles Regular alone, combines it with Calendar (OR) and switches it off again', () => {
            mockCollectTaskTypeCounts.mockReturnValue({
                counts: { calendar: 2, messages: 1, regular: 5 },
                available: 3,
            })
            setState()
            const component = render()
            act(() => component.root.findByProps({ testID: 'task-type-filter-regular' }).props.onPress())
            expect(dispatch).toHaveBeenLastCalledWith({ type: 'Set task type filters', taskTypes: ['regular'] })

            setState({ taskTypeFilters: ['regular'] })
            act(() => component.update(<TaskFiltersLine projectId="project-1" />))
            expect(component.root.findByProps({ testID: 'task-type-filter-regular' }).props.selected).toBe(true)
            expect(component.root.findByProps({ testID: 'task-filter-all' }).props.selected).toBe(false)
            // The selected type keeps all chips: counts come from the unfiltered list.
            expect(typeChipIds(component)).toHaveLength(3)
            expect(chipTexts(component, 'task-type-filter-calendar')).toContain(2)

            act(() => component.root.findByProps({ testID: 'task-type-filter-calendar' }).props.onPress())
            expect(dispatch).toHaveBeenLastCalledWith({
                type: 'Set task type filters',
                taskTypes: ['regular', 'calendar'],
            })

            setState({ taskTypeFilters: ['regular', 'calendar'] })
            act(() => component.update(<TaskFiltersLine projectId="project-1" />))
            act(() => component.root.findByProps({ testID: 'task-type-filter-regular' }).props.onPress())
            expect(dispatch).toHaveBeenLastCalledWith({ type: 'Set task type filters', taskTypes: ['calendar'] })
        })

        test('Regular combines with a selected priority and All clears both', () => {
            mockCollectTaskPriorityCounts.mockReturnValue({ counts: { must_do: 2 }, total: 8, prioritized: 2 })
            mockCollectTaskTypeCounts.mockReturnValue({
                counts: { calendar: 2, messages: 1, regular: 5 },
                available: 3,
            })
            setState({ taskTypeFilters: ['regular'], taskPriorityFilters: ['must_do'] })
            const component = render()
            expect(component.root.findByProps({ testID: 'task-type-filter-regular' }).props.selected).toBe(true)
            expect(component.root.findByProps({ testID: 'task-priority-filter-must_do' }).props.selected).toBe(true)
            dispatch.mockClear()
            act(() => component.root.findByProps({ testID: 'task-filter-all' }).props.onPress())
            expect(dispatch).toHaveBeenCalledWith({ type: 'Clear task priority filters' })
            expect(dispatch).toHaveBeenCalledWith({ type: 'Clear task VM state filters' })
            expect(dispatch).toHaveBeenCalledWith({ type: 'Clear task type filters' })
        })

        test('on a new day without regular tasks the Regular selection is dropped, Calendar stays', () => {
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { calendar: 2, regular: 3 }, available: 2 })
            setState({ taskTypeFilters: ['regular', 'calendar'] })
            const component = render()
            dispatch.mockClear()

            mockCollectTaskTypeCounts.mockReturnValue({ counts: { calendar: 1 }, available: 1 })
            setState({ taskTypeFilters: ['regular', 'calendar'], openTasksStore: { nextDay: true } })
            act(() => component.update(<TaskFiltersLine projectId="project-1" />))
            expect(typeDispatches()).toEqual([{ type: 'Set task type filters', taskTypes: ['calendar'] }])
            expect(typeChipIds(component)).toEqual(['task-type-filter-calendar'])
        })

        test('on a new day with only regular tasks the Regular selection is cleared with the type group', () => {
            mockCollectTaskPriorityCounts.mockReturnValue({ counts: { must_do: 1 }, total: 4, prioritized: 1 })
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { messages: 1, regular: 3 }, available: 1 })
            setState({ taskTypeFilters: ['regular'] })
            const component = render()
            dispatch.mockClear()

            mockCollectTaskTypeCounts.mockReturnValue({ counts: { regular: 4 }, available: 0 })
            setState({ taskTypeFilters: ['regular'], openTasksStore: { nextDay: true } })
            act(() => component.update(<TaskFiltersLine projectId="project-1" />))
            expect(typeDispatches()).toEqual([{ type: 'Clear task type filters' }])
            expect(component.root.findAllByProps({ testID: 'task-filter-type-group' })).toHaveLength(0)
        })

        test('in All projects the counts are collected over every project of the user', () => {
            mockCollectTaskTypeCounts.mockReturnValue({ counts: { messages: 1, regular: 6 }, available: 1 })
            const openTasksStore = { 'project-1user-1': [['p1-day']], 'project-2user-1': [['p2-day']] }
            setState({
                openTasksStore,
                loggedUser: { projectIds: ['project-1', 'project-2'] },
                selectedProjectIndex: -1,
            })
            const component = render({})
            expect(mockCollectTaskTypeCounts).toHaveBeenCalledWith([
                { projectId: 'project-1', sections: [['p1-day']], subtasksByParentId: undefined },
                { projectId: 'project-2', sections: [['p2-day']], subtasksByParentId: undefined },
            ])
            expect(typeChipIds(component)).toEqual(['task-type-filter-messages', 'task-type-filter-regular'])
        })
    })
})
