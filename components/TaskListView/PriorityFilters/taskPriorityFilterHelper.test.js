/**
 * @jest-environment jsdom
 */

const mockGetState = jest.fn()

jest.mock('../../../redux/store', () => ({
    getState: () => mockGetState(),
}))

// The real openTasks.js imports this helper back (circular), so its constants
// are undefined while the helper's module body runs and only exist later. The
// mock stays EMPTY until beforeAll to emulate that — a regression to eager,
// module-scope capture of the constants makes every test here fail.
jest.mock('../../../utils/backends/openTasks', () => ({}))

beforeAll(() => {
    Object.assign(require('../../../utils/backends/openTasks'), {
        TODAY_DATE: '0',
        DATE_TASK_INDEX: 0,
        AMOUNT_TASKS_INDEX: 1,
        ESTIMATION_TASKS_INDEX: 2,
        MAIN_TASK_INDEX: 3,
        MENTION_TASK_INDEX: 4,
        SUGGESTED_TASK_INDEX: 5,
        WORKFLOW_TASK_INDEX: 6,
        OBSERVED_TASKS_INDEX: 7,
        STREAM_AND_USER_TASKS_INDEX: 8,
        ACTIVE_GOALS_INDEX: 9,
        CALENDAR_TASK_INDEX: 10,
        EMPTY_SECTION_INDEX: 11,
        // AT-3301: the Messages bucket is gone; the chip asks the task (same rule as openTasks.js).
        isMessageTask: task => !!task && !!task.gmailData && (task.userIds || []).length <= 1,
    })
})

jest.mock('../../../utils/EstimationHelper', () => ({
    ESTIMATION_0_MIN: 0,
    getEstimationRealValue: (projectId, estimation) => estimation,
}))

jest.mock('../../SettingsView/ProjectsSettings/ProjectHelper', () => ({
    checkIfSelectedProject: projectIndex => projectIndex >= 0,
}))

import {
    collectTaskPriorityCounts,
    collectTaskTypeCounts,
    collectTaskVmSessionRefs,
    collectTaskVmStateCounts,
    filterOpenTasksSectionsByPriority,
    filterOpenTasksSectionsByType,
    filterOpenTasksSectionsByVmState,
} from './taskPriorityFilterHelper'

const OPEN_STEP = -1

const makeTask = (id, priority, estimation = 0) => ({
    id,
    priority,
    projectId: 'project-1',
    stepHistory: [OPEN_STEP],
    estimations: { [OPEN_STEP]: estimation },
})

const makePersistedTask = (id, priority, estimation = 0) => {
    const task = makeTask(id, priority, estimation)
    delete task.projectId
    return task
}

// AT-3301: email tasks are ordinary rows of the main list. `messageTasks` in the fixtures below are
// therefore email-origin tasks merged into the main list's goal groups, not a section of their own.
const asMessageTask = task => ({ ...task, gmailData: { messageId: `msg-${task.id}` }, userIds: ['user-1'] })

const mergeIntoGoalGroups = (groups, extraGroups) => {
    const merged = groups.map(([goalId, tasks]) => [goalId, [...tasks]])
    extraGroups.forEach(([goalId, tasks]) => {
        const existing = merged.find(([id]) => id === goalId)
        if (existing) existing[1].push(...tasks)
        else merged.push([goalId, [...tasks]])
    })
    return merged
}

const makeSection = (
    date,
    {
        mainTasks = [],
        observedTasks = [],
        emptyGoals = [],
        activeGoals = [],
        calendarTasks = [],
        messageTasks = [],
        workflowTasks = [],
    } = {}
) => {
    const section = []
    section[0] = date // DATE_TASK_INDEX
    section[1] = 0 // AMOUNT_TASKS_INDEX
    section[2] = 0 // ESTIMATION_TASKS_INDEX
    section[3] = mergeIntoGoalGroups(
        mainTasks,
        messageTasks.map(([goalId, tasks]) => [goalId, tasks.map(asMessageTask)])
    ) // MAIN_TASK_INDEX
    section[4] = [] // MENTION_TASK_INDEX
    section[5] = [] // SUGGESTED_TASK_INDEX
    section[6] = workflowTasks // WORKFLOW_TASK_INDEX
    section[7] = observedTasks // OBSERVED_TASKS_INDEX
    section[8] = [] // STREAM_AND_USER_TASKS_INDEX
    section[9] = activeGoals // ACTIVE_GOALS_INDEX
    section[10] = calendarTasks // CALENDAR_TASK_INDEX
    section[11] = emptyGoals // EMPTY_SECTION_INDEX
    return section
}

