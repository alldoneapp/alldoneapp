import { countRowsUpToTask, selectShownTaskId } from './taskShownInList'

jest.mock('../../../utils/TaskPriority', () => ({
    // The focus task first, then the given order: enough to tell that TasksList's order counts.
    sortTasksByPriority: (tasks, focusTaskId) => [
        ...tasks.filter(task => task.id === focusTaskId),
        ...tasks.filter(task => task.id !== focusTaskId),
    ],
}))

const tasks = (...ids) => ids.map(id => ({ id }))

describe('the task the list was opened at (AT-3440)', () => {
    it('counts the rows up to the task over goals, goals without tasks and general tasks', () => {
        const sections = [
            ['g1', tasks('a', 'b')],
            ['g2', { id: 'g2' }],
            ['0', tasks('c', 'd', 'e')],
        ]
        expect(countRowsUpToTask(sections, 'a')).toBe(1)
        expect(countRowsUpToTask(sections, 'd')).toBe(5)
        // The focus task leads its section.
        expect(countRowsUpToTask(sections, 'c', 'e')).toBe(5)
        expect(countRowsUpToTask(sections, 'gone')).toBe(0)
    })

    it('concerns only the project of the task', () => {
        const state = { taskShownInList: { taskId: 't1', projectId: 'p1' } }
        expect(selectShownTaskId(state, 'p1')).toBe('t1')
        expect(selectShownTaskId(state, 'p2')).toBeNull()
        expect(selectShownTaskId({ taskShownInList: null }, 'p1')).toBeNull()
    })
})
