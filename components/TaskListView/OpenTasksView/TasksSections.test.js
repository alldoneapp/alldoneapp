import React from 'react'
import renderer, { act } from 'react-test-renderer'

import TasksSections from './TasksSections'

let mockState

jest.mock('react-redux', () => ({
    useSelector: selector => selector(mockState),
}))
jest.mock('@hello-pangea/dnd', () => ({
    DragDropContext: ({ children }) => children,
}))
jest.mock('../../../redux/store', () => ({
    getState: jest.fn(() => ({})),
}))
jest.mock('../../DragSystem/DragHelper', () => ({
    onBeforeCapture: jest.fn(),
    onDragEnd: jest.fn(),
}))
jest.mock('./MainSection', () => 'MainSection')
jest.mock('./MentionSection', () => 'MentionSection')
jest.mock('./SuggestedSectionList', () => 'SuggestedSectionList')
jest.mock('./OriginallyFromSectionList', () => 'OriginallyFromSectionList')
jest.mock('./ObservedFromSectionList', () => 'ObservedFromSectionList')
jest.mock('./StreamAndUserTasksSectionList', () => 'StreamAndUserTasksSectionList')
jest.mock('./CalendarSectionContainer', () => 'CalendarSectionContainer')
// The real module pulls in firestore.js, which needs the build-injected .env. Only the bucket
// indexes matter here, so stub them the way taskPriorityFilterHelper.test.js does.
jest.mock('../../../utils/backends/openTasks', () => ({
    MENTION_TASK_INDEX: 4,
    SUGGESTED_TASK_INDEX: 5,
    WORKFLOW_TASK_INDEX: 6,
    OBSERVED_TASKS_INDEX: 7,
    STREAM_AND_USER_TASKS_INDEX: 8,
    CALENDAR_TASK_INDEX: 10,
}))

describe('TasksSections assistant profile workflow tasks', () => {
    beforeEach(() => {
        const tasksByType = Array.from({ length: 11 }, () => [])
        tasksByType[6] = [['workflow-step-1', []]]
        mockState = {
            filteredOpenTasksStore: {
                instance: [tasksByType],
            },
        }
    })

    it('shows received workflow tasks in the assistant Open tab', () => {
        let tree
        act(() => {
            tree = renderer.create(
                <TasksSections
                    projectId="project-1"
                    dateIndex={0}
                    projectIndex={0}
                    instanceKey="instance"
                    assistantProfileMode
                />
            )
        })

        expect(tree.root.findAllByType('OriginallyFromSectionList')).toHaveLength(1)
    })
})

// AT-2377 - calendar tasks get their own section back. Email tasks deliberately do not: their old
// bucket rendered nowhere on this board, so they stay inside MainSection.
describe('TasksSections calendar section', () => {
    const renderSections = extraProps => {
        let tree
        act(() => {
            tree = renderer.create(
                <TasksSections
                    projectId="project-1"
                    dateIndex={0}
                    projectIndex={0}
                    instanceKey="instance"
                    {...extraProps}
                />
            )
        })
        return tree
    }

    const setCalendarTasks = calendarTasksByGoal => {
        const tasksByType = Array.from({ length: 12 }, () => [])
        tasksByType[10] = calendarTasksByGoal
        mockState = { filteredOpenTasksStore: { instance: [tasksByType] } }
    }

    it('renders a dedicated calendar section when the day has calendar tasks', () => {
        setCalendarTasks([['0', [{ id: 'task-1' }]]])

        const tree = renderSections()

        expect(tree.root.findAllByType('CalendarSectionContainer')).toHaveLength(1)
        expect(tree.root.findAllByType('MainSection')).toHaveLength(1)
    })

    it('renders no calendar section on a day without calendar tasks', () => {
        setCalendarTasks([])

        const tree = renderSections()

        expect(tree.root.findAllByType('CalendarSectionContainer')).toHaveLength(0)
        expect(tree.root.findAllByType('MainSection')).toHaveLength(1)
    })

    it('keeps the calendar section out of the assistant profile timeline', () => {
        setCalendarTasks([['0', [{ id: 'task-1' }]]])

        const tree = renderSections({ assistantProfileMode: true })

        expect(tree.root.findAllByType('CalendarSectionContainer')).toHaveLength(0)
    })

    // AT-3027 - the Calendar section jumps into its project from All projects, so it needs its index.
    it('hands the project index to the Calendar section', () => {
        setCalendarTasks([['0', [{ id: 'meeting-1' }]]])

        const tree = renderSections({ projectIndex: 4 })

        expect(tree.root.findByType('CalendarSectionContainer').props.projectIndex).toBe(4)
    })

    // AT-3301 - email tasks are rows of the main list; there is no Messages (or Email) section.
    it('never renders a dedicated messages or email section, even with a filled legacy slot 12', () => {
        setCalendarTasks([])
        mockState.filteredOpenTasksStore.instance[0][12] = [['0', [{ id: 'message-1' }]]]

        const tree = renderSections()

        expect(tree.root.findAllByType('MessagesSection')).toHaveLength(0)
        expect(tree.root.findAllByType('EmailSection')).toHaveLength(0)
        expect(tree.root.findAllByType('MainSection')).toHaveLength(1)
    })
})