describe('filterOpenTasksSectionsByPriority', () => {
    beforeEach(() => {
        mockGetState.mockReturnValue({ currentUser: { uid: 'user-1' }, selectedProjectIndex: 0 })
    })

    test('returns the input untouched when no priorities are selected', () => {
        const sections = [makeSection('0', { mainTasks: [['goal-1', [makeTask('a', 'must_do')]]] })]
        expect(filterOpenTasksSectionsByPriority(sections, [])).toBe(sections)
    })

    test('keeps only matching tasks and recalculates amount and estimation', () => {
        const sections = [
            makeSection('0', {
                mainTasks: [['goal-1', [makeTask('a', 'must_do', 30), makeTask('b', 'do_later', 60)]]],
            }),
        ]
        sections[0][1] = 2
        sections[0][2] = 90

        const filtered = filterOpenTasksSectionsByPriority(sections, ['must_do'])
        expect(filtered).toHaveLength(1)
        expect(filtered[0][3]).toEqual([['goal-1', [expect.objectContaining({ id: 'a' })]]])
        expect(filtered[0][1]).toBe(1)
        expect(filtered[0][2]).toBe(30)
    })

    test('tasks without priority match the "none" filter', () => {
        const sections = [makeSection('0', { mainTasks: [['goal-1', [makeTask('a', undefined)]]] })]
        const filtered = filterOpenTasksSectionsByPriority(sections, ['none'])
        expect(filtered[0][1]).toBe(1)
    })

    test('drops emptied dates but keeps today in the selected-project view', () => {
        const sections = [
            makeSection('0', { mainTasks: [['goal-1', [makeTask('a', 'do_later')]]] }),
            makeSection('20260707', { mainTasks: [['goal-2', [makeTask('b', 'do_later')]]] }),
            makeSection('20260708', {
                mainTasks: [['goal-3', [makeTask('c', 'do_later')]]],
                emptyGoals: [{ id: 'goal-4' }],
            }),
        ]

        const filtered = filterOpenTasksSectionsByPriority(sections, ['must_do'])
        expect(filtered.map(section => section[0])).toEqual(['0', '20260708'])
        expect(filtered[0][1]).toBe(0)
    })

    test('drops an emptied today section in the all-projects view', () => {
        mockGetState.mockReturnValue({ currentUser: { uid: 'user-1' }, selectedProjectIndex: -1 })
        const sections = [makeSection('0', { mainTasks: [['goal-1', [makeTask('a', 'do_later')]]] })]
        expect(filterOpenTasksSectionsByPriority(sections, ['must_do'])).toEqual([])
    })

    test('keeps a parent without priority when one of its subtasks matches', () => {
        const sections = [
            makeSection('0', {
                mainTasks: [['goal-1', [makeTask('parent-1', undefined, 15), makeTask('parent-2', undefined)]]],
            }),
        ]
        const subtasksByParentId = {
            'parent-1': [makeTask('sub-1', 'must_do')],
        }

        const filtered = filterOpenTasksSectionsByPriority(sections, ['must_do'], subtasksByParentId)
        expect(filtered[0][3]).toEqual([['goal-1', [expect.objectContaining({ id: 'parent-1' })]]])
        expect(filtered[0][1]).toBe(1)
    })

    test('filters observed tasks and uses the observer estimation', () => {
        const observedTask = {
            id: 'obs',
            priority: 'must_do',
            projectId: 'project-1',
            estimationsByObserverIds: { 'user-1': 45 },
        }
        const sections = [makeSection('0', { observedTasks: [['user-2', [['goal-1', [observedTask]]]]] })]

        const filtered = filterOpenTasksSectionsByPriority(sections, ['must_do'])
        expect(filtered[0][7]).toEqual([['user-2', [['goal-1', [expect.objectContaining({ id: 'obs' })]]]]])
        expect(filtered[0][1]).toBe(1)
        expect(filtered[0][2]).toBe(45)
    })
})

// AT-2377 - the Calendar section is grouped by goal exactly like the main list. It feeds the same
// counters, so leaving it out would make the day header disagree with what the day renders.
describe('calendar tasks in the priority filters', () => {
    beforeEach(() => {
        mockGetState.mockReturnValue({ currentUser: { uid: 'user-1' }, selectedProjectIndex: 0 })
    })

    test('counts calendar tasks alongside main tasks', () => {
        const instance = {
            sections: [
                makeSection('0', {
                    mainTasks: [['goal-1', [makeTask('a', 'must_do')]]],
                    calendarTasks: [['goal-1', [makeTask('meeting-1', 'must_do'), makeTask('meeting-2', undefined)]]],
                }),
            ],
        }

        const { counts, total } = collectTaskPriorityCounts([instance])
        expect(counts).toEqual({ must_do: 2, none: 1 })
        expect(total).toBe(3)
    })

    test('filters the calendar bucket and folds it into the recalculated day amount', () => {
        const sections = [
            makeSection('0', {
                mainTasks: [['goal-1', [makeTask('a', 'must_do', 5)]]],
                calendarTasks: [['goal-1', [makeTask('meeting-1', 'must_do', 30), makeTask('meeting-2', 'do_later')]]],
            }),
        ]

        const [day] = filterOpenTasksSectionsByPriority(sections, ['must_do'])

        expect(day[10]).toEqual([['goal-1', [expect.objectContaining({ id: 'meeting-1' })]]])
        expect(day[1]).toBe(2)
        expect(day[2]).toBe(35)
    })
})

describe('collectTaskPriorityCounts', () => {
    test('aggregates counts across instances and reports prioritized total', () => {
        const instanceA = {
            sections: [
                makeSection('0', {
                    mainTasks: [['goal-1', [makeTask('a', 'must_do'), makeTask('b', undefined)]]],
                }),
            ],
        }
        const instanceB = {
            sections: [
                makeSection('0', {
                    observedTasks: [['user-2', [['goal-1', [makeTask('c', 'must_do'), makeTask('d', 'do_later')]]]]],
                }),
            ],
        }

        const { counts, total, prioritized } = collectTaskPriorityCounts([instanceA, instanceB, undefined])
        expect(counts).toEqual({ must_do: 2, do_later: 1, none: 1 })
        expect(total).toBe(4)
        expect(prioritized).toBe(3)
    })

    test('counts subtasks of listed parents by their own priority', () => {
        const instance = {
            sections: [
                makeSection('0', {
                    mainTasks: [['goal-1', [makeTask('parent-1', undefined)]]],
                }),
            ],
            subtasksByParentId: {
                'parent-1': [makeTask('sub-1', 'must_do'), makeTask('sub-2', undefined)],
                'not-listed-parent': [makeTask('sub-3', 'should_do')],
            },
        }

        const { counts, total, prioritized } = collectTaskPriorityCounts([instance])
        expect(counts).toEqual({ must_do: 1, none: 2 })
        expect(total).toBe(3)
        expect(prioritized).toBe(1)
    })
})

describe('VM state task list filters', () => {
    beforeEach(() => {
        mockGetState.mockReturnValue({ currentUser: { uid: 'user-1' }, selectedProjectIndex: 0 })
    })

    test('keeps only tasks matching any selected VM state and recalculates totals', () => {
        const sections = [
            makeSection('0', {
                mainTasks: [['goal-1', [makeTask('a', 'must_do', 30), makeTask('b', 'must_do', 60), makeTask('c')]]],
            }),
        ]
        const vmStatesByTask = {
            'project-1__a': 'in_progress',
            'project-1__b': 'failed',
        }

        const filtered = filterOpenTasksSectionsByVmState(sections, ['in_progress', 'paused'], vmStatesByTask)
        expect(filtered[0][3]).toEqual([['goal-1', [expect.objectContaining({ id: 'a' })]]])
        expect(filtered[0][1]).toBe(1)
        expect(filtered[0][2]).toBe(30)
    })

    test('returns the input untouched when no VM state is selected', () => {
        const sections = [makeSection('0', { mainTasks: [['goal-1', [makeTask('a')]]] })]
        expect(filterOpenTasksSectionsByVmState(sections, [], {})).toBe(sections)
    })

    test('filters persisted tasks without an embedded projectId using the list project context', () => {
        const sections = [
            makeSection('0', {
                mainTasks: [['goal-1', [makePersistedTask('paused-task'), makePersistedTask('task-without-session')]]],
            }),
        ]

        const filtered = filterOpenTasksSectionsByVmState(
            sections,
            ['paused'],
            { 'project-1__paused-task': 'paused' },
            undefined,
            'project-1'
        )

        expect(filtered[0][3]).toEqual([['goal-1', [expect.objectContaining({ id: 'paused-task' })]]])
        expect(filtered[0][1]).toBe(1)
    })

    test('keeps a parent when one of its subtasks has the selected VM state', () => {
        const sections = [
            makeSection('0', {
                mainTasks: [['goal-1', [makeTask('parent-1'), makeTask('parent-2')]]],
            }),
        ]
        const subtasksByParentId = {
            'parent-1': [makeTask('sub-1')],
        }
        const filtered = filterOpenTasksSectionsByVmState(
            sections,
            ['paused'],
            { 'project-1__sub-1': 'paused' },
            subtasksByParentId
        )

        expect(filtered[0][3]).toEqual([['goal-1', [expect.objectContaining({ id: 'parent-1' })]]])
        expect(filtered[0][1]).toBe(1)
    })

    test('composes with the priority filter as an intersection', () => {
        const sections = [
            makeSection('0', {
                mainTasks: [
                    ['goal-1', [makeTask('a', 'must_do'), makeTask('b', 'must_do'), makeTask('c', 'do_later')]],
                ],
            }),
        ]
        const prioritized = filterOpenTasksSectionsByPriority(sections, ['must_do'])
        const filtered = filterOpenTasksSectionsByVmState(prioritized, ['failed'], {
            'project-1__a': 'in_progress',
            'project-1__b': 'failed',
            'project-1__c': 'failed',
        })

        expect(filtered[0][3]).toEqual([['goal-1', [expect.objectContaining({ id: 'b' })]]])
    })

    test('keeps a parent when the same subtask matches combined priority and VM filters', () => {
        const sections = [
            makeSection('0', {
                mainTasks: [['goal-1', [makePersistedTask('parent-1')]]],
            }),
        ]
        const subtasksByParentId = {
            'parent-1': [makePersistedTask('sub-1', 'must_do')],
        }

        const prioritized = filterOpenTasksSectionsByPriority(sections, ['must_do'], subtasksByParentId)
        const filtered = filterOpenTasksSectionsByVmState(
            prioritized,
            ['paused'],
            { 'project-1__sub-1': 'paused' },
            subtasksByParentId,
            'project-1'
        )

        expect(filtered[0][3]).toEqual([['goal-1', [expect.objectContaining({ id: 'parent-1' })]]])
        expect(filtered[0][1]).toBe(1)
    })

    test('counts supported states while keeping all tasks in the All total', () => {
        const instance = {
            projectId: 'project-1',
            sections: [
                makeSection('0', {
                    mainTasks: [['goal-1', [makePersistedTask('a'), makePersistedTask('b')]]],
                }),
            ],
            subtasksByParentId: { a: [makePersistedTask('sub-1')] },
        }
        const result = collectTaskVmStateCounts([instance], {
            'project-1__a': 'in_progress',
            'project-1__sub-1': 'failed',
        })

        expect(result).toEqual({ counts: { in_progress: 1, failed: 1 }, total: 3, available: 2 })
    })

    const makeVmTask = id => ({ ...makePersistedTask(id), hasVmSession: true })

    test('collects unique session references for listed tasks and subtasks', () => {
        const repeatedTask = makeVmTask('a')
        const instance = {
            projectId: 'project-1',
            sections: [
                makeSection('0', { mainTasks: [['goal-1', [repeatedTask]]] }),
                makeSection('later', { mainTasks: [['goal-1', [repeatedTask]]] }),
            ],
            subtasksByParentId: { a: [makeVmTask('sub-1')] },
        }

        expect(collectTaskVmSessionRefs([instance])).toEqual([
            { key: 'project-1__a', projectId: 'project-1', taskId: 'a' },
            { key: 'project-1__sub-1', projectId: 'project-1', taskId: 'sub-1' },
        ])
    })

    test('keeps identical task ids distinct across all-project list contexts', () => {
        const instances = ['project-1', 'project-2'].map(projectId => ({
            projectId,
            sections: [makeSection('0', { mainTasks: [['goal-1', [makeVmTask('same-task-id')]]] })],
        }))

        expect(collectTaskVmSessionRefs(instances)).toEqual([
            { key: 'project-1__same-task-id', projectId: 'project-1', taskId: 'same-task-id' },
            { key: 'project-2__same-task-id', projectId: 'project-2', taskId: 'same-task-id' },
        ])
    })

    test('watches no session for a task whose thread never hosted a VM job (AT-2907)', () => {
        const instance = {
            projectId: 'project-1',
            sections: [makeSection('0', { mainTasks: [['goal-1', [makePersistedTask('a'), makeVmTask('b')]]] })],
            subtasksByParentId: { a: [makePersistedTask('sub-1'), makeVmTask('sub-2')] },
        }

        expect(collectTaskVmSessionRefs([instance])).toEqual([
            { key: 'project-1__sub-2', projectId: 'project-1', taskId: 'sub-2' },
            { key: 'project-1__b', projectId: 'project-1', taskId: 'b' },
        ])
    })
})

// AT-3208 - Calendar / Messages chips. A task's type is the board section it was sorted into.
describe('task type filters', () => {
    beforeEach(() => {
        mockGetState.mockReturnValue({ currentUser: { uid: 'user-1' }, selectedProjectIndex: 0 })
    })

    const ids = (section, index) => (section[index] || []).flatMap(([, tasks]) => tasks.map(task => task.id))

    const mixedDay = (date = '0') =>
        makeSection(date, {
            mainTasks: [['goal-1', [makeTask('main-must', 'must_do', 10), makeTask('main-none', undefined, 20)]]],
            calendarTasks: [
                ['goal-1', [makeTask('meeting-must', 'must_do', 30)]],
                ['0', [makeTask('meeting-none', undefined, 45)]],
            ],
            messageTasks: [['0', [makeTask('mail-should', 'should_do', 5), makeTask('mail-none', undefined, 0)]]],
            workflowTasks: [['user-2', [['0', [makeTask('workflow', 'must_do', 15)]]]]],
        })

    test('returns the input untouched when no type is selected (existing behaviour)', () => {
        const sections = [mixedDay()]
        expect(filterOpenTasksSectionsByType(sections, [])).toBe(sections)
        expect(filterOpenTasksSectionsByType(sections, undefined)).toBe(sections)
    })

    test('Calendar keeps only the Calendar section and recalculates the day header', () => {
        const [day] = filterOpenTasksSectionsByType([mixedDay()], ['calendar'])
        expect(ids(day, 10)).toEqual(['meeting-must', 'meeting-none'])
        expect(day[3]).toEqual([])
        expect(day[6]).toEqual([])
        expect(day[1]).toBe(2)
        expect(day[2]).toBe(75)
    })

    test('Messages keeps only the email tasks, which are rows of the main list (AT-3301)', () => {
        const [day] = filterOpenTasksSectionsByType([mixedDay()], ['messages'])
        expect(ids(day, 3)).toEqual(['mail-should', 'mail-none'])
        expect(day[10]).toEqual([])
        expect(day[1]).toBe(2)
    })

    test('both types together combine with OR', () => {
        const [day] = filterOpenTasksSectionsByType([mixedDay()], ['calendar', 'messages'])
        expect(ids(day, 10)).toEqual(['meeting-must', 'meeting-none'])
        expect(ids(day, 3)).toEqual(['mail-should', 'mail-none'])
        expect(day[1]).toBe(4)
    })

    test('combined with a priority filter the groups combine with AND, as filterOpTasks chains them', () => {
        const byType = filterOpenTasksSectionsByType([mixedDay()], ['calendar', 'messages'])
        const [day] = filterOpenTasksSectionsByPriority(byType, ['must_do'])
        expect(ids(day, 10)).toEqual(['meeting-must'])
        expect(day[3]).toEqual([])
        expect(day[6]).toEqual([])
        expect(day[1]).toBe(1)
    })

    test('the priority filter alone still matches message tasks by priority', () => {
        const [day] = filterOpenTasksSectionsByPriority([mixedDay()], ['should_do'])
        expect(ids(day, 3)).toEqual(['mail-should'])
        expect(day[1]).toBe(1)
    })

    test('does not mutate the unfiltered sections, so switching a type off again restores them', () => {
        const sections = [mixedDay()]
        const snapshot = JSON.stringify(sections)
        filterOpenTasksSectionsByType(sections, ['calendar'])
        expect(JSON.stringify(sections)).toBe(snapshot)
    })

    test('drops later days without the type but keeps today in the selected-project view', () => {
        const sections = [
            makeSection('0', { mainTasks: [['goal-1', [makeTask('a', 'must_do')]]] }),
            makeSection('20261204', { calendarTasks: [['0', [makeTask('m', undefined)]]] }),
            makeSection('20261205', { mainTasks: [['goal-1', [makeTask('b', 'must_do')]]] }),
        ]
        const filtered = filterOpenTasksSectionsByType(sections, ['calendar'])
        expect(filtered.map(section => section[0])).toEqual(['0', '20261204'])
        expect(filtered[0][1]).toBe(0)
    })

    test('counts calendar and message rows from the unfiltered sections of every instance', () => {
        const result = collectTaskTypeCounts([
            { sections: [mixedDay('0'), makeSection('20261204', { calendarTasks: [['0', [makeTask('x')]]] })] },
            null,
            { sections: [makeSection('0', { messageTasks: [['0', [makeTask('y')]]] })] },
        ])
        // mixedDay: 2 main + 1 workflow regular rows.
        expect(result).toEqual({ counts: { calendar: 3, messages: 3, regular: 3 }, available: 6 })
    })

    test('a day with just one type offers only that type', () => {
        const result = collectTaskTypeCounts([
            {
                sections: [
                    makeSection('0', { mainTasks: [['0', [makeTask('a')]]], messageTasks: [['0', [makeTask('m')]]] }),
                ],
            },
        ])
        expect(result).toEqual({ counts: { messages: 1, regular: 1 }, available: 1 })
    })

    test('a day with neither type offers no type chip, regular rows alone do not make it available', () => {
        const result = collectTaskTypeCounts([
            { sections: [makeSection('0', { mainTasks: [['0', [makeTask('a', 'must_do')]]] })] },
            { sections: undefined },
        ])
        expect(result).toEqual({ counts: { regular: 1 }, available: 0 })
    })

    // AT-3301: without a Messages bucket the chip must still find email tasks wherever the normal
    // routing puts them, and keep the rows it did not count as messages before.
    test('an own email task counts as a message in Main, Suggested and Mentions', () => {
        const section = makeSection('0', { messageTasks: [['0', [makeTask('mail-main')]]] })
        section[4] = [['0', [asMessageTask(makeTask('mail-mention'))]]]
        section[5] = [['assistant-1', [['0', [asMessageTask(makeTask('mail-suggested'))]]]]]
        const result = collectTaskTypeCounts([{ sections: [section] }])
        expect(result).toEqual({ counts: { messages: 3 }, available: 3 })
        const [day] = filterOpenTasksSectionsByType([section], ['messages'])
        expect(day[1]).toBe(3)
    })

    test('shared workflow, observed and workstream email tasks stay regular, as before', () => {
        const shared = { ...asMessageTask(makeTask('mail-shared')), userIds: ['user-1', 'user-2'] }
        const section = makeSection('0', {
            workflowTasks: [['user-2', [['0', [shared]]]]],
            observedTasks: [['user-3', [['0', [asMessageTask(makeTask('mail-observed'))]]]]],
        })
        section[8] = [['user-4', [['0', [asMessageTask(makeTask('mail-stream'))]]]]]
        expect(collectTaskTypeCounts([{ sections: [section] }])).toEqual({ counts: { regular: 3 }, available: 0 })
    })

    test('a normal task in the same goal group as an email task is not a message', () => {
        const section = makeSection('0', {
            mainTasks: [['goal-1', [makeTask('plain')]]],
            messageTasks: [['goal-1', [makeTask('mail')]]],
        })
        expect(ids(section, 3)).toEqual(['plain', 'mail'])
        const [messagesOnly] = filterOpenTasksSectionsByType([section], ['messages'])
        expect(ids(messagesOnly, 3)).toEqual(['mail'])
        const [regularOnly] = filterOpenTasksSectionsByType([section], ['regular'])
        expect(ids(regularOnly, 3)).toEqual(['plain'])
    })

    test('subtasks are not counted as typed rows', () => {
        const result = collectTaskTypeCounts([
            {
                sections: [makeSection('0', { calendarTasks: [['0', [makeTask('meeting')]]] })],
                subtasksByParentId: { meeting: [makeTask('agenda')] },
            },
        ])
        expect(result.counts.calendar).toBe(1)
    })
})

// AT-3208 follow-up - "Regular tasks": every row that is neither a calendar nor a message task.
describe('regular task type filter', () => {
    beforeEach(() => {
        mockGetState.mockReturnValue({ currentUser: { uid: 'user-1' }, selectedProjectIndex: 0 })
    })

    const ids = (section, index) => (section[index] || []).flatMap(([, tasks]) => tasks.map(task => task.id))
    const userIds = (section, index) =>
        (section[index] || []).flatMap(([, goals]) => goals.flatMap(([, tasks]) => tasks.map(task => task.id)))

    const mixedDay = (date = '0') => {
        const section = makeSection(date, {
            mainTasks: [['goal-1', [makeTask('main-must', 'must_do', 10), makeTask('main-none', undefined, 20)]]],
            calendarTasks: [['0', [makeTask('meeting-must', 'must_do', 30)]]],
            messageTasks: [['0', [makeTask('mail-should', 'should_do', 5)]]],
            workflowTasks: [['user-2', [['0', [makeTask('workflow', 'must_do', 15)]]]]],
            observedTasks: [['user-3', [['0', [makeTask('observed', 'could_do')]]]]],
        })
        section[4] = [['0', [makeTask('mention', undefined, 1)]]] // MENTION_TASK_INDEX
        section[5] = [['user-4', [['0', [makeTask('suggested', undefined, 2)]]]]] // SUGGESTED_TASK_INDEX
        return section
    }

    test('alone it keeps every non-calendar, non-message row and drops calendar and message rows', () => {
        const [day] = filterOpenTasksSectionsByType([mixedDay()], ['regular'])
        expect(ids(day, 3)).toEqual(['main-must', 'main-none'])
        expect(ids(day, 4)).toEqual(['mention'])
        expect(userIds(day, 5)).toEqual(['suggested'])
        expect(userIds(day, 6)).toEqual(['workflow'])
        expect(userIds(day, 7)).toEqual(['observed'])
        expect(day[10]).toEqual([])
        expect(day[1]).toBe(6)
        expect(day[2]).toBe(10 + 20 + 1 + 2 + 15)
    })

    test('regular + calendar combine with OR and only drop the message rows', () => {
        const [day] = filterOpenTasksSectionsByType([mixedDay()], ['regular', 'calendar'])
        expect(ids(day, 3)).toEqual(['main-must', 'main-none'])
        expect(ids(day, 10)).toEqual(['meeting-must'])
        expect(day[1]).toBe(7)
    })

    test('regular + messages combine with OR and only drop the calendar rows', () => {
        const [day] = filterOpenTasksSectionsByType([mixedDay()], ['regular', 'messages'])
        expect(ids(day, 3)).toEqual(['main-must', 'main-none', 'mail-should'])
        expect(day[10]).toEqual([])
        expect(day[1]).toBe(7)
    })

    test('all three types together keep the whole day', () => {
        const [day] = filterOpenTasksSectionsByType([mixedDay()], ['calendar', 'messages', 'regular'])
        expect(day[1]).toBe(8)
        expect(ids(day, 10)).toEqual(['meeting-must'])
        expect(ids(day, 3)).toEqual(['main-must', 'main-none', 'mail-should'])
    })

    test('combined with a priority filter the groups combine with AND', () => {
        const byType = filterOpenTasksSectionsByType([mixedDay()], ['regular'])
        const [day] = filterOpenTasksSectionsByPriority(byType, ['must_do'])
        expect(ids(day, 3)).toEqual(['main-must'])
        expect(userIds(day, 6)).toEqual(['workflow'])
        expect(day[10]).toEqual([])
        expect(day[4]).toEqual([])
        expect(day[1]).toBe(2)
    })

    test('regular + priority on a day with only must-do meetings leaves no regular match', () => {
        const sections = [
            makeSection('0', {
                mainTasks: [['goal-1', [makeTask('main-none', undefined)]]],
                calendarTasks: [['0', [makeTask('meeting-must', 'must_do')]]],
            }),
        ]
        const [day] = filterOpenTasksSectionsByPriority(filterOpenTasksSectionsByType(sections, ['regular']), [
            'must_do',
        ])
        expect(day[1]).toBe(0)
        expect(day[3]).toEqual([])
        expect(day[10]).toEqual([])
    })

    test('a parent keeps its subtasks: subtasks follow their parent row, not their own type', () => {
        const sections = [
            makeSection('0', {
                mainTasks: [['goal-1', [makeTask('parent')]]],
                calendarTasks: [['0', [makeTask('meeting')]]],
            }),
        ]
        const [day] = filterOpenTasksSectionsByType(sections, ['regular'])
        expect(ids(day, 3)).toEqual(['parent'])
        const result = collectTaskTypeCounts([{ sections, subtasksByParentId: { parent: [makeTask('sub')] } }])
        expect(result.counts.regular).toBe(1)
    })

    test('drops later days without regular rows but keeps today in the selected-project view', () => {
        const sections = [
            makeSection('0', { calendarTasks: [['0', [makeTask('m')]]] }),
            makeSection('20261204', { messageTasks: [['0', [makeTask('mail')]]] }),
            makeSection('20261205', { mainTasks: [['goal-1', [makeTask('b')]]] }),
        ]
        const filtered = filterOpenTasksSectionsByType(sections, ['regular'])
        expect(filtered.map(section => section[0])).toEqual(['0', '20261205'])
        expect(filtered[0][1]).toBe(0)
    })

    test('in the all-projects view an emptied today section is dropped', () => {
        mockGetState.mockReturnValue({ currentUser: { uid: 'user-1' }, selectedProjectIndex: -1 })
        const sections = [makeSection('0', { calendarTasks: [['0', [makeTask('m')]]] })]
        expect(filterOpenTasksSectionsByType(sections, ['regular'])).toEqual([])
    })

    test('counts regular rows of every section, across all project instances', () => {
        const result = collectTaskTypeCounts([
            { projectId: 'project-1', sections: [mixedDay()] },
            { projectId: 'project-2', sections: [makeSection('0', { mainTasks: [['0', [makeTask('x')]]] })] },
        ])
        expect(result).toEqual({ counts: { calendar: 1, messages: 1, regular: 7 }, available: 2 })
    })

    test('a day with only calendar and message tasks has no regular count', () => {
        const result = collectTaskTypeCounts([
            {
                sections: [
                    makeSection('0', {
                        calendarTasks: [['0', [makeTask('m')]]],
                        messageTasks: [['0', [makeTask('mail')]]],
                    }),
                ],
            },
        ])
        expect(result).toEqual({ counts: { calendar: 1, messages: 1 }, available: 2 })
    })

    test('the regular filter does not mutate the unfiltered sections', () => {
        const sections = [mixedDay()]
        const snapshot = JSON.stringify(sections)
        filterOpenTasksSectionsByType(sections, ['regular'])
        expect(JSON.stringify(sections)).toBe(snapshot)
    })
})
